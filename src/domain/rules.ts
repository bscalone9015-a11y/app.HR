// ---------------------------------------------------------------------------
// Pure business rules: absenteeism (10% rule), anomalies, overtime, HR KPIs.
// No React / no store here, so everything is unit-testable.
// ---------------------------------------------------------------------------
import { ABSENCE_THRESHOLD, HOURS_PER_DAY, OVERTIME_TOLERANCE_MIN, SHIFTS } from './constants';
import type {
  AnomalyKind,
  AttendanceRecord,
  Department,
  DepartmentId,
  Employee,
  Justification,
  LeaveRequest,
  OvertimeDecision,
  OvertimeEntry,
  RequestStatus,
  WeekPlan,
} from './types';
import { hhmmToMinutes, weekDayOf, workingDaysBetween } from '../lib/dates';

export const ACTIVE_STATUSES: RequestStatus[] = ['Approvato', 'In attesa'];

export const isActiveRequest = (r: LeaveRequest, today: string): boolean =>
  ACTIVE_STATUSES.includes(r.status) && r.endDate >= today;

export const isAbsentStatus = (e: Employee): boolean => e.status === 'Assente / Permesso' || e.status === 'Malattia';

/** Denominatore: forza lavoro dichiarata, mai inferiore al personale censito nel listone */
export const departmentHeadcount = (dept: Department, employees: Employee[]): number =>
  Math.max(dept.totalEmployees, employees.filter((e) => e.department === dept.id).length);

/**
 * Insieme dei lavoratori assenti nel reparto: richieste attive (Approvato / In attesa)
 * non ancora concluse + lavoratori con stato operativo di assenza/malattia.
 */
export const absentEmployeeIds = (
  deptId: DepartmentId,
  employees: Employee[],
  requests: LeaveRequest[],
  today: string,
): Set<string> => {
  const inDept = new Set(employees.filter((e) => e.department === deptId).map((e) => e.id));
  const ids = new Set<string>();
  for (const r of requests) if (inDept.has(r.employeeId) && isActiveRequest(r, today)) ids.add(r.employeeId);
  for (const e of employees) if (e.department === deptId && isAbsentStatus(e)) ids.add(e.id);
  return ids;
};

export interface AbsenteeismSnapshot {
  absent: number;
  total: number;
  percent: number;
  level: 'ok' | 'warning' | 'critical';
}

export const absenteeismLevel = (percent: number): AbsenteeismSnapshot['level'] =>
  percent > ABSENCE_THRESHOLD ? 'critical' : percent >= ABSENCE_THRESHOLD * 0.7 ? 'warning' : 'ok';

export const departmentAbsenteeism = (
  dept: Department,
  employees: Employee[],
  requests: LeaveRequest[],
  today: string,
): AbsenteeismSnapshot => {
  const total = departmentHeadcount(dept, employees);
  const absent = absentEmployeeIds(dept.id, employees, requests, today).size;
  const percent = total > 0 ? (absent / total) * 100 : 0;
  return { absent, total, percent, level: absenteeismLevel(percent) };
};

export interface ThresholdCheck {
  allowed: boolean;
  projectedPercent: number;
  projectedAbsent: number;
  total: number;
  reason?: string;
}

/**
 * Regola critica: una nuova richiesta che porta il reparto oltre il 10% è rifiutata automaticamente.
 * Se il lavoratore è già conteggiato come assente, la richiesta non aumenta la percentuale.
 */
export const checkAbsenceThreshold = (
  employee: Employee,
  dept: Department,
  employees: Employee[],
  requests: LeaveRequest[],
  today: string,
): ThresholdCheck => {
  const ids = absentEmployeeIds(dept.id, employees, requests, today);
  ids.add(employee.id);
  const total = departmentHeadcount(dept, employees);
  const projectedPercent = total > 0 ? (ids.size / total) * 100 : 100;
  const allowed = projectedPercent <= ABSENCE_THRESHOLD + 1e-9;
  return {
    allowed,
    projectedPercent,
    projectedAbsent: ids.size,
    total,
    reason: allowed
      ? undefined
      : `Rifiuto automatico: con questa assenza il reparto ${dept.id} salirebbe al ${projectedPercent.toFixed(1)}% ` +
        `(${ids.size}/${total} assenti), oltre la soglia massima del ${ABSENCE_THRESHOLD}%.`,
  };
};

export const leaveHours = (startDate: string, endDate: string): number =>
  workingDaysBetween(startDate, endDate) * HOURS_PER_DAY;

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

export const detectAnomalies = (
  employeeId: string,
  attendance: Record<string, AttendanceRecord>,
  justifications: Justification[],
  today: string,
): PunchAnomaly[] => {
  const out: PunchAnomaly[] = [];
  for (const rec of Object.values(attendance)) {
    if (rec.employeeId !== employeeId || rec.justified) continue;
    const candidates: { kind: AnomalyKind; detail: string }[] = [];
    if (rec.date < today && rec.turnstileIn && !rec.turnstileOut)
      candidates.push({ kind: 'Mancata Uscita', detail: `Ingresso tornello ${rec.turnstileIn}, nessuna uscita registrata` });
    if (rec.totemIn && !rec.turnstileIn)
      candidates.push({ kind: 'Mancato Ingresso', detail: `Check totem ${rec.totemIn} senza ingresso al tornello` });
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
