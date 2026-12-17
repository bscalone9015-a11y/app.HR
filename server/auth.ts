// ---------------------------------------------------------------------------
// Autenticazione e autorizzazione
// - password: scrypt con salt casuale (node:crypto), confronto a tempo costante
// - sessioni: token casuale in cookie HttpOnly; nel DB solo l'hash SHA-256
// - perimetro dati: ogni ruolo riceve solo lo snapshot che può vedere
// ---------------------------------------------------------------------------
import { createHash, randomBytes, randomUUID, scryptSync, timingSafeEqual } from 'node:crypto';
import type { Request, Response } from 'express';
import type { Snapshot } from '../src/domain/api';
import { canAccessDepartment, isDeptLead, isViewer, type SessionUser } from '../src/domain/permissions';
import { departmentAbsenteeism, departmentCalendar } from '../src/domain/rules';
import { managedEmployees } from '../src/domain/hierarchy';
import { addDays, addMonths } from '../src/lib/dates';
import type { AppNotification, DepartmentId, Employee } from '../src/domain/types';
import { repo, type AppData, type Db, type UserRecord } from './db';
import { linkAllLeads } from './leads';

export const SESSION_COOKIE = 'wsp_session';
export const SESSION_TTL_MS = 12 * 60 * 60 * 1000;
export const DEMO_PASSWORD = 'demo1234';

// ------------------------------------------------------------------ password
const SCRYPT = { N: 16384, r: 8, p: 1, keylen: 32 };

export function hashPassword(password: string): string {
  const salt = randomBytes(16);
  const hash = scryptSync(password, salt, SCRYPT.keylen, { N: SCRYPT.N, r: SCRYPT.r, p: SCRYPT.p });
  return `scrypt$${SCRYPT.N}$${SCRYPT.r}$${SCRYPT.p}$${salt.toString('base64')}$${hash.toString('base64')}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  const [alg, n, r, p, saltB64, hashB64] = stored.split('$');
  if (alg !== 'scrypt' || !saltB64 || !hashB64) return false;
  const expected = Buffer.from(hashB64, 'base64');
  const actual = scryptSync(password, Buffer.from(saltB64, 'base64'), expected.length, { N: Number(n), r: Number(r), p: Number(p) });
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

/** Hash fittizio: il login di utenti inesistenti costa quanto quello di utenti reali */
let dummyHash: string | undefined;
export const burnPasswordCheck = (password: string) => verifyPassword(password, (dummyHash ??= hashPassword('workshift-dummy')));

// ------------------------------------------------------------------ sessioni
const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');

export const toSessionUser = (u: UserRecord): SessionUser => ({
  id: u.id,
  username: u.username,
  displayName: u.displayName,
  role: u.role,
  employeeId: u.employeeId,
  department: u.department,
  phone: u.phone,
  email: u.email,
  onboarded: !!u.onboardedAt,
});

export async function createSession(db: Db, userId: string, now: Date): Promise<{ token: string; expires: Date }> {
  const token = randomBytes(32).toString('base64url');
  const expires = new Date(now.getTime() + SESSION_TTL_MS);
  await repo.purgeExpiredSessions(db, now.toISOString());
  await repo.insertSession(db, sha256(token), userId, now.toISOString(), expires.toISOString());
  return { token, expires };
}

export const readSessionToken = (req: Request): string | undefined => {
  const header = req.headers.cookie;
  if (!header) return undefined;
  for (const part of header.split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === SESSION_COOKIE) return decodeURIComponent(v.join('='));
  }
  return undefined;
};

export const sessionUser = async (db: Db, token: string | undefined, now: Date): Promise<UserRecord | undefined> =>
  token ? await repo.sessionUser(db, sha256(token), now.toISOString()) : undefined;

export const destroySession = async (db: Db, token: string) => await repo.deleteSession(db, sha256(token));

const isHttps = (req: Request) => req.secure || req.headers['x-forwarded-proto'] === 'https';

export function setSessionCookie(req: Request, res: Response, token: string, expires: Date) {
  res.cookie(SESSION_COOKIE, token, { httpOnly: true, sameSite: 'lax', secure: isHttps(req), path: '/', expires });
}

export function clearSessionCookie(req: Request, res: Response) {
  res.clearCookie(SESSION_COOKIE, { httpOnly: true, sameSite: 'lax', secure: isHttps(req), path: '/' });
}

// ------------------------------------------------------------------ protezione brute force
/** Max 5 tentativi falliti per utente+IP ogni 15 minuti */
export class LoginLimiter {
  private attempts = new Map<string, { count: number; first: number }>();
  constructor(
    private max = 5,
    private windowMs = 15 * 60 * 1000,
  ) {}
  /** Secondi di attesa residui (0 = può riprovare) */
  retryAfter(key: string, now: number): number {
    const a = this.attempts.get(key);
    if (!a) return 0;
    if (now - a.first > this.windowMs) {
      this.attempts.delete(key);
      return 0;
    }
    return a.count >= this.max ? Math.ceil((a.first + this.windowMs - now) / 1000) : 0;
  }
  fail(key: string, now: number) {
    const a = this.attempts.get(key);
    if (!a || now - a.first > this.windowMs) this.attempts.set(key, { count: 1, first: now });
    else a.count++;
  }
  reset(key: string) {
    this.attempts.delete(key);
  }
}

// ------------------------------------------------------------------ account demo
/** Capoturno demo, uno per reparto */
const SHIFT_LEADS: Record<DepartmentId, string> = {
  'PRESSE HF+TAGLIO': 'Paolo Ferri',
  'LASER CUTTING+ SHOT BLASTING': 'Sara Fontana',
  "QUALITA'": 'Matteo Rinaldi',
  MANUTENZIONE: 'Luca Barbieri',
  'WELDING LINE': 'Andrea Galli',
  OFFICE: 'Chiara Moretti',
};

const DEPT_SLUG: Record<DepartmentId, string> = {
  'PRESSE HF+TAGLIO': 'presse',
  'LASER CUTTING+ SHOT BLASTING': 'laser',
  "QUALITA'": 'qualita',
  MANUTENZIONE: 'manutenzione',
  'WELDING LINE': 'welding',
  OFFICE: 'office',
};

export interface DemoAccount {
  username: string;
  role: UserRecord['role'];
  displayName: string;
  detail: string;
}

/**
 * Crea un account per ogni lavoratore, un caporeparto e un capoturno per reparto e un account HR (password condivisa demo).
 * Sono già completi (contatti inclusi): al primo accesso nessun questionario.
 */
export async function seedDemoUsers(db: Db, now: Date): Promise<DemoAccount[]> {
  const hash = hashPassword(DEMO_PASSWORD); // un solo hash: è un ambiente demo
  const createdAt = now.toISOString();
  const accounts: DemoAccount[] = [];
  let n = 0;
  /** Contatti demo plausibili: gli account demo sono già completi, come se creati dall'HR */
  const contacts = (name: string) => {
    n++;
    const slug = name.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z]+/g, '.').replace(/^\.|\.$/g, '');
    return { phone: `+39347${String(1000000 + n * 7919).slice(-7)}`, email: `${slug || 'utente'}@workshift.example` };
  };
  const add = async (u: Omit<UserRecord, 'passwordHash' | 'active' | 'createdAt'>, detail: string) => {
    const c = contacts(u.displayName);
    if (u.employeeId) {
      const e = await repo.employee(db, u.employeeId);
      if (e) await repo.upsertEmployee(db, { ...e, phone: e.phone ?? c.phone, email: e.email ?? c.email, onboardedAt: e.onboardedAt ?? createdAt });
    }
    await repo.insertUser(db, { phone: c.phone, email: c.email, onboardedAt: createdAt, ...u, passwordHash: hash, active: true, createdAt });
    accounts.push({ username: u.username, role: u.role, displayName: u.displayName, detail });
  };
  await add({ id: 'u-hr-admin', username: 'hr.admin', displayName: 'Ufficio HR', role: 'HR' }, 'Accesso completo');
  for (const m of MANAGER_ACCOUNTS) await add({ ...m, role: 'MANAGER' }, 'Sola lettura · impiegati d’ufficio');
  await add({ ...IT_ACCOUNT, role: 'IT' }, 'Macchine, totem, tornelli · account HR');
  for (const d of await repo.departments(db)) {
    await add({ id: `u-capo-${DEPT_SLUG[d.id]}`, username: `capo.${DEPT_SLUG[d.id]}`, displayName: d.lead, role: 'CAPOREPARTO', department: d.id }, d.id);
    await add({ id: `u-capoturno-${DEPT_SLUG[d.id]}`, username: `capoturno.${DEPT_SLUG[d.id]}`, displayName: SHIFT_LEADS[d.id], role: 'CAPOTURNO', department: d.id }, d.id);
  }
  for (const e of (await repo.employees(db)).filter((x) => !x.indirect))
    await add({ id: `u-${e.id}`, username: e.code.toLowerCase(), displayName: e.name, role: 'DIPENDENTE', employeeId: e.id }, `${e.name} · ${e.department}`);
  // i capi sono anche lavoratori (indiretti): scheda nel listone e codice dipendente
  await linkAllLeads(db, createdAt);
  return accounts;
}

/** Account dei manager: vedono tutto in sola lettura e decidono solo per gli impiegati d'ufficio */
export const MANAGER_ACCOUNTS = [
  { id: 'u-manager-plant', username: 'plant.manager', displayName: 'Plant Manager', phone: '+393490000101', email: 'plant.manager@workshift.example' },
  { id: 'u-manager-quality', username: 'quality.manager', displayName: 'Quality Manager', phone: '+393490000102', email: 'quality.manager@workshift.example' },
  { id: 'u-manager-production', username: 'production.manager', displayName: 'Production Manager', phone: '+393490000103', email: 'production.manager@workshift.example' },
  { id: 'u-manager-logistics', username: 'logistics.manager', displayName: 'Logistics Manager', phone: '+393490000104', email: 'logistics.manager@workshift.example' },
  { id: 'u-manager-project', username: 'project.manager', displayName: 'Project Manager', phone: '+393490000105', email: 'project.manager@workshift.example' },
] as const;

/** Account IT della demo: codifica macchine e tornelli e crea gli account HR */
export const IT_ACCOUNT = { id: 'u-it-admin', username: 'it.admin', displayName: 'Ufficio IT', phone: '+393490000201', email: 'it.admin@workshift.example' } as const;

/**
 * Solo demo: aggiunge gli account dei manager e dell'IT mancanti a un database già avviato,
 * con la password demo condivisa. Restituisce quanti ne ha creati.
 */
export async function ensureManagerAccounts(db: Db, now: Date): Promise<number> {
  let n = 0;
  let hash: string | undefined;
  const wanted = [...MANAGER_ACCOUNTS.map((m) => ({ ...m, role: 'MANAGER' as const })), { ...IT_ACCOUNT, role: 'IT' as const }];
  for (const m of wanted) {
    if (await repo.userByUsername(db, m.username)) continue;
    hash ??= hashPassword(DEMO_PASSWORD);
    await repo.insertUser(db, { ...m, passwordHash: hash, active: true, createdAt: now.toISOString(), onboardedAt: now.toISOString() });
    n++;
  }
  return n;
}

/**
 * Solo demo: se non c'è nessun dispositivo, codifica le postazioni dei reparti come macchine (ognuna
 * con il suo totem) e due tornelli, così le pagine dell'IT mostrano un impianto di esempio.
 */
export async function ensureDemoDevices(db: Db, now: Date): Promise<number> {
  if ((await repo.devices(db)).length) return 0;
  const at = now.toISOString();
  let n = 0;
  for (const d of await repo.departments(db))
    for (const code of d.stations) {
      await repo.insertDevice(db, { id: `dev-${code.toLowerCase()}`, kind: 'MACCHINA', code, name: '', department: d.id, totem: `TOTEM-${code}`, active: true, createdAt: at });
      n++;
    }
  await repo.insertDevice(db, { id: 'dev-tornello-ingresso', kind: 'TORNELLO', code: 'TORNELLO-INGRESSO', name: 'Ingresso principale', direction: 'INGRESSO', active: true, createdAt: at });
  await repo.insertDevice(db, { id: 'dev-tornello-uscita', kind: 'TORNELLO', code: 'TORNELLO-USCITA', name: 'Uscita principale', direction: 'USCITA', active: true, createdAt: at });
  return n + 2;
}

/**
 * Solo demo: gli account demo creati prima di questa versione (senza questionario compilato)
 * diventano completi, così il questionario non viene riproposto e i dati salvati restano.
 */
export async function completeDemoAccounts(db: Db, now: Date): Promise<number> {
  const at = now.toISOString();
  let n = 0;
  for (const u of await repo.users(db)) {
    if (u.onboardedAt) continue;
    const e = u.employeeId ? await repo.employee(db, u.employeeId) : undefined;
    const slug = u.displayName.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z]+/g, '.').replace(/^\.|\.$/g, '');
    const phone = u.phone ?? e?.phone ?? `+39348${String(1000000 + ++n * 7919).slice(-7)}`;
    const email = u.email ?? e?.email ?? `${slug || 'utente'}@workshift.example`;
    if (e) await repo.upsertEmployee(db, { ...e, phone: e.phone ?? phone, email: e.email ?? email, onboardedAt: e.onboardedAt ?? at });
    await repo.setUserContacts(db, u.id, phone, email, at);
    n++;
  }
  return n;
}

export const demoAccountList = async (db: Db): Promise<DemoAccount[]> =>
  (await repo.users(db))
    .filter((u) => u.active)
    .map((u) => ({
      username: u.username,
      role: u.role,
      displayName: u.displayName,
      detail: u.role === 'HR' ? 'Accesso completo' : u.role === 'IT' ? 'Macchine, totem, tornelli · account HR' : isViewer(u.role) ? 'Sola lettura · impiegati d’ufficio' : isDeptLead(u.role) ? (u.department ?? '') : u.displayName,
    }));

/** Crea l'amministratore HR iniziale (installazioni reali, database vuoto) */
export async function createInitialAdmin(db: Db, username: string, password: string, now: Date) {
  await repo.insertUser(db, {
    id: `u-${randomUUID()}`,
    username,
    displayName: 'Amministratore HR',
    passwordHash: hashPassword(password),
    role: 'HR',
    active: true,
    createdAt: now.toISOString(),
  });
}

// ------------------------------------------------------------------ perimetro dati
/**
 * Riduce lo snapshot a ciò che l'utente può vedere:
 * HR tutto · Caporeparto solo il proprio reparto · Dipendente solo i propri dati.
 * In più ognuno vede i lavoratori che gestisce secondo la gerarchia delle mansioni (es. il Responsabile
 * Manutenzione vede i manutentori, con le loro richieste, per approvarle).
 * Le statistiche di assenteismo sono calcolate sui dati completi (senza esporre i singoli).
 */
export function scopeSnapshot(data: AppData, version: number, user: SessionUser, today: string, notifications: AppNotification[] = []): Snapshot {
  const absenteeism = Object.fromEntries(
    data.departments.map((d) => [d.id, departmentAbsenteeism(d, data.employees, data.requests, today)]),
  ) as Snapshot['stats']['absenteeism'];
  // calendario: assenti per giorno lavorativo, dal mese corrente ai due successivi (solo conteggi)
  const from = `${today.slice(0, 8)}01`;
  const to = addDays(`${addMonths(from, 3).slice(0, 8)}01`, -1);
  const calendar = Object.fromEntries(
    data.departments.map((d) => [d.id, departmentCalendar(d.id, data.employees, data.requests, from, to, today)]),
  ) as Snapshot['stats']['calendar'];

  // HR e manager vedono tutto (i manager in sola lettura: lo impongono i servizi);
  // registrazioni da approvare e codice aziendale solo all'HR
  const { registrationRequests, companyCode, ...shared } = data;
  if (user.role === 'HR') return { version, ...shared, registrationRequests, companyCode, notifications, stats: { absenteeism, calendar } };
  if (isViewer(user.role)) return { version, ...shared, notifications, stats: { absenteeism, calendar } };
  // IT: reparti, cataloghi e dispositivi per configurare l'impianto; nessun dato del personale
  if (user.role === 'IT')
    return {
      version,
      departments: data.departments,
      employees: [],
      requests: [],
      justifications: [],
      attendance: {},
      shifts: {},
      overtimeDecisions: {},
      scans: [],
      safetyRoles: data.safetyRoles,
      jobRoles: data.jobRoles,
      devices: data.devices,
      companyCode,
      notifications,
      stats: { absenteeism, calendar },
    };

  const team = new Set(managedEmployees(data.jobRoles, data.employees, user.employeeId).map((e) => e.id));
  const visible = (e: Employee) =>
    team.has(e.id) || (user.role === 'DIPENDENTE' ? e.id === user.employeeId : canAccessDepartment(user, e.department));
  const employees = data.employees.filter(visible);
  const ids = new Set(employees.map((e) => e.id));
  const deptIds = new Set(employees.map((e) => e.department));
  if (user.department) deptIds.add(user.department);
  const pick = <T>(rec: Record<string, T>, keyOf: (k: string) => string) =>
    Object.fromEntries(Object.entries(rec).filter(([k]) => ids.has(keyOf(k))));
  const byEmployeeKey = (k: string) => k.split('|')[0] ?? '';

  return {
    version,
    departments: data.departments.filter((d) => deptIds.has(d.id)),
    employees,
    requests: data.requests.filter((r) => ids.has(r.employeeId)),
    justifications: data.justifications.filter((j) => ids.has(j.employeeId)),
    attendance: pick(data.attendance, byEmployeeKey),
    shifts: pick(data.shifts, (k) => k),
    overtimeDecisions: pick(data.overtimeDecisions, byEmployeeKey),
    scans: data.scans.filter((s) => ids.has(s.employeeId)),
    safetyRoles: data.safetyRoles,
    jobRoles: data.jobRoles,
    devices: data.devices,
    notifications,
    stats: {
      absenteeism: Object.fromEntries(Object.entries(absenteeism).filter(([d]) => deptIds.has(d as DepartmentId))) as Snapshot['stats']['absenteeism'],
      calendar: Object.fromEntries(Object.entries(calendar).filter(([d]) => deptIds.has(d as DepartmentId))) as Snapshot['stats']['calendar'],
    },
  };
}
