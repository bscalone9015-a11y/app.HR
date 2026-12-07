import { describe, expect, it } from 'vitest';
import { buildSeed } from './seed';
import {
  activeShifts,
  currentShiftKey,
  shiftIssues,
  shiftSlotsOf,
  absenceStart,
  absentOnDay,
  checkAbsenceThreshold,
  checkNotice,
  computeHrKpis,
  departmentAbsenteeism,
  departmentCalendar,
  dueShiftReminder,
  maxAbsentFor,
  nextShiftReminder,
  weekdaysBetween,
  detectAnomalies,
  detectOvertime,
  leaveHours,
  liveStationOf,
  machineBoard,
  lateMinutes,
  shiftBreakdown,
} from './rules';
import { can } from './permissions';
import { buildPayrollCsv, buildPayrollJson } from './export';
import type { DepartmentId, Employee, LeaveRequest, WeekPlan } from './types';

const TODAY = '2026-12-01'; // martedì

const req = (employeeId: string, department: LeaveRequest['department'], status: LeaveRequest['status'], endDate = '2026-12-10'): LeaveRequest => ({
  id: `r-${employeeId}-${status}`,
  employeeId,
  department,
  type: 'Ferie',
  startDate: '2026-12-09',
  endDate,
  notes: '',
  status,
  createdAt: TODAY,
  hours: 0,
});

describe('regola assenteismo 10% sugli operatori del reparto', () => {
  const seed = buildSeed(TODAY);
  const dept = (id: string) => seed.departments.find((d) => d.id === id)!;
  const emp = (code: string) => seed.employees.find((e) => e.code === code)!;
  const check = (code: string, deptId: string, start: string, end = start, requests = seed.requests) =>
    checkAbsenceThreshold(emp(code), dept(deptId), seed.employees, requests, start, end, TODAY);

  it('i reparti demo hanno il numero di operatori previsto', () => {
    const count = (id: string) => seed.employees.filter((e) => e.department === id).length;
    expect([count('PRESSE HF+TAGLIO'), count('LASER CUTTING+ SHOT BLASTING'), count("QUALITA'"), count('MANUTENZIONE'), count('WELDING LINE'), count('OFFICE')]).toEqual([20, 15, 10, 8, 18, 12]);
  });

  it('il massimo di assenti è il 10% degli operatori, arrotondato per difetto, e almeno 1 sotto i 10 operatori', () => {
    expect([20, 18, 15, 12, 10, 9, 8, 3, 1, 0].map(maxAbsentFor)).toEqual([2, 1, 1, 1, 1, 1, 1, 1, 1, 0]);
  });

  it('nei reparti con meno di 10 operatori ammette 1 assente e motiva il rifiuto', () => {
    const requests = [req('emp-89451', 'MANUTENZIONE', 'Approvato')];
    expect(check('EMP-89452', 'MANUTENZIONE', '2026-12-08', '2026-12-08', requests)).toMatchObject({ allowed: true, max: 1, total: 8 });
    const c = check('EMP-89452', 'MANUTENZIONE', '2026-12-09', '2026-12-09', requests);
    expect(c.allowed).toBe(false);
    expect(c.reason).toMatch(/1 assente ammesso nei reparti con meno di 10 operatori/);
  });

  it('calcola la percentuale di oggi sugli operatori (Qualità: 1 malattia / 10)', () => {
    const snap = departmentAbsenteeism(dept("QUALITA'"), seed.employees, seed.requests, TODAY);
    expect(snap).toMatchObject({ absent: 1, total: 10, max: 1, level: 'warning' });
    expect(snap.percent).toBeCloseTo(10);
  });

  it('consente una richiesta che porta il giorno esattamente al 10%', () => {
    // Presse ven 11/12: 1 assente (Sara) su 20 → +1 = 2 = 10%
    const c = check('EMP-89421', 'PRESSE HF+TAGLIO', '2026-12-11');
    expect(c).toMatchObject({ allowed: true, projectedAbsent: 2, max: 2 });
    expect(c.projectedPercent).toBeCloseTo(10);
  });

  it('verifica ogni giorno del periodo e indica il primo giorno oltre soglia', () => {
    // Presse 8–10/12: già 2 assenti su 20
    const c = check('EMP-89421', 'PRESSE HF+TAGLIO', '2026-12-07', '2026-12-11');
    expect(c).toMatchObject({ allowed: false, day: '2026-12-08', projectedAbsent: 3 });
    expect(c.reason).toMatch(/massimo di 2 consentito dalla soglia del 10%/);
    expect(check('EMP-89421', 'PRESSE HF+TAGLIO', '2026-12-11', '2026-12-14').allowed).toBe(true);
  });

  it('rifiuta oltre il 10% (Qualità: 2 assenti su 10 = 20%)', () => {
    const c = check('EMP-89441', "QUALITA'", '2026-12-03');
    expect(c.allowed).toBe(false);
    expect(c.projectedPercent).toBeCloseTo(20);
  });

  it('non conta due volte un lavoratore già assente', () => {
    expect(check('EMP-89443', "QUALITA'", '2026-12-03').allowed).toBe(true);
  });

  it('ignora richieste rifiutate e assenze già concluse', () => {
    const requests = [
      req('emp-89441', "QUALITA'", 'Rifiutato'),
      req('emp-89442', "QUALITA'", 'Rifiutato (Auto 10%)'),
      req('emp-89442', "QUALITA'", 'Approvato', '2026-11-20'),
    ];
    const snap = departmentAbsenteeism(dept("QUALITA'"), seed.employees, requests, TODAY);
    expect(snap.absent).toBe(1); // solo la malattia in corso
  });

  it('conta le richieste in attesa nei giorni che coprono, lo stato di malattia solo oggi', () => {
    const requests = [req('emp-89441', "QUALITA'", 'In attesa')];
    expect(absentOnDay("QUALITA'", seed.employees, requests, '2026-12-09', TODAY).size).toBe(1);
    expect(absentOnDay("QUALITA'", seed.employees, requests, '2026-12-08', TODAY).size).toBe(0);
    expect(absentOnDay("QUALITA'", seed.employees, requests, TODAY, TODAY).size).toBe(1);
  });

  it('il calendario conta gli assenti per giorno lavorativo, weekend esclusi', () => {
    const cal = departmentCalendar('PRESSE HF+TAGLIO', seed.employees, seed.requests, '2026-12-04', '2026-12-11', TODAY);
    expect(cal).toEqual({ '2026-12-04': 0, '2026-12-07': 0, '2026-12-08': 2, '2026-12-09': 2, '2026-12-10': 2, '2026-12-11': 1 });
  });
});

describe('regola del preavviso di 48 ore', () => {
  const at = (iso: string, hh: number, mm = 0) => {
    const [y, m, d] = iso.split('-').map(Number);
    return new Date(y!, m! - 1, d!, hh, mm);
  };
  const NOW = at(TODAY, 10); // martedì 1/12 ore 10:00

  it("l'assenza inizia con il turno pianificato (mezzanotte nei giorni di riposo)", () => {
    expect(absenceStart('2026-12-03', 'M')).toEqual(at('2026-12-03', 6));
    expect(absenceStart('2026-12-03', 'N')).toEqual(at('2026-12-03', 22));
    expect(absenceStart('2026-12-05', 'R')).toEqual(at('2026-12-05', 0));
  });

  it("conta le ore fino all'inizio del turno", () => {
    // giovedì 3/12: turno M 06:00 → 44 ore, G 08:00 → 46 ore, P 14:00 → 52 ore
    expect(checkNotice('Permesso ROL', absenceStart('2026-12-03', 'M'), NOW)).toMatchObject({ allowed: false, hoursLeft: 44 });
    expect(checkNotice('Ferie', absenceStart('2026-12-03', 'G'), NOW).allowed).toBe(false);
    expect(checkNotice('Ferie', absenceStart('2026-12-03', 'P'), NOW).allowed).toBe(true);
    // esattamente 48 ore: consentito
    expect(checkNotice('Ferie', at('2026-12-03', 10), NOW).allowed).toBe(true);
    const ko = checkNotice('Ferie', absenceStart('2026-12-03', 'M'), NOW);
    expect(ko.deadline).toEqual(at('2026-12-01', 6));
    expect(ko.reason).toMatch(/almeno 48 ore prima dell'inizio del turno/);
    expect(checkNotice('Ferie', absenceStart('2026-11-30', 'M'), NOW).allowed).toBe(false);
  });

  it('la malattia non richiede preavviso', () => {
    expect(checkNotice('Malattia', absenceStart(TODAY, 'M'), NOW).allowed).toBe(true);
  });

  it('elenca i soli giorni lavorativi', () => {
    expect(weekdaysBetween('2026-12-04', '2026-12-08')).toEqual(['2026-12-04', '2026-12-07', '2026-12-08']);
  });
});

describe('promemoria turno', () => {
  const seed = buildSeed(TODAY);
  const emp = (code: string) => seed.employees.find((e) => e.code === code)!;
  const rossi = emp('EMP-89421'); // turno M 06:00 da lunedì a venerdì
  const at = (iso: string, hh: number, mm = 0) => {
    const [y, m, d] = iso.split('-').map(Number);
    return new Date(y!, m! - 1, d!, hh, mm);
  };
  const due = (e = rossi, now: Date, requests = seed.requests) => dueShiftReminder(e, seed.shifts[e.id], requests, now, toDay(now));
  const toDay = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

  it('scatta solo nei 10 minuti prima dell\'inizio del turno', () => {
    expect(due(rossi, at(TODAY, 5, 49))).toBeUndefined();
    expect(due(rossi, at(TODAY, 5, 50))).toMatchObject({ date: TODAY, code: 'M' });
    expect(due(rossi, at(TODAY, 5, 59))).toBeDefined();
    expect(due(rossi, at(TODAY, 6, 0))).toBeUndefined();
  });

  it('solo da lunedì a venerdì, anche se il turno del sabato è lavorativo', () => {
    const sabato = seed.employees.find((e) => seed.shifts[e.id]?.Sab === 'M')!;
    expect(sabato).toBeDefined();
    expect(due(sabato, at('2026-12-05', 5, 55))).toBeUndefined();
    expect(due(sabato, at('2026-12-04', 5, 55))).toBeDefined();
  });

  it('non scatta nei giorni di assenza approvata né in malattia', () => {
    const ferie = [req('emp-89421', 'PRESSE HF+TAGLIO', 'Approvato')]; // 9–10/12
    expect(due(rossi, at('2026-12-09', 5, 55), ferie)).toBeUndefined();
    expect(due(rossi, at('2026-12-11', 5, 55), ferie)).toBeDefined();
    expect(due(emp('EMP-89443'), at(TODAY, 7, 55))).toBeUndefined(); // in malattia oggi
  });

  it('indica il prossimo promemoria in programma', () => {
    const next = nextShiftReminder(rossi, seed.shifts[rossi.id], seed.requests, at(TODAY, 10), TODAY);
    expect(next).toMatchObject({ date: '2026-12-02', at: at('2026-12-02', 5, 50) });
  });
});

describe('ore e anomalie', () => {
  it('conta solo i giorni lavorativi', () => {
    expect(leaveHours('2026-12-04', '2026-12-07')).toBe(16); // ven + lun
    expect(leaveHours('2026-12-05', '2026-12-06')).toBe(0); // weekend
  });

  it('rileva la mancata uscita del lavoratore demo', () => {
    const seed = buildSeed(TODAY);
    const a = detectAnomalies('emp-89421', seed.attendance, [], TODAY);
    expect(a.some((x) => x.kind === 'Mancata Uscita')).toBe(true);
  });

  it('rileva straordinari oltre tolleranza', () => {
    const seed = buildSeed(TODAY);
    const ot = detectOvertime(seed.employees, seed.attendance, seed.shifts, {});
    expect(ot.length).toBeGreaterThan(0);
    expect(ot.every((o) => o.extraHours > 0 && o.status === 'In attesa')).toBe(true);
  });
});

describe('KPI HR ed export', () => {
  const seed = buildSeed(TODAY);
  it('calcola KPI coerenti', () => {
    const k = computeHrKpis(seed.employees, 'ALL');
    const sick = seed.employees.reduce((s, e) => s + e.sicknessHours, 0);
    const contr = seed.employees.reduce((s, e) => s + e.monthlyHours, 0);
    expect(k.employees).toBe(seed.employees.length);
    expect(k.sicknessIncidence).toBeCloseTo(Math.round((sick / contr) * 1000) / 10);
    expect(computeHrKpis(seed.employees, 'OFFICE').rows.every((r) => r.department === 'OFFICE')).toBe(true);
  });

  it('genera CSV e JSON validi', () => {
    const k = computeHrKpis(seed.employees, 'MANUTENZIONE');
    const csv = buildPayrollCsv(k);
    expect(csv.split('\r\n')[0]).toContain('Matricola;Nome;Reparto');
    expect(csv).toContain('EMP-89451');
    const json = JSON.parse(buildPayrollJson(k, 'MANUTENZIONE', TODAY));
    expect(json.lavoratori).toHaveLength(k.rows.length);
    expect(json.scope).toBe('MANUTENZIONE');
  });
});

describe('macchine live (QR totem)', () => {
  const base = buildSeed(TODAY).employees[0] as Employee;
  const emp = (id: string, department: DepartmentId = 'PRESSE HF+TAGLIO') => ({ ...base, id, code: id.toUpperCase(), name: id, department });
  const day = '2026-12-03';
  const att = {
    [`a|${day}`]: { employeeId: 'a', date: day, turnstileIn: '05:50', totemIn: '05:58', totemStation: 'PRESSA-HF-01' },
    [`b|${day}`]: { employeeId: 'b', date: day, turnstileIn: '05:52', totemIn: '06:01', totemStation: 'PRESSA-HF-01' },
    [`c|${day}`]: { employeeId: 'c', date: day, turnstileIn: '05:55' },
    [`d|${day}`]: { employeeId: 'd', date: day, turnstileIn: '05:40', totemIn: '05:45', totemStation: 'TAGLIO-01', turnstileOut: '09:00' },
    [`e|${day}`]: { employeeId: 'e', date: day, turnstileIn: '05:40', totemIn: '05:47', totemStation: 'BANCO-EXTRA' },
  };
  it('mette sotto ogni macchina chi ci lavora adesso', () => {
    const { machines, noTotem } = machineBoard(['PRESSA-HF-01', 'TAGLIO-01'], ['a', 'b', 'c', 'd', 'e'].map((i) => emp(i)), att, day);
    expect(machines.find((m) => m.station === 'PRESSA-HF-01')?.operators.map((o) => [o.employee.id, o.since])).toEqual([['a', '05:58'], ['b', '06:01']]);
    expect(machines.find((m) => m.station === 'TAGLIO-01')?.operators).toEqual([]); // d è uscito dal tornello
    expect(machines.find((m) => m.station === 'BANCO-EXTRA')?.operators).toHaveLength(1); // postazione non censita ma usata
    expect(noTotem.map((e) => e.id)).toEqual(['c']);
    expect(liveStationOf('a', att, day)).toEqual({ station: 'PRESSA-HF-01', since: '05:58' });
    expect(liveStationOf('d', att, day)).toBeUndefined();
    expect(liveStationOf('a', att, '2026-12-04')).toBeUndefined();
  });
});

describe('ritardi e divisione per turno', () => {
  const plan = { Lun: 'M', Mar: 'P', Mer: 'N' } as const;
  // 2026-12-07 è lunedì
  it('segnala il ritardo oltre la tolleranza sul turno pianificato', () => {
    expect(lateMinutes({ date: '2026-12-07', turnstileIn: '06:04' }, plan)).toBe(0);
    expect(lateMinutes({ date: '2026-12-07', turnstileIn: '06:22' }, plan)).toBe(22);
    expect(lateMinutes({ date: '2026-12-08', turnstileIn: '14:10' }, plan)).toBe(10);
    expect(lateMinutes({ date: '2026-12-09', turnstileIn: '22:30' }, plan)).toBe(0); // notte esclusa
    expect(lateMinutes({ date: '2026-12-07', turnstileIn: '13:58' }, plan)).toBe(0); // turno diverso, non ritardo
    const att = { 'e1|2026-12-07': { employeeId: 'e1', date: '2026-12-07', turnstileIn: '06:22', turnstileOut: '14:00' } };
    const a = detectAnomalies('e1', att, [], '2026-12-08', plan);
    expect(a.map((x) => x.kind)).toEqual(['Ritardo']);
    expect(a[0]!.detail).toMatch(/\+22 min/);
    expect(detectAnomalies('e1', att, [], '2026-12-08')).toEqual([]); // senza turni non si valuta
    const justified = detectAnomalies('e1', att, [{ id: 'j', employeeId: 'e1', department: 'OFFICE', date: '2026-12-07', anomaly: 'Ritardo', reason: 'Visita medica', actualTime: '06:22', notes: '', status: 'Approvato', createdAt: '' }], '2026-12-08', plan);
    expect(justified[0]!.justification?.status).toBe('Approvato');
  });

  it('divide il reparto per turno con gli assenti di ciascun turno', () => {
    const seed = buildSeed(TODAY);
    const roster = seed.employees.filter((e) => e.department === 'PRESSE HF+TAGLIO');
    const [a, b, c] = roster;
    const shifts = { [a!.id]: { Lun: 'M' }, [b!.id]: { Lun: 'P' }, [c!.id]: { Lun: 'R' } } as const;
    const groups = shiftBreakdown(roster.slice(0, 3), shifts, new Set([a!.id, c!.id]), '2026-12-07');
    expect(groups.map((g) => [g.code, g.planned.length, g.absent.map((e) => e.id)])).toEqual([
      ['M', 1, [a!.id]],
      ['P', 1, []],
      ['OFF', 1, [c!.id]],
    ]);
    expect(groups[0]!.hours).toBe('06:00–14:00');
  });

  it('il capoturno: niente permessi, straordinari, analytics e listone', () => {
    for (const c of ['leave.decide', 'overtime.decide', 'analytics.view', 'roster.manage'] as const) expect(can({ role: 'CAPOTURNO' }, c)).toBe(false);
    for (const c of ['justification.decide', 'absences.view', 'shifts.manage', 'attendance.view'] as const) expect(can({ role: 'CAPOTURNO' }, c)).toBe(true);
    expect(can({ role: 'CAPOREPARTO' }, 'leave.decide')).toBe(true);
  });
});

describe('tempo reale turno per turno', () => {
  const emp = (id: string, extra: Partial<Employee> = {}): Employee => ({
    id, code: id.toUpperCase(), name: id, department: 'PRESSE HF+TAGLIO', role: 'Operatore', station: 'P1', certs: [], status: 'In Servizio',
    monthlyHours: 168, sicknessHours: 0, otherAbsenceHours: 0, overtimeHours: 0, balances: { vacationHours: 0, rolHours: 0, law104Hours: 0 }, ...extra,
  });
  // martedì 1 dicembre 2026
  const day = '2026-12-01';
  const shifts: Record<string, WeekPlan> = { a: { Mar: 'M' }, b: { Mar: 'M' }, c: { Mar: 'M' }, d: { Mar: 'M' }, capo: { Mar: 'M' }, n: { Lun: 'N' } };
  const people = [emp('a'), emp('b'), emp('c'), emp('d'), emp('capo', { indirect: true })];
  const slotM = shiftSlotsOf(day).find((s) => s.code === 'M')!;

  it('riconosce i turni in corso, compresa la notte iniziata ieri', () => {
    expect(activeShifts(new Date(2026, 11, 1, 3, 0), day).map((s) => `${s.day}|${s.code}`)).toEqual(['2026-11-30|N']);
    expect(activeShifts(new Date(2026, 11, 1, 10, 0), day).map((s) => s.code).sort()).toEqual(['G', 'M']);
    expect(currentShiftKey(new Date(2026, 11, 1, 13, 59), day)).toBe(`${day}|M`);
    expect(currentShiftKey(new Date(2026, 11, 1, 14, 0), day)).toBe(`${day}|P`);
  });

  it('elenca non timbrati, ritardi e totem mancanti; il non timbrato a fine turno diventa assenza', () => {
    const attendance = {
      [`a|${day}`]: { employeeId: 'a', date: day, turnstileIn: '05:55', totemIn: '06:01', totemStation: 'P1' },
      [`b|${day}`]: { employeeId: 'b', date: day, turnstileIn: '06:30', totemIn: '06:36', totemStation: 'P1' },
      [`c|${day}`]: { employeeId: 'c', date: day, turnstileIn: '05:58' },
      [`capo|${day}`]: { employeeId: 'capo', date: day, turnstileIn: '05:50' },
    };
    const at10 = shiftIssues(slotM, people, attendance, shifts, [], [], new Date(2026, 11, 1, 10, 0), day);
    expect(at10.map((i) => `${i.employee.id}:${i.kind}`)).toEqual(['b:Ritardo', 'c:Manca totem', 'd:Non timbrato']);
    const after = shiftIssues(slotM, people, attendance, shifts, [], [], new Date(2026, 11, 1, 16, 0), day);
    expect(after.find((i) => i.employee.id === 'd')?.kind).toBe('Assenza non giustificata');
    // con richiesta di permesso in attesa: giustificativa da decidere; approvata: sparisce
    const pending = [{ id: 'r', employeeId: 'd', department: 'PRESSE HF+TAGLIO', type: 'Permesso ROL', startDate: day, endDate: day, status: 'In attesa', notes: '', hours: 8, createdAt: '' }] as unknown as LeaveRequest[];
    expect(shiftIssues(slotM, people, attendance, shifts, [], pending, new Date(2026, 11, 1, 10, 0), day).find((i) => i.employee.id === 'd')?.status).toBe('Giustificativa in attesa');
    const approved = pending.map((r) => ({ ...r, status: 'Approvato' })) as LeaveRequest[];
    expect(shiftIssues(slotM, people, attendance, shifts, [], approved, new Date(2026, 11, 1, 10, 0), day).some((i) => i.employee.id === 'd')).toBe(false);
  });

  it('prima dell\'inizio del turno non segnala nulla', () => {
    expect(shiftIssues(slotM, people, {}, shifts, [], [], new Date(2026, 11, 1, 5, 0), day)).toEqual([]);
  });
});
