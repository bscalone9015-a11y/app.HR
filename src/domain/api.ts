// Contratto condiviso client ↔ server (solo tipi: nessun codice a runtime)
import type {
  AnomalyKind,
  AttendanceRecord,
  Department,
  DepartmentId,
  Employee,
  EmployeeStatus,
  Justification,
  JustificationReason,
  LeaveRequest,
  LeaveType,
  OvertimeDecision,
  ScanEvent,
  ScanTarget,
  ShiftCode,
  WeekDay,
  WeekPlan,
} from './types';

export type NoticeKind = 'success' | 'error' | 'warning' | 'info';

/** Messaggio per l'utente prodotto dal server (mostrato come toast) */
export interface Notice {
  kind: NoticeKind;
  title: string;
  message?: string;
}

export interface Snapshot {
  version: number;
  departments: Department[];
  employees: Employee[];
  requests: LeaveRequest[];
  justifications: Justification[];
  attendance: Record<string, AttendanceRecord>;
  shifts: Record<string, WeekPlan>;
  overtimeDecisions: Record<string, OvertimeDecision>;
  scans: ScanEvent[];
}

/** Risposta di ogni mutazione: esito, eventuale notifica e stato aggiornato */
export interface MutationResponse<T = unknown> {
  ok: boolean;
  notice?: Notice;
  result?: T;
  state: Snapshot;
}

export interface ErrorResponse {
  ok: false;
  notice: Notice;
}

export interface LeaveInput {
  employeeId: string;
  type: LeaveType;
  startDate: string;
  endDate: string;
  notes: string;
}

export interface LeaveDecisionInput {
  decision: 'Approvato' | 'Rifiutato';
  reason?: string;
}

export interface JustificationInput {
  employeeId: string;
  date: string;
  anomaly: AnomalyKind;
  reason: JustificationReason;
  actualTime: string;
  notes: string;
}

export interface ScanInput {
  employeeId: string;
  target: ScanTarget;
  token: string;
  station?: string;
}

export interface EmployeeInput {
  id?: string;
  code: string;
  name: string;
  department: DepartmentId;
  role: string;
  station: string;
  certs: string[];
  status: EmployeeStatus;
  monthlyHours: number;
  sicknessHours: number;
  otherAbsenceHours: number;
  overtimeHours: number;
  balances: Employee['balances'];
}

export interface ShiftInput {
  employeeId: string;
  day: WeekDay;
  code: ShiftCode;
}

export interface DecisionInput {
  decision: 'Approvato' | 'Rifiutato';
}
