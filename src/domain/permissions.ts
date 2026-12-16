// ---------------------------------------------------------------------------
// Ruoli e permessi: unica fonte di verità, usata dal server (che li impone)
// e dal client (che mostra solo le funzioni consentite).
// ---------------------------------------------------------------------------
import type { DepartmentId, Employee } from './types';

export const ROLES = ['DIPENDENTE', 'CAPOTURNO', 'CAPOREPARTO', 'HR', 'MANAGER', 'IT'] as const;
export type Role = (typeof ROLES)[number];

export const ROLE_LABEL: Record<Role, string> = {
  DIPENDENTE: 'Dipendente',
  CAPOTURNO: 'Capoturno',
  CAPOREPARTO: 'Caporeparto',
  HR: 'HR',
  MANAGER: 'Manager',
  IT: 'IT',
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
  /** Affidare mansioni (es. capo reparto) e ruoli di sicurezza (antincendio, primo soccorso…) e gestirne i cataloghi */
  'assignments.manage',
  /** Ripristinare i dati demo */
  'demo.reset',
  /** Codificare macchine, totem e tornelli delle timbrature */
  'devices.manage',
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
  // Capoturno: stesso reparto del caporeparto, ma permessi e congedi li decide solo il caporeparto.
  // Niente straordinari, analytics e listone: vede la squadra del suo turno. Giustifica ritardi e mancate timbrature.
  CAPOTURNO: LEAD_CAPS.filter((c) => !(['leave.decide', 'overtime.decide', 'analytics.view', 'roster.manage'] as Capability[]).includes(c)),
  // HR: tutto tranne la codifica dell'impianto (macchine, totem, tornelli), che è dell'IT
  HR: CAPABILITIES.filter((c) => c !== 'devices.manage'),
  // Manager (Plant, Quality, Production, Logistics, Project): vedono tutto, in sola lettura.
  // Decidono soltanto per gli impiegati d'ufficio (vedi canActOnEmployee e managerActsOn).
  MANAGER: ['manager.view', 'absences.view', 'attendance.view', 'analytics.view', 'departments.all', 'payroll.view'],
  // IT: configura l'impianto (macchine, totem, tornelli) e crea gli account HR e IT; non vede i dati del personale
  IT: ['users.manage', 'devices.manage'],
};

/** Ruoli che l'utente può creare e gestire negli account (l'IT solo HR e IT) */
export const manageableRoles = (role: Role): readonly Role[] => (role === 'IT' ? ['HR', 'IT'] : role === 'HR' ? ROLES : []);

/** Reparto e mansione degli impiegati d'ufficio: gli unici su cui i manager possono intervenire */
export const OFFICE_DEPARTMENT = 'OFFICE';
export const OFFICE_JOB_ROLE = 'Impiegato Ufficio';
export const isOfficeEmployee = (e: Pick<Employee, 'department'> & { role?: string }): boolean =>
  e.department === OFFICE_DEPARTMENT || e.role === OFFICE_JOB_ROLE;

/** Ruolo con visione completa ma senza poter intervenire (salvo gli impiegati d'ufficio) */
export const isViewer = (role: Role): boolean => role === 'MANAGER';

/** Il ruolo lavora su un reparto o è un lavoratore (serve il reparto alla creazione dell'accesso) */
export const needsDepartment = (role: Role): boolean => role === 'DIPENDENTE' || isDeptLead(role);

/** Il manager può decidere per questo lavoratore? Solo impiegati d'ufficio, mai se stesso */
export const managerActsOn = (user: Pick<SessionUser, 'role' | 'employeeId'>, e: Pick<Employee, 'id' | 'department'> & { role?: string }): boolean =>
  isViewer(user.role) && user.employeeId !== e.id && isOfficeEmployee(e);

/** Utente autenticato (senza dati sensibili) */
export interface SessionUser {
  id: string;
  username: string;
  displayName: string;
  role: Role;
  /** Lavoratore collegato (obbligatorio per DIPENDENTE) */
  employeeId?: string;
  /** Reparto gestito (obbligatorio per CAPOREPARTO e CAPOTURNO) */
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
  can(user, 'departments.all') || (isDeptLead(user.role) && user.department === dept);

/** Ruoli legati a un reparto (caporeparto e capoturno) */
export const isDeptLead = (role: Role): boolean => role === 'CAPOREPARTO' || role === 'CAPOTURNO';

/**
 * L'utente può operare su questo lavoratore?
 * HR: tutti · Caporeparto/Capoturno: lavoratori del proprio reparto · Dipendente: solo se stesso ·
 * Manager: se stesso e gli impiegati d'ufficio (vede tutto, ma non interviene sugli altri).
 */
export const canActOnEmployee = (user: SessionUser, employee: Pick<Employee, 'id' | 'department'> & { role?: string }): boolean =>
  user.role === 'DIPENDENTE'
    ? user.employeeId === employee.id
    : isViewer(user.role)
      ? user.employeeId === employee.id || isOfficeEmployee(employee)
      : canAccessDepartment(user, employee.department);
