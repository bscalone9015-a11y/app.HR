import { describe, expect, it } from 'vitest';
import { buildSeed } from './seed';
import {
  absentOnDay,
  checkAbsenceThreshold,
  checkNotice,
  computeHrKpis,
  departmentAbsenteeism,
  departmentCalendar,
  maxAbsentFor,
  weekdaysBetween,
  detectAnomalies,
  detectOvertime,
  leaveHours,
} from './rules';
import { buildPayrollCsv, buildPayrollJson } from './export';
import type { LeaveRequest } from './types';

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
    expect([count('PRESSE HF+TAGLIO'), count('LASER CUTTING+ SHOT BLASTING'), count("QUALITA'"), count('MANUTENZIONE'), count('WELDING LINE'), count('OFFICE')]).toEqual([20, 15, 10, 10, 18, 12]);
  });

  it('il massimo di assenti è il 10% degli operatori, arrotondato per difetto', () => {
    expect([20, 18, 15, 12, 10, 9, 8].map(maxAbsentFor)).toEqual([2, 1, 1, 1, 1, 0, 0]);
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

describe('regola del preavviso', () => {
  it('blocca ferie e permessi chiesti con meno di 2 giorni di anticipo', () => {
    expect(checkNotice('Permesso ROL', '2026-12-02', TODAY)).toMatchObject({ allowed: false, firstAllowed: '2026-12-03' });
    expect(checkNotice('Ferie', TODAY, TODAY).allowed).toBe(false);
    expect(checkNotice('Ferie', '2026-11-30', TODAY).allowed).toBe(false);
    expect(checkNotice('Permesso ROL', '2026-12-03', TODAY).allowed).toBe(true);
    expect(checkNotice('Ferie', '2026-12-02', TODAY).reason).toMatch(/almeno 2 giorni prima/);
    // giovedì 3/12: il preavviso scade di sabato, il primo giorno richiedibile è lunedì
    expect(checkNotice('Ferie', '2026-12-04', '2026-12-03').firstAllowed).toBe('2026-12-07');
  });

  it('la malattia non richiede preavviso', () => {
    expect(checkNotice('Malattia', TODAY, TODAY).allowed).toBe(true);
  });

  it('elenca i soli giorni lavorativi', () => {
    expect(weekdaysBetween('2026-12-04', '2026-12-08')).toEqual(['2026-12-04', '2026-12-07', '2026-12-08']);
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
