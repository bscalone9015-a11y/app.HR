// Validazione degli input HTTP: nessun dato raggiunge i servizi senza passare da qui
import { z } from 'zod';
import { EMAIL_ERROR, EMAIL_RE, normalizePhone, PHONE_ERROR, PHONE_RE } from '../src/domain/contacts';
import { needsDepartment, ROLES } from '../src/domain/permissions';
import { DEVICE_CODE_PATTERN, DEVICE_KINDS, normalizeDeviceCode, TURNSTILE_DIRECTIONS } from '../src/domain/devices';
import {
  DEPARTMENT_IDS,
  EMPLOYEE_STATUSES,
  ANOMALY_KINDS,
  JUSTIFICATION_REASONS,
  LEAVE_TYPES,
  PARTIAL_MODES,
  SHIFT_CODES,
  WEEK_DAYS,
} from '../src/domain/types';

const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Data nel formato AAAA-MM-GG')
  .refine((s) => !Number.isNaN(Date.parse(s)), 'Data non valida');
const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Orario nel formato HH:MM');
const hours = z.number().finite().min(0).max(10_000);
const id = z.string().trim().min(1).max(64);
const phone = z.string().max(40).transform(normalizePhone).pipe(z.string().regex(PHONE_RE, PHONE_ERROR));
const email = z.string().trim().toLowerCase().max(254).pipe(z.string().regex(EMAIL_RE, EMAIL_ERROR));
const personName = (label: string) => z.string().trim().min(1, `${label} obbligatorio`).max(60);
/** Ruoli di sicurezza: il catalogo è nel database (gestito dall'HR), il servizio controlla i nomi */
const safetyRoleName = z.string().trim().min(2, 'Nome del ruolo obbligatorio').max(60);
const certs = z.array(safetyRoleName).max(40).transform((c) => [...new Set(c)]);
const jobRole = z.string().trim().min(1, 'Mansione obbligatoria').max(120);
const employeeCode = z
  .string()
  .trim()
  .transform((s) => s.toUpperCase())
  .pipe(z.string().regex(/^EMP-\d{3,10}$/, 'Matricola nel formato EMP-12345'));

export const leaveSchema = z.object({
  employeeId: id,
  type: z.enum(LEAVE_TYPES),
  startDate: isoDate,
  endDate: isoDate,
  notes: z.string().max(500).default(''),
  /** Permesso a ore: uscita anticipata o entrata posticipata, in un solo giorno */
  partial: z.object({ mode: z.enum(PARTIAL_MODES), hours: z.number().int().min(1).max(7) }).optional(),
});

export const decisionSchema = z.object({ decision: z.enum(['Approvato', 'Rifiutato']) });
export const leaveDecisionSchema = decisionSchema.extend({ reason: z.string().max(500).optional() });

export const justificationSchema = z.object({
  employeeId: id,
  date: isoDate,
  anomaly: z.enum(ANOMALY_KINDS),
  reason: z.enum(JUSTIFICATION_REASONS),
  actualTime: hhmm,
  notes: z.string().max(500).default(''),
});

export const scanSchema = z.object({
  employeeId: id,
  target: z.enum(['TORNELLO', 'TOTEM']),
  token: z.string().regex(/^[A-F0-9]{8,32}$/, 'Token QR non valido'),
  station: z.string().trim().max(64).optional(),
});

export const employeeSchema = z.object({
  id: id.optional(),
  code: employeeCode,
  name: z.string().trim().min(2, 'Nome obbligatorio').max(120),
  department: z.enum(DEPARTMENT_IDS),
  role: z.string().trim().min(1, 'Mansione obbligatoria').max(120),
  /** Vuota finché il lavoratore non fa il primo check al totem */
  station: z.string().trim().max(64),
  /** Mansione e ruoli di sicurezza li affida solo l'HR: per gli altri restano invariati */
  certs,
  status: z.enum(EMPLOYEE_STATUSES),
  monthlyHours: hours,
  sicknessHours: hours,
  otherAbsenceHours: hours,
  overtimeHours: hours,
  balances: z.object({ vacationHours: hours, rolHours: hours, law104Hours: hours }),
  /** Contatti modificabili dalla scheda del lavoratore (assenti = invariati) */
  phone: phone.optional(),
  email: email.optional(),
});

export const shiftSchema = z.object({
  employeeId: id,
  day: z.enum(WEEK_DAYS),
  code: z.enum(SHIFT_CODES),
});

export const hrFilterSchema = z.object({
  department: z.union([z.literal('ALL'), z.enum(DEPARTMENT_IDS)]).default('ALL'),
});

// ------------------------------------------------------------------ autenticazione e account
const password = z.string().min(8, 'La password deve avere almeno 8 caratteri').max(128);
const username = z
  .string()
  .trim()
  .toLowerCase()
  .pipe(z.string().regex(/^[a-z0-9._-]{3,40}$/, 'Nome utente: 3-40 caratteri tra lettere, numeri, punto, trattino'));

export const loginSchema = z.object({
  /** Nome utente (matricola) oppure email dell'account */
  username: z.string().trim().toLowerCase().max(254),
  password: z.string().max(128),
});

export const changePasswordSchema = z.object({ currentPassword: z.string().max(128), newPassword: password });

/**
 * Nuovo accesso: nome, cognome e contatti sempre; per il dipendente il reparto scelto
 * aggiorna il listone (nuovo lavoratore oppure lavoratore esistente senza accesso).
 */
export const createUserSchema = z
  .object({
    role: z.enum(ROLES),
    firstName: personName('Nome'),
    lastName: personName('Cognome'),
    phone,
    email,
    department: z.enum(DEPARTMENT_IDS).optional(),
    /** Dipendente già nel listone (facoltativo) */
    employeeId: id.optional(),
    /** Dipendente: se manca resta "da assegnare" */
    jobRole: jobRole.optional(),
    station: z.string().trim().max(64).optional(),
    /** Facoltativo per il dipendente: di default è la matricola */
    username: username.optional(),
    password,
  })
  .refine((u) => !needsDepartment(u.role) || !!u.department, { message: 'Seleziona il reparto', path: ['department'] })
  .refine((u) => u.role === 'DIPENDENTE' || !!u.username, { message: 'Nome utente obbligatorio', path: ['username'] });

export const updateUserSchema = z
  .object({
    active: z.boolean().optional(),
    password: password.optional(),
    firstName: personName('Nome').optional(),
    lastName: personName('Cognome').optional(),
    phone: phone.optional(),
    email: email.optional(),
    role: z.enum(ROLES).optional(),
    department: z.enum(DEPARTMENT_IDS).optional(),
    jobRole: jobRole.optional(),
  })
  .refine((u) => Object.values(u).some((v) => v !== undefined), { message: 'Nessuna modifica richiesta' })
  .refine((u) => (u.firstName === undefined) === (u.lastName === undefined), { message: 'Indica nome e cognome', path: ['lastName'] });

export const deleteUserSchema = z.object({ removeFromRoster: z.boolean().default(false) });

/** Nuovo lavoratore dalla schermata di accesso: sceglie solo il reparto */
export const registerSchema = z.object({
  firstName: personName('Nome'),
  lastName: personName('Cognome'),
  phone,
  email,
  department: z.enum(DEPARTMENT_IDS, { errorMap: () => ({ message: 'Seleziona il reparto' }) }),
  password,
  /** Versione ufficiale: codice aziendale dato dall'ufficio HR */
  companyCode: z.string().trim().max(40).optional(),
});

/** Eliminazione del proprio account: conferma con la password attuale */
export const deleteAccountSchema = z.object({ password: z.string().min(1, 'Inserisci la password').max(200) });

// ------------------------------------------------------------------ configurazione iniziale e dispositivi (IT)
export const setupSchema = z.object({ firstName: personName('Nome'), lastName: personName('Cognome'), phone, email, username, password });
const deviceCode = z
  .string()
  .transform(normalizeDeviceCode)
  .refine((c) => DEVICE_CODE_PATTERN.test(c), 'Codice: 2–40 caratteri tra lettere, numeri, punto, trattino');
const deviceName = z.string().trim().max(80);
export const deviceSchema = z
  .object({
    kind: z.enum(DEVICE_KINDS),
    code: deviceCode,
    name: deviceName.optional(),
    department: z.enum(DEPARTMENT_IDS).optional(),
    totem: deviceCode.optional(),
    direction: z.enum(TURNSTILE_DIRECTIONS).optional(),
  })
  .refine((d) => d.kind !== 'MACCHINA' || (!!d.department && !!d.totem), { message: 'La macchina vuole il reparto e il codice del suo totem', path: ['totem'] })
  .refine((d) => d.kind !== 'TORNELLO' || !!d.direction, { message: 'Indica se il tornello è di ingresso, di uscita o entrambi', path: ['direction'] });
export const deviceUpdateSchema = z
  .object({
    code: deviceCode.optional(),
    name: deviceName.optional(),
    department: z.enum(DEPARTMENT_IDS).optional(),
    totem: deviceCode.optional(),
    direction: z.enum(TURNSTILE_DIRECTIONS).optional(),
    active: z.boolean().optional(),
  })
  .refine((u) => Object.values(u).some((v) => v !== undefined), { message: 'Nessuna modifica richiesta' });

// ------------------------------------------------------------------ mansioni e ruoli (solo HR)
export const safetyRoleSchema = z.object({ name: safetyRoleName });
export const jobRoleSchema = z.object({ name: jobRole, manager: jobRole.optional() });
export const jobRoleManagerSchema = z.object({ manager: jobRole.nullable() });
export const departmentRolesSchema = z.object({
  roles: z.array(jobRole).max(40).transform((r) => [...new Set(r)]),
});

// ------------------------------------------------------------------ accesso biometrico
const b64url = (max: number) => z.string().regex(/^[A-Za-z0-9_-]+={0,2}$/, 'Codifica non valida').max(max);
export const biometricRegisterSchema = z.object({
  id: b64url(1024),
  publicKey: b64url(1024),
  clientDataJSON: b64url(4096),
  authenticatorData: b64url(4096),
  label: z.string().trim().max(80).default(''),
});
export const biometricLoginSchema = z.object({
  id: b64url(1024),
  clientDataJSON: b64url(4096),
  authenticatorData: b64url(4096),
  signature: b64url(512),
});

// ------------------------------------------------------------------ questionario iniziale
export const onboardingSchema = z.object({
  firstName: personName('Nome'),
  lastName: personName('Cognome'),
  phone,
  email,
  /** Il lavoratore sceglie solo il reparto; mansione, postazione e ruoli eventualmente inviati sono ignorati */
  profile: z.object({ department: z.enum(DEPARTMENT_IDS) }).optional(),
  /** Caporeparto e capoturno: reparto a cui sono assegnati */
  department: z.enum(DEPARTMENT_IDS).optional(),
});

/** Primo messaggio di errore leggibile di una validazione fallita */
export const firstIssue = (err: z.ZodError): string => {
  const i = err.issues[0];
  return i ? `${i.path.join('.') || 'richiesta'}: ${i.message}` : 'Richiesta non valida';
};

/** Corpo vuoto (azioni senza parametri) */
export const emptySchema = z.object({}).strict();
