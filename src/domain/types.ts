// ---------------------------------------------------------------------------
// WorkShift Pro — domain model
// ---------------------------------------------------------------------------

export const DEPARTMENT_IDS = [
  'PRESSE HF+TAGLIO',
  'LASER CUTTING+ SHOT BLASTING',
  "QUALITA'",
  'MANUTENZIONE',
  'WELDING LINE',
  'OFFICE',
] as const;

export type DepartmentId = (typeof DEPARTMENT_IDS)[number];

export interface Department {
  id: DepartmentId;
  /** Caporeparto */
  lead: string;
  roles: string[];
  stations: string[];
}

export const EMPLOYEE_STATUSES = ['In Servizio', 'In Turno', 'Assente / Permesso', 'Malattia'] as const;
export type EmployeeStatus = (typeof EMPLOYEE_STATUSES)[number];

export interface Balances {
  /** Ore di ferie residue */
  vacationHours: number;
  /** Ore ROL residue */
  rolHours: number;
  /** Ore Legge 104/92 residue nel mese */
  law104Hours: number;
}

export interface Employee {
  id: string;
  /** Matricola, es. EMP-89421 */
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
  balances: Balances;
  /** Contatti (dal questionario iniziale o dalla creazione dell'account) */
  phone?: string;
  email?: string;
  /** Data di compilazione del questionario iniziale */
  onboardedAt?: string;
  /**
   * Indiretto produttivo (caporeparto, capoturno): timbra solo al tornello,
   * nessun 2° check al totem macchina.
   */
  indirect?: boolean;
}

export const LEAVE_TYPES = [
  'Ferie',
  'Permesso ROL',
  'Legge 104/92',
  'Sciopero',
  'Congedo Parentale',
  'Congedo Matrimoniale',
  'Donazione Sangue',
  'Malattia',
  'Permesso Studio',
] as const;
export type LeaveType = (typeof LEAVE_TYPES)[number];

export type RequestStatus = 'In attesa' | 'Approvato' | 'Rifiutato' | 'Rifiutato (Auto 10%)' | 'Rifiutato (Auto preavviso)';

export interface LeaveRequest {
  id: string;
  employeeId: string;
  department: DepartmentId;
  type: LeaveType;
  /** ISO yyyy-mm-dd */
  startDate: string;
  endDate: string;
  notes: string;
  status: RequestStatus;
  createdAt: string;
  decidedAt?: string;
  /** Motivazione (rifiuto automatico o manuale) */
  reason?: string;
  /** Ore conteggiate in busta paga al momento dell'approvazione */
  hours: number;
  /** Permesso a ore: solo una parte del turno di un giorno (assente = giornata intera) */
  partial?: PartialLeave;
}

/** Uscita anticipata (si lavora l'inizio del turno) o entrata posticipata (si lavora la fine) */
export const PARTIAL_MODES = ['uscita', 'entrata'] as const;
export type PartialMode = (typeof PARTIAL_MODES)[number];

export interface PartialLeave {
  mode: PartialMode;
  /** Ore di permesso */
  hours: number;
  /** HH:mm: ora di uscita anticipata o di entrata posticipata */
  time: string;
}

export const JUSTIFICATION_REASONS = [
  'Guasto/Mancato Funzionamento Tornello',
  'Dimenticanza Badge / QR',
  'Servizio Esterno / Trasferta',
  'Emergenza / Uscita Autorizzata',
  'Ritardo trasporti / traffico',
  'Motivi personali / familiari',
  'Visita medica',
] as const;
export type JustificationReason = (typeof JUSTIFICATION_REASONS)[number];

export const ANOMALY_KINDS = ['Mancata Uscita', 'Mancato Ingresso', 'Ritardo'] as const;
export type AnomalyKind = (typeof ANOMALY_KINDS)[number];

export interface Justification {
  id: string;
  employeeId: string;
  department: DepartmentId;
  date: string;
  anomaly: AnomalyKind;
  reason: JustificationReason;
  /** Orario effettivo dichiarato HH:mm */
  actualTime: string;
  notes: string;
  status: 'In attesa' | 'Approvato' | 'Rifiutato';
  createdAt: string;
  decidedAt?: string;
}

export type ScanTarget = 'TORNELLO' | 'TOTEM';

/** Log presenze giornaliero (chiave: `${employeeId}|${date}`) */
export interface AttendanceRecord {
  employeeId: string;
  date: string;
  turnstileIn?: string;
  turnstileOut?: string;
  totemIn?: string;
  totemStation?: string;
  /** Sanata da giustificativa approvata */
  justified?: boolean;
}

export const SHIFT_CODES = ['M', 'P', 'N', 'G', 'R', 'F'] as const;
export type ShiftCode = (typeof SHIFT_CODES)[number];

export interface ShiftDef {
  code: ShiftCode;
  label: string;
  start?: string;
  end?: string;
  working: boolean;
}

export const WEEK_DAYS = ['Lun', 'Mar', 'Mer', 'Gio', 'Ven', 'Sab', 'Dom'] as const;
export type WeekDay = (typeof WEEK_DAYS)[number];

export type WeekPlan = Partial<Record<WeekDay, ShiftCode>>;

export type OvertimeDecision = 'In attesa' | 'Approvato' | 'Rifiutato';

/** Straordinario rilevato confrontando turno pianificato e timbratura */
export interface OvertimeEntry {
  key: string;
  employeeId: string;
  department: DepartmentId;
  date: string;
  plannedShift: string;
  actualPunch: string;
  extraHours: number;
  status: OvertimeDecision;
}

export interface ScanEvent {
  id: string;
  employeeId: string;
  target: ScanTarget;
  station: string;
  at: string;
  token: string;
}

// ---------------------------------------------------------------------------
// Notifiche al lavoratore
// ---------------------------------------------------------------------------
export type NotificationKind = 'rifiuto' | 'turno';

export interface AppNotification {
  id: string;
  employeeId: string;
  kind: NotificationKind;
  title: string;
  message: string;
  /** ISO datetime */
  createdAt: string;
  readAt?: string;
}
