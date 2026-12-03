// Contratto condiviso client ↔ server (solo tipi: nessun codice a runtime)
import type { Role, SessionUser } from './permissions';
import type { AbsenteeismSnapshot } from './rules';
import type {
  AnomalyKind,
  AppNotification,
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
  /** Statistiche calcolate dal server sui dati completi (visibili anche a chi non vede i singoli) */
  stats: {
    absenteeism: Partial<Record<DepartmentId, AbsenteeismSnapshot>>;
    /** Assenti per giorno lavorativo (yyyy-mm-dd → numero), per reparto */
    calendar: Partial<Record<DepartmentId, Record<string, number>>>;
  };
  departments: Department[];
  employees: Employee[];
  requests: LeaveRequest[];
  justifications: Justification[];
  attendance: Record<string, AttendanceRecord>;
  shifts: Record<string, WeekPlan>;
  overtimeDecisions: Record<string, OvertimeDecision>;
  scans: ScanEvent[];
  /** Notifiche del lavoratore collegato all'account (vuoto per chi non è un lavoratore) */
  notifications: AppNotification[];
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
  /** Assente = invariato */
  phone?: string;
  email?: string;
}

export interface ShiftInput {
  employeeId: string;
  day: WeekDay;
  code: ShiftCode;
}

export interface DecisionInput {
  decision: 'Approvato' | 'Rifiutato';
}

// ------------------------------------------------------------------ autenticazione
export interface LoginInput {
  username: string;
  password: string;
}

export interface AuthConfig {
  /** Ambiente demo: il login mostra gli account di prova */
  demo: boolean;
  demoPassword?: string;
  demoAccounts?: { username: string; role: Role; displayName: string; detail: string }[];
}

export interface MeResponse {
  user: SessionUser;
}

export interface ChangePasswordInput {
  currentPassword: string;
  newPassword: string;
}

/** Account come visto dalla gestione utenti (mai l'hash della password) */
export interface UserAccount extends SessionUser {
  active: boolean;
  createdAt: string;
}

export interface CreateUserInput {
  role: Role;
  firstName: string;
  lastName: string;
  phone: string;
  email: string;
  /** Dipendente: reparto assegnato (aggiorna il listone) · Caporeparto: reparto gestito */
  department?: DepartmentId;
  /** Dipendente già presente nel listone, senza accesso */
  employeeId?: string;
  jobRole?: string;
  station?: string;
  /** Di default, per il dipendente, la matricola */
  username?: string;
  password: string;
}

export interface UpdateUserInput {
  active?: boolean;
  password?: string;
}

// ------------------------------------------------------------------ questionario iniziale
/** Dati del listone confermati o corretti dal lavoratore */
export interface OnboardingProfile {
  department: DepartmentId;
  role: string;
  station: string;
  certs: string[];
}

/** Operatore mancante segnalato dal caporeparto */
export interface NewOperatorInput {
  code: string;
  name: string;
  role: string;
  station: string;
}

export interface OnboardingInput {
  firstName: string;
  lastName: string;
  phone: string;
  email: string;
  /** Solo dipendente */
  profile?: OnboardingProfile;
  /** Solo caporeparto: operatori da aggiungere al listone del reparto */
  newOperators?: NewOperatorInput[];
}
