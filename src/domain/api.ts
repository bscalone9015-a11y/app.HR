// Contratto condiviso client ↔ server (solo tipi: nessun codice a runtime)
import type { Role, SessionUser } from './permissions';
import type { JobRole } from './hierarchy';
import type { Device, DeviceKind, TurnstileDirection } from './devices';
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
  PartialMode,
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
  /** Catalogo dei ruoli di sicurezza (antincendio, primo soccorso, carrellista…), gestito dall'HR */
  safetyRoles: string[];
  /** Mansioni con la gerarchia: chi gestisce i permessi di chi (gestita dall'HR) */
  jobRoles: JobRole[];
  /** Macchine con totem e tornelli delle timbrature (codificati dall'IT) */
  devices: Device[];
  /** HR: richieste di registrazione dei lavoratori in attesa di approvazione */
  registrationRequests?: RegistrationRequest[];
  /** HR e IT: codice aziendale da dare ai lavoratori per registrarsi (versione ufficiale) */
  companyCode?: string;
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
  /** Permesso a ore in un solo giorno: l'orario lo calcola il server dal turno */
  partial?: { mode: PartialMode; hours: number };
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
  /** Registrazione dei nuovi lavoratori aperta dalla schermata di accesso */
  registration?: boolean;
  /** Reparti tra cui sceglie chi si registra */
  departments?: DepartmentId[];
  /** Versione ufficiale appena installata: nessun account, va creato l'account IT */
  setup?: boolean;
  /** Versione ufficiale: per registrarsi serve il codice aziendale e la richiesta va approvata dall'HR */
  approval?: boolean;
  /** Titolare del trattamento dei dati, mostrato nell'informativa privacy */
  company?: { name: string; email: string };
}

/** Lavoratore che si è registrato e aspetta l'approvazione dell'ufficio HR */
export interface RegistrationRequest {
  id: string;
  firstName: string;
  lastName: string;
  phone: string;
  email: string;
  department: DepartmentId;
  createdAt: string;
}

/** Eliminazione del proprio account: serve la password attuale */
export interface DeleteAccountInput {
  password: string;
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
  /** Di default, per il dipendente, la matricola */
  username?: string;
  password: string;
}

/** HR: modifica di qualsiasi account (dati, ruolo, reparto, stato, password) */
export interface UpdateUserInput {
  active?: boolean;
  password?: string;
  firstName?: string;
  lastName?: string;
  phone?: string;
  email?: string;
  /** Tra caporeparto, capoturno e HR; il dipendente resta dipendente */
  role?: Role;
  /** Reparto gestito (capi) o reparto del lavoratore (dipendente: sposta anche il listone) */
  department?: DepartmentId;
  /** Dipendente: mansione nel nuovo reparto */
  jobRole?: string;
}

/** HR: eliminazione di un account (es. dimissioni) */
export interface DeleteUserInput {
  /** Dipendente: toglie anche il lavoratore dal listone, con turni, richieste e timbrature */
  removeFromRoster?: boolean;
}

// ------------------------------------------------------------------ accesso biometrico
/** Opzioni per creare la passkey del dispositivo (Face ID / impronta) */
export interface BiometricRegisterOptions {
  challenge: string;
  rpName: string;
  user: { id: string; name: string; displayName: string };
  /** Passkey già registrate per questo account */
  excludeCredentials: string[];
}

export interface BiometricRegisterInput {
  id: string;
  publicKey: string;
  clientDataJSON: string;
  authenticatorData: string;
  label: string;
}

export interface BiometricLoginInput {
  id: string;
  clientDataJSON: string;
  authenticatorData: string;
  signature: string;
}

export interface BiometricDevice {
  id: string;
  label: string;
  createdAt: string;
  lastUsedAt?: string;
}

// ------------------------------------------------------------------ questionario iniziale
/** Dati del listone scelti dal lavoratore: solo il reparto (mansione e ruoli li assegna l'HR) */
export interface OnboardingProfile {
  department: DepartmentId;
}

// ------------------------------------------------------------------ configurazione iniziale e dispositivi (IT)
/** Primo avvio della versione ufficiale: crea l'account IT, che poi crea gli account HR */
export interface SetupInput {
  firstName: string;
  lastName: string;
  phone: string;
  email: string;
  username: string;
  password: string;
}

/** IT: nuova macchina (con il suo totem) o nuovo tornello */
export interface DeviceInput {
  kind: DeviceKind;
  code: string;
  name?: string;
  department?: DepartmentId;
  totem?: string;
  direction?: TurnstileDirection;
}

/** IT: modifica di un dispositivo (il tipo non cambia) */
export interface DeviceUpdateInput {
  code?: string;
  name?: string;
  department?: DepartmentId;
  totem?: string;
  direction?: TurnstileDirection;
  active?: boolean;
}

// ------------------------------------------------------------------ registrazione e incarichi
/** Registrazione di un nuovo lavoratore dalla schermata di accesso */
export interface RegisterInput {
  firstName: string;
  lastName: string;
  phone: string;
  email: string;
  /** Unica scelta del lavoratore: aggiorna il listone del reparto */
  department: DepartmentId;
  password: string;
  /** Versione ufficiale: codice aziendale ricevuto dall'ufficio HR */
  companyCode?: string;
}

/** Registrazione riuscita (demo) o configurazione iniziale: si entra subito con il nuovo account */
export interface RegisterResponse extends MeResponse {
  notice: Notice;
}

/** Versione ufficiale: la registrazione resta in attesa dell'approvazione dell'ufficio HR */
export interface PendingRegistrationResponse {
  pending: true;
  notice: Notice;
}

/** HR: nuovo ruolo di sicurezza nel catalogo (es. "Addetto evacuazione") */
export interface SafetyRoleInput {
  name: string;
}

/** HR: nuova mansione nel catalogo, con la mansione che la gestisce */
export interface JobRoleInput {
  name: string;
  manager?: string;
}

/** HR: chi gestisce la mansione (null = solo l'HR) */
export interface JobRoleManagerInput {
  manager: string | null;
}

/** HR: mansioni previste nel reparto (es. "Capo reparto presse HF+taglio") */
export interface DepartmentRolesInput {
  roles: string[];
}

export interface OnboardingInput {
  firstName: string;
  lastName: string;
  phone: string;
  email: string;
  /** Solo dipendente */
  profile?: OnboardingProfile;
  /** Caporeparto e capoturno: reparto a cui sono assegnati */
  department?: DepartmentId;
}
