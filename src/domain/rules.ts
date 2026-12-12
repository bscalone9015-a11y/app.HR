// ---------------------------------------------------------------------------
// Pure business rules: absenteeism (10% rule), anomalies, overtime, HR KPIs.
// No React / no store here, so everything is unit-testable.
// ---------------------------------------------------------------------------
import { ABSENCE_THRESHOLD, HOURS_PER_DAY, LATE_TOLERANCE_MIN, NOTICE_EXEMPT, NOTICE_HOURS, OVERTIME_TOLERANCE_MIN, REMINDER_MINUTES, SHIFTS, SMALL_DEPARTMENT } from './constants';
import type {
  AnomalyKind,
  AttendanceRecord,
  Department,
  DepartmentId,
  Employee,
  Justification,
  LeaveRequest,
  LeaveType,
  OvertimeDecision,
  OvertimeEntry,
  PartialMode,
  RequestStatus,
  ShiftCode,
  WeekPlan,
} from './types';
import { addDays, formatDate, formatDateTime, hhmmToMinutes, parseISO, weekDayOf, workingDaysBetween } from '../lib/dates';

export const ACTIVE_STATUSES: RequestStatus[] = ['Approvato', 'In attesa'];

export const isActiveRequest = (r: LeaveRequest, today: string): boolean =>
  ACTIVE_STATUSES.includes(r.status) && r.endDate >= today;

export const isAutoRejected = (s: RequestStatus): boolean => s === 'Rifiutato (Auto 10%)' || s === 'Rifiutato (Auto preavviso)';

export const isAbsentStatus = (e: Employee): boolean => e.status === 'Assente / Permesso' || e.status === 'Malattia';

export const isWeekday = (iso: string): boolean => {
  const wd = weekDayOf(iso);
  return wd !== 'Sab' && wd !== 'Dom';
};

/** Giorni lavorativi (lun–ven) compresi tra due date */
export const weekdaysBetween = (startISO: string, endISO: string): string[] => {
  const out: string[] = [];
  for (let d = startISO; d <= endISO; d = addDays(d, 1)) if (isWeekday(d)) out.push(d);
  return out;
};

/**
 * Operatori del reparto: i lavoratori produttivi censiti nel listone.
 * Il personale indiretto (caporeparto, capoturno) non entra nella soglia del 10%.
 */
export const departmentHeadcount = (deptId: DepartmentId, employees: Employee[]): number =>
  employees.filter((e) => e.department === deptId && !e.indirect).length;

/**
 * Assenti massimi consentiti in un giorno: 10% degli operatori, arrotondato per difetto.
 * Nei reparti con meno di 10 operatori è sempre ammesso 1 assente.
 */
export const maxAbsentFor = (operators: number): number =>
  operators <= 0 ? 0 : operators < SMALL_DEPARTMENT ? 1 : Math.floor((operators * ABSENCE_THRESHOLD) / 100 + 1e-9);

/**
 * Lavoratori del reparto assenti in un giorno: richieste attive (Approvato / In attesa)
 * che coprono quel giorno + per la sola giornata odierna lo stato operativo (malattia / assente).
 */
export const absentOnDay = (
  deptId: DepartmentId,
  employees: Employee[],
  requests: LeaveRequest[],
  day: string,
  today: string,
  /** Includere anche il personale indiretto (elenco nominativo); per i conteggi sulla soglia no */
  includeIndirect = false,
): Set<string> => {
  const counted = (e: Employee) => e.department === deptId && (includeIndirect || !e.indirect);
  const inDept = new Set(employees.filter(counted).map((e) => e.id));
  const ids = new Set<string>();
  for (const r of requests)
    // un permesso a ore non toglie il lavoratore dal turno: non conta tra gli assenti
    if (!r.partial && inDept.has(r.employeeId) && ACTIVE_STATUSES.includes(r.status) && r.startDate <= day && r.endDate >= day) ids.add(r.employeeId);
  if (day === today) for (const e of employees) if (counted(e) && isAbsentStatus(e)) ids.add(e.id);
  return ids;
};

/** Assenti oggi nel reparto */
export const absentEmployeeIds = (deptId: DepartmentId, employees: Employee[], requests: LeaveRequest[], today: string): Set<string> =>
  absentOnDay(deptId, employees, requests, today, today);

export interface AbsenteeismSnapshot {
  absent: number;
  /** Operatori del reparto */
  total: number;
  /** Assenti massimi consentiti al giorno (10% degli operatori) */
  max: number;
  percent: number;
  level: 'ok' | 'warning' | 'critical';
}

export const absenteeismLevel = (absent: number, max: number): AbsenteeismSnapshot['level'] =>
  absent > max ? 'critical' : absent > 0 && absent >= max ? 'warning' : 'ok';

export const departmentAbsenteeism = (
  dept: Department,
  employees: Employee[],
  requests: LeaveRequest[],
  today: string,
): AbsenteeismSnapshot => {
  const total = departmentHeadcount(dept.id, employees);
  const max = maxAbsentFor(total);
  const absent = absentEmployeeIds(dept.id, employees, requests, today).size;
  const percent = total > 0 ? (absent / total) * 100 : 0;
  return { absent, total, max, percent, level: absenteeismLevel(absent, max) };
};

/** Assenti per giorno lavorativo (solo conteggi, nessun nome) da `from` a `to` */
export const departmentCalendar = (
  deptId: DepartmentId,
  employees: Employee[],
  requests: LeaveRequest[],
  from: string,
  to: string,
  today: string,
): Record<string, number> =>
  Object.fromEntries(weekdaysBetween(from, to).map((d) => [d, absentOnDay(deptId, employees, requests, d, today).size]));

export interface ThresholdCheck {
  allowed: boolean;
  projectedPercent: number;
  projectedAbsent: number;
  total: number;
  max: number;
  /** Primo giorno che supera la soglia */
  day?: string;
  reason?: string;
}

/**
 * Regola critica del 10%, verificata giorno per giorno: la richiesta è rifiutata in automatico
 * se in almeno un giorno lavorativo del periodo gli assenti del reparto superano il 10% degli operatori.
 * Chi è già assente in quel giorno non fa aumentare il conteggio.
 */
export const checkAbsenceThreshold = (
  employee: Employee,
  dept: Department,
  employees: Employee[],
  requests: LeaveRequest[],
  startDate: string,
  endDate: string,
  today: string,
): ThresholdCheck => {
  const total = departmentHeadcount(dept.id, employees);
  const max = maxAbsentFor(total);
  // personale indiretto: non pesa sulla soglia degli operatori
  if (employee.indirect) {
    const absent = Math.max(0, ...weekdaysBetween(startDate, endDate).map((d) => absentOnDay(dept.id, employees, requests, d, today).size));
    return { allowed: true, projectedPercent: total > 0 ? (absent / total) * 100 : 0, projectedAbsent: absent, total, max };
  }
  let worst = { day: startDate, absent: 0 };
  for (const day of weekdaysBetween(startDate, endDate)) {
    const ids = absentOnDay(dept.id, employees, requests, day, today);
    ids.add(employee.id);
    if (ids.size > worst.absent) worst = { day, absent: ids.size };
    if (ids.size > max) break;
  }
  const allowed = worst.absent <= max;
  const projectedPercent = total > 0 ? (worst.absent / total) * 100 : 100;
  return {
    allowed,
    projectedPercent,
    projectedAbsent: worst.absent,
    total,
    max,
    day: allowed ? undefined : worst.day,
    reason: allowed
      ? undefined
      : `Rifiuto automatico: il ${formatDate(worst.day)} il reparto ${dept.id} avrebbe ${worst.absent} assenti su ${total} operatori ` +
        `(${projectedPercent.toFixed(1)}%), oltre il massimo di ${max} ` +
        (total < SMALL_DEPARTMENT
          ? `assente ammesso nei reparti con meno di ${SMALL_DEPARTMENT} operatori.`
          : `consentito dalla soglia del ${ABSENCE_THRESHOLD}%.`),
  };
};

/** Inizio dell'assenza: inizio del turno pianificato nel giorno (mezzanotte se è un giorno di riposo) */
export const absenceStart = (day: string, code?: ShiftCode): Date => {
  const def = code ? SHIFTS[code] : undefined;
  const [h, m] = (def?.working && def.start ? def.start : '00:00').split(':').map(Number);
  const d = parseISO(day);
  d.setHours(h ?? 0, m ?? 0, 0, 0);
  return d;
};

export interface NoticeCheck {
  allowed: boolean;
  /** Ore mancanti all'inizio dell'assenza al momento della richiesta */
  hoursLeft: number;
  /** Ultimo momento utile per inviare la richiesta */
  deadline: Date;
  reason?: string;
}

/**
 * Regola del preavviso: ferie e permessi vanno chiesti almeno NOTICE_HOURS ore prima
 * dell'inizio del turno del primo giorno di assenza (malattia esclusa).
 */
export const checkNotice = (type: LeaveType, start: Date, now: Date): NoticeCheck => {
  const hoursLeft = (start.getTime() - now.getTime()) / 3_600_000;
  const deadline = new Date(start.getTime() - NOTICE_HOURS * 3_600_000);
  const allowed = NOTICE_EXEMPT.includes(type) || hoursLeft >= NOTICE_HOURS;
  return {
    allowed,
    hoursLeft,
    deadline,
    reason: allowed
      ? undefined
      : `Rifiuto automatico: ${type} va richiesto almeno ${NOTICE_HOURS} ore prima dell'inizio del turno ` +
        `(${formatDateTime(start.toISOString())}). Mancano ${Math.max(0, Math.floor(hoursLeft))} ore: ` +
        `la richiesta andava inviata entro ${formatDateTime(deadline.toISOString())}.`,
  };
};

// ---------------------------------------------------------------------------
// Promemoria turno: 10 minuti prima dell'inizio, solo da lunedì a venerdì
// ---------------------------------------------------------------------------
export interface ShiftReminder {
  date: string;
  code: ShiftCode;
  /** Inizio del turno */
  start: Date;
  /** Momento del promemoria */
  at: Date;
}

/** Promemoria per il turno di un giorno: solo lun–ven, turni lavorativi e lavoratore non assente */
export const shiftReminderFor = (
  employee: Employee,
  plan: WeekPlan | undefined,
  requests: LeaveRequest[],
  day: string,
  today: string,
): ShiftReminder | undefined => {
  if (!isWeekday(day)) return undefined;
  const code = plan?.[weekDayOf(day)];
  const def = code ? SHIFTS[code] : undefined;
  if (!code || !def?.working || !def.start) return undefined;
  if (day === today && isAbsentStatus(employee)) return undefined;
  if (requests.some((r) => r.employeeId === employee.id && r.status === 'Approvato' && r.startDate <= day && r.endDate >= day)) return undefined;
  const start = absenceStart(day, code);
  return { date: day, code, start, at: new Date(start.getTime() - REMINDER_MINUTES * 60_000) };
};

/** Promemoria da inviare adesso: siamo nei 10 minuti che precedono l'inizio del turno di oggi */
export const dueShiftReminder = (employee: Employee, plan: WeekPlan | undefined, requests: LeaveRequest[], now: Date, today: string) => {
  const r = shiftReminderFor(employee, plan, requests, today, today);
  return r && now >= r.at && now < r.start ? r : undefined;
};

/** Prossimo promemoria in programma (entro due settimane) */
export const nextShiftReminder = (employee: Employee, plan: WeekPlan | undefined, requests: LeaveRequest[], now: Date, today: string) => {
  for (let i = 0; i < 15; i++) {
    const r = shiftReminderFor(employee, plan, requests, addDays(today, i), today);
    if (r && r.at > now) return r;
  }
  return undefined;
};

export const leaveHours = (startDate: string, endDate: string): number =>
  workingDaysBetween(startDate, endDate) * HOURS_PER_DAY;

/** Ore di una richiesta: quelle del permesso a ore, altrimenti le giornate intere */
export const requestHours = (r: Pick<LeaveRequest, 'startDate' | 'endDate' | 'partial'>): number =>
  r.partial ? r.partial.hours : leaveHours(r.startDate, r.endDate);

const toHHMM = (d: Date) => `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;

export interface PartialWindow {
  /** HH:mm: ora di uscita anticipata o di entrata posticipata */
  time: string;
  /** Inizio dell'assenza (per il preavviso) */
  start: Date;
  /** Ore massime chiedibili in quel turno (almeno un'ora va lavorata) */
  maxHours: number;
}

/**
 * Permesso a ore nel turno del giorno: uscita anticipata = fine turno meno le ore,
 * entrata posticipata = inizio turno più le ore. Senza turno lavorativo non si può chiedere.
 */
export const partialLeaveWindow = (day: string, code: ShiftCode | undefined, mode: PartialMode, hours: number): PartialWindow | undefined => {
  const def = code ? SHIFTS[code] : undefined;
  if (!def?.working || !def.start || !def.end) return undefined;
  const start = absenceStart(day, code);
  const end = new Date(start);
  const [eh, em] = def.end.split(':').map(Number);
  end.setHours(eh ?? 0, em ?? 0, 0, 0);
  if (end <= start) end.setDate(end.getDate() + 1);
  const length = (end.getTime() - start.getTime()) / 3_600_000;
  const maxHours = Math.max(0, Math.min(HOURS_PER_DAY, Math.floor(length)) - 1);
  if (mode === 'uscita') {
    const out = new Date(end.getTime() - hours * 3_600_000);
    return { time: toHHMM(out), start: out, maxHours };
  }
  return { time: toHHMM(new Date(start.getTime() + hours * 3_600_000)), start, maxHours };
};

/** "2h · uscita alle 12:00" */
export const partialLabel = (p: { mode: PartialMode; hours: number; time: string }): string =>
  `${p.hours}h · ${p.mode === 'uscita' ? 'uscita alle' : 'entrata alle'} ${p.time}`;

// ---------------------------------------------------------------------------
// Anomalie di timbratura
// ---------------------------------------------------------------------------
export interface PunchAnomaly {
  key: string;
  employeeId: string;
  date: string;
  kind: AnomalyKind;
  detail: string;
  /** Giustificativa già inviata */
  justification?: Justification;
}

/** Minuti di ritardo sull'inizio del turno pianificato (0 se puntuale o non verificabile) */
export const lateMinutes = (rec: Pick<AttendanceRecord, 'date' | 'turnstileIn'>, plan: WeekPlan | undefined): number => {
  const code = plan?.[weekDayOf(rec.date)];
  const start = code ? SHIFTS[code].start : undefined;
  if (!rec.turnstileIn || !start || code === 'N') return 0;
  const late = hhmmToMinutes(rec.turnstileIn) - hhmmToMinutes(start);
  // oltre 4 ore non è un ritardo ma un turno diverso da quello pianificato
  return late > LATE_TOLERANCE_MIN && late <= 240 ? late : 0;
};

export const detectAnomalies = (
  employeeId: string,
  attendance: Record<string, AttendanceRecord>,
  justifications: Justification[],
  today: string,
  /** Turni pianificati del lavoratore: servono a rilevare i ritardi */
  plan?: WeekPlan,
): PunchAnomaly[] => {
  const out: PunchAnomaly[] = [];
  for (const rec of Object.values(attendance)) {
    if (rec.employeeId !== employeeId || rec.justified) continue;
    const candidates: { kind: AnomalyKind; detail: string }[] = [];
    if (rec.date < today && rec.turnstileIn && !rec.turnstileOut)
      candidates.push({ kind: 'Mancata Uscita', detail: `Ingresso tornello ${rec.turnstileIn}, nessuna uscita registrata` });
    if (rec.totemIn && !rec.turnstileIn)
      candidates.push({ kind: 'Mancato Ingresso', detail: `Check totem ${rec.totemIn} senza ingresso al tornello` });
    const late = lateMinutes(rec, plan);
    if (late) {
      const code = plan?.[weekDayOf(rec.date)];
      candidates.push({ kind: 'Ritardo', detail: `Ingresso tornello ${rec.turnstileIn}, turno ${code ? SHIFTS[code].label : ''} dalle ${code ? SHIFTS[code].start : ''} (+${late} min)` });
    }
    for (const c of candidates) {
      const j = justifications.find(
        (x) => x.employeeId === employeeId && x.date === rec.date && x.anomaly === c.kind && x.status !== 'Rifiutato',
      );
      out.push({ key: `${employeeId}|${rec.date}|${c.kind}`, employeeId, date: rec.date, ...c, justification: j });
    }
  }
  return out.sort((a, b) => b.date.localeCompare(a.date));
};

// ---------------------------------------------------------------------------
// Straordinari: timbratura di uscita oltre fine turno pianificato
// ---------------------------------------------------------------------------
export const detectOvertime = (
  employees: Employee[],
  attendance: Record<string, AttendanceRecord>,
  shifts: Record<string, WeekPlan>,
  decisions: Record<string, OvertimeDecision>,
): OvertimeEntry[] => {
  const byId = new Map(employees.map((e) => [e.id, e]));
  const out: OvertimeEntry[] = [];
  for (const rec of Object.values(attendance)) {
    const emp = byId.get(rec.employeeId);
    if (!emp || !rec.turnstileOut) continue;
    const code = shifts[emp.id]?.[weekDayOf(rec.date)];
    const def = code ? SHIFTS[code] : undefined;
    if (!def?.working || !def.end || !def.start || code === 'N') continue;
    const extraMin = hhmmToMinutes(rec.turnstileOut) - hhmmToMinutes(def.end);
    if (extraMin <= OVERTIME_TOLERANCE_MIN) continue;
    const key = `${emp.id}|${rec.date}`;
    out.push({
      key,
      employeeId: emp.id,
      department: emp.department,
      date: rec.date,
      plannedShift: `${def.label} ${def.start}–${def.end}`,
      actualPunch: `${rec.turnstileIn ?? '—'} → ${rec.turnstileOut}`,
      extraHours: Math.round((extraMin / 60) * 4) / 4,
      status: decisions[key] ?? 'In attesa',
    });
  }
  return out.sort((a, b) => b.date.localeCompare(a.date));
};

// ---------------------------------------------------------------------------
// KPI HR / Paghe
// ---------------------------------------------------------------------------
export interface PayrollRow {
  id: string;
  code: string;
  name: string;
  department: DepartmentId;
  role: string;
  monthlyHours: number;
  sicknessHours: number;
  sicknessIncidence: number;
  otherAbsenceHours: number;
  absenteeismRate: number;
  overtimeHours: number;
}

export interface HrKpis {
  employees: number;
  avgAbsenteeism: number;
  sicknessIncidence: number;
  payableOvertime: number;
  totalAbsenceHours: number;
  contractualHours: number;
  rows: PayrollRow[];
}

const pct = (num: number, den: number) => (den > 0 ? (num / den) * 100 : 0);
const round1 = (n: number) => Math.round(n * 10) / 10;

export const payrollRow = (e: Employee): PayrollRow => ({
  id: e.id,
  code: e.code,
  name: e.name,
  department: e.department,
  role: e.role,
  monthlyHours: e.monthlyHours,
  sicknessHours: e.sicknessHours,
  sicknessIncidence: round1(pct(e.sicknessHours, e.monthlyHours)),
  otherAbsenceHours: e.otherAbsenceHours,
  absenteeismRate: round1(pct(e.sicknessHours + e.otherAbsenceHours, e.monthlyHours)),
  overtimeHours: e.overtimeHours,
});

export const computeHrKpis = (employees: Employee[], filter: DepartmentId | 'ALL'): HrKpis => {
  const list = filter === 'ALL' ? employees : employees.filter((e) => e.department === filter);
  const rows = list.map(payrollRow);
  const contractual = rows.reduce((s, r) => s + r.monthlyHours, 0);
  const sickness = rows.reduce((s, r) => s + r.sicknessHours, 0);
  const other = rows.reduce((s, r) => s + r.otherAbsenceHours, 0);
  return {
    employees: rows.length,
    avgAbsenteeism: round1(pct(sickness + other, contractual)),
    sicknessIncidence: round1(pct(sickness, contractual)),
    payableOvertime: rows.reduce((s, r) => s + r.overtimeHours, 0),
    totalAbsenceHours: sickness + other,
    contractualHours: contractual,
    rows,
  };
};

// ---------------------------------------------------------------------------
// Postazioni live: la macchina su cui lavora ciascuno la decide il QR del totem
// ---------------------------------------------------------------------------
export interface LiveStation {
  station: string;
  /** Ora del check al totem (HH:mm) */
  since: string;
}

/** Macchina su cui il lavoratore è ora: check al totem oggi e nessuna uscita dal tornello */
export const liveStationOf = (employeeId: string, attendance: Record<string, AttendanceRecord>, today: string): LiveStation | undefined => {
  const r = attendance[`${employeeId}|${today}`];
  return r?.totemIn && r.totemStation && !r.turnstileOut ? { station: r.totemStation, since: r.totemIn } : undefined;
};

export interface MachineSlot {
  station: string;
  operators: { employee: Employee; since: string }[];
}

/**
 * Quadro macchine del reparto: per ogni postazione gli operatori che ci lavorano adesso
 * (più quelle non censite ma usate oggi), e chi è entrato dal tornello senza check al totem.
 */
export const machineBoard = (
  stations: string[],
  employees: Employee[],
  attendance: Record<string, AttendanceRecord>,
  today: string,
): { machines: MachineSlot[]; noTotem: Employee[] } => {
  const slots = new Map<string, MachineSlot>(stations.map((s) => [s, { station: s, operators: [] }]));
  const noTotem: Employee[] = [];
  for (const e of employees) {
    if (e.indirect) continue; // indiretti: niente macchina
    const live = liveStationOf(e.id, attendance, today);
    if (live) {
      if (!slots.has(live.station)) slots.set(live.station, { station: live.station, operators: [] });
      slots.get(live.station)?.operators.push({ employee: e, since: live.since });
      continue;
    }
    const r = attendance[`${e.id}|${today}`];
    if (r?.turnstileIn && !r.turnstileOut) noTotem.push(e);
  }
  for (const s of slots.values()) s.operators.sort((a, b) => a.since.localeCompare(b.since));
  return { machines: [...slots.values()], noTotem };
};

// ---------------------------------------------------------------------------
// Calendario assenze: divisione del reparto per turno in un giorno
// ---------------------------------------------------------------------------
export interface ShiftGroup {
  /** Turno lavorativo pianificato, oppure OFF (riposo / nessun turno quel giorno) */
  code: ShiftCode | 'OFF';
  label: string;
  /** Orario del turno, es. 06:00–14:00 */
  hours?: string;
  /** Operatori pianificati nel turno */
  planned: Employee[];
  /** Di questi, gli assenti */
  absent: Employee[];
}

const WORKING_SHIFTS: ShiftCode[] = ['M', 'P', 'N', 'G'];

/**
 * Divide il reparto per turno pianificato nel giorno e indica gli assenti di ciascun turno.
 * Gli assenti senza turno lavorativo quel giorno finiscono in "Fuori turno".
 */
export const shiftBreakdown = (
  roster: Employee[],
  shifts: Record<string, WeekPlan>,
  absentIds: Set<string>,
  day: string,
): ShiftGroup[] => {
  const wd = weekDayOf(day);
  const byName = (a: Employee, b: Employee) => a.name.localeCompare(b.name);
  const groups: ShiftGroup[] = WORKING_SHIFTS.map((code) => {
    const planned = roster.filter((e) => shifts[e.id]?.[wd] === code).sort(byName);
    const def = SHIFTS[code];
    return { code, label: def.label, hours: `${def.start}–${def.end}`, planned, absent: planned.filter((e) => absentIds.has(e.id)) };
  });
  const off = roster.filter((e) => !WORKING_SHIFTS.includes(shifts[e.id]?.[wd] as ShiftCode)).sort(byName);
  groups.push({ code: 'OFF', label: 'Fuori turno', planned: off, absent: off.filter((e) => absentIds.has(e.id)) });
  return groups.filter((g) => g.planned.length > 0 || g.absent.length > 0);
};

// ---------------------------------------------------------------------------
// Tempo reale turno per turno: turni in corso e anomalie di ciascun turno
// ---------------------------------------------------------------------------
export interface ShiftSlot {
  code: ShiftCode;
  /** Giorno in cui il turno inizia (la notte 22–06 appartiene al giorno in cui comincia) */
  day: string;
  start: Date;
  end: Date;
}

/** Turni lavorativi di un giorno, con inizio e fine reali (la notte finisce il giorno dopo) */
export const shiftSlotsOf = (day: string): ShiftSlot[] =>
  WORKING_SHIFTS.map((code) => {
    const def = SHIFTS[code];
    const start = absenceStart(day, code);
    const end = absenceStart(day, code);
    const [eh, em] = (def.end ?? '00:00').split(':').map(Number);
    end.setHours(eh ?? 0, em ?? 0, 0, 0);
    if (end <= start) end.setDate(end.getDate() + 1);
    return { code, day, start, end };
  });

/** Turni in corso adesso (anche la notte iniziata ieri) */
export const activeShifts = (now: Date, today: string): ShiftSlot[] =>
  [...shiftSlotsOf(addDays(today, -1)), ...shiftSlotsOf(today)].filter((s) => s.start <= now && now < s.end);

/** Chiave del turno a ciclo continuo in corso (M, P o N): cambia a ogni cambio turno */
export const currentShiftKey = (now: Date, today: string): string => {
  const s = activeShifts(now, today).find((x) => x.code !== 'G');
  return s ? `${s.day}|${s.code}` : today;
};

export type ShiftIssueKind = 'Non timbrato' | 'Assenza non giustificata' | 'Ritardo' | 'Manca totem' | 'Mancato Ingresso' | 'Mancata Uscita';
export interface ShiftIssue {
  key: string;
  employee: Employee;
  day: string;
  code: ShiftCode;
  kind: ShiftIssueKind;
  detail: string;
  /** Da giustificare, oppure giustificativa/richiesta già inviata e da decidere */
  status: 'Da giustificare' | 'Giustificativa in attesa';
}

/** Minuti dopo l'ingresso al tornello entro cui l'operatore deve passare dal totem */
export const TOTEM_GRACE_MIN = 15;
/** Minuti dopo fine turno oltre i quali manca l'uscita */
export const EXIT_GRACE_MIN = 60;

const hm = (d: Date) => `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;

/**
 * Anomalie di un turno (in corso o concluso) non ancora giustificate: chi non ha timbrato, i ritardi,
 * il totem mancante (solo operatori), l'ingresso o l'uscita mancanti. Si aggiorna con l'ora: un
 * "Non timbrato" a fine turno diventa "Assenza non giustificata".
 */
export const shiftIssues = (
  slot: ShiftSlot,
  employees: Employee[],
  attendance: Record<string, AttendanceRecord>,
  shifts: Record<string, WeekPlan>,
  justifications: Justification[],
  requests: LeaveRequest[],
  now: Date,
  today: string,
): ShiftIssue[] => {
  if (now < slot.start) return [];
  const wd = weekDayOf(slot.day);
  const elapsed = (now.getTime() - slot.start.getTime()) / 60_000;
  const ended = now >= slot.end;
  const def = SHIFTS[slot.code];
  const out: ShiftIssue[] = [];
  for (const e of employees) {
    if (shifts[e.id]?.[wd] !== slot.code) continue;
    if (slot.day === today && isAbsentStatus(e)) continue;
    const leave = requests.filter((r) => r.employeeId === e.id && r.startDate <= slot.day && r.endDate >= slot.day);
    if (leave.some((r) => r.status === 'Approvato')) continue;
    const rec = attendance[`${e.id}|${slot.day}`];
    if (rec?.justified) continue;
    const just = (kind: AnomalyKind) => justifications.find((j) => j.employeeId === e.id && j.date === slot.day && j.anomaly === kind && j.status !== 'Rifiutato');
    const push = (kind: ShiftIssueKind, detail: string, j?: { status: string }) => {
      if (j?.status === 'Approvato') return;
      out.push({ key: `${e.id}|${slot.day}|${kind}`, employee: e, day: slot.day, code: slot.code, kind, detail, status: j ? 'Giustificativa in attesa' : 'Da giustificare' });
    };
    if (!rec?.turnstileIn) {
      if (rec?.totemIn) push('Mancato Ingresso', `Totem ${rec.totemIn} senza ingresso al tornello`, just('Mancato Ingresso'));
      else if (elapsed > LATE_TOLERANCE_MIN) {
        const pending = leave.find((r) => r.status === 'In attesa');
        push(ended ? 'Assenza non giustificata' : 'Non timbrato', ended ? `Nessuna timbratura nel turno ${def.label} ${def.start}–${def.end}` : `Turno ${def.label} iniziato alle ${def.start}, nessun ingresso al tornello`, pending);
      }
      continue;
    }
    const late = lateMinutes(rec, shifts[e.id]);
    if (late) push('Ritardo', `Ingresso tornello ${rec.turnstileIn}, turno dalle ${def.start} (+${late} min)`, just('Ritardo'));
    if (!e.indirect && !rec.totemIn && !rec.turnstileOut && hhmmToMinutes(hm(now)) - hhmmToMinutes(rec.turnstileIn) > TOTEM_GRACE_MIN && !ended)
      push('Manca totem', `Entrato alle ${rec.turnstileIn}, nessun check al totem macchina`);
    if (!rec.turnstileOut && now.getTime() > slot.end.getTime() + EXIT_GRACE_MIN * 60_000)
      push('Mancata Uscita', `Ingresso ${rec.turnstileIn}, nessuna uscita registrata (fine turno ${def.end})`, just('Mancata Uscita'));
  }
  return out.sort((a, b) => a.employee.name.localeCompare(b.employee.name));
};
