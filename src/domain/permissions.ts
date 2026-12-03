// ---------------------------------------------------------------------------
// Ruoli e permessi: unica fonte di verità, usata dal server (che li impone)
// e dal client (che mostra solo le funzioni consentite).
// ---------------------------------------------------------------------------
import type { DepartmentId, Employee } from './types';

export const ROLES = ['DIPENDENTE', 'CAPOREPARTO', 'HR'] as const;
export type Role = (typeof ROLES)[number];

export const ROLE_LABEL: Record<Role, string> = {
  DIPENDENTE: 'Dipendente',
  CAPOREPARTO: 'Caporeparto',
  HR: 'HR',
};

export const CAPABILITIES = [
  /** Vista di gestione reparto */
  'manager.view',
  /** Approvare/rifiutare permessi e congedi */
  'leave.decide',
  /** Approvare/rifiutare giustificative di mancata timbratura */
  'justification.decide',
  /** Aggiungere e modificare lavoratori del listone */
  'roster.manage',
  /** Assegnare e modificare turni */
  'shifts.manage',
  /** Calendario degli assenti del reparto, con i nomi */
  'absences.view',
  /** Approvare/rifiutare straordinari */
  'overtime.decide',
  /** Vedere il doppio check presenze del reparto */
  'attendance.view',
  /** Analytics assenze */
  'analytics.view',
  /** Operare su tutti i reparti */
  'departments.all',
  /** Gestire le timbrature QR (registrazione scansioni tornello/totem) */
  'scans.manage',
  /** KPI paghe ed export buste paga */
  'payroll.view',
  /** Modificare ore contrattuali, malattia, saldi e straordinari del lavoratore */
  'payroll.edit',
  /** Gestire account e accessi */
  'users.manage',
  /** Ripristinare i dati demo */
  'demo.reset',
] as const;
export type Capability = (typeof CAPABILITIES)[number];

const LEAD_CAPS: Capability[] = [
  'manager.view',
  'leave.decide',
  'absences.view',
  'justification.decide',
  'roster.manage',
  'shifts.manage',
  'overtime.decide',
  'attendance.view',
  'analytics.view',
];

export const ROLE_CAPABILITIES: Record<Role, readonly Capability[]> = {
  DIPENDENTE: [],
  CAPOREPARTO: LEAD_CAPS,
  HR: CAPABILITIES,
};

/** Utente autenticato (senza dati sensibili) */
export interface SessionUser {
  id: string;
  username: string;
  displayName: string;
  role: Role;
  /** Lavoratore collegato (obbligatorio per DIPENDENTE) */
  employeeId?: string;
  /** Reparto gestito (obbligatorio per CAPOREPARTO) */
  department?: DepartmentId;
  phone?: string;
  email?: string;
  /** Questionario iniziale compilato (al primo accesso) */
  onboarded: boolean;
}

export const can = (user: Pick<SessionUser, 'role'> | null | undefined, cap: Capability): boolean =>
  !!user && ROLE_CAPABILITIES[user.role].includes(cap);

/** Il reparto rientra nel perimetro dell'utente? */
export const canAccessDepartment = (user: SessionUser, dept: DepartmentId): boolean =>
  can(user, 'departments.all') || (user.role === 'CAPOREPARTO' && user.department === dept);

/**
 * L'utente può operare su questo lavoratore?
 * HR: tutti · Caporeparto: lavoratori del proprio reparto · Dipendente: solo se stesso.
 */
export const canActOnEmployee = (user: SessionUser, employee: Pick<Employee, 'id' | 'department'>): boolean =>
  user.role === 'DIPENDENTE' ? user.employeeId === employee.id : canAccessDepartment(user, employee.department);
