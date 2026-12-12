// ---------------------------------------------------------------------------
// Persistenza: un'unica interfaccia asincrona (Db) con due motori.
// - SQLite (modulo nativo node:sqlite; nella demo sql.js): test, demo e installazioni su file.
//   Schema versionato con PRAGMA user_version (MIGRATIONS).
// - PostgreSQL (Supabase): server di produzione, vedi server/pg.ts. Schema in PG_MIGRATIONS.
// Tutte le query sono parametrizzate e scritte in SQL valido per entrambi i motori.
// ---------------------------------------------------------------------------
import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname } from 'node:path';
import type { DatabaseSync as DatabaseSyncType } from 'node:sqlite';
import type {
  AttendanceRecord,
  Department,
  DepartmentId,
  Employee,
  Justification,
  AppNotification,
  LeaveRequest,
  NotificationKind,
  OvertimeDecision,
  PartialMode,
  ScanEvent,
  ShiftCode,
  WeekDay,
  WeekPlan,
} from '../src/domain/types';
import type { SeedData } from '../src/domain/seed';
import type { Role } from '../src/domain/permissions';

// Caricato con require: Vite/Vitest riscrivono `node:sqlite` in `sqlite` e non lo risolvono
const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite') as typeof import('node:sqlite');

type Row = Record<string, unknown>;

/** Connessione al database, uguale per SQLite e PostgreSQL. I parametri si scrivono con `?`. */
export interface Db {
  readonly dialect: 'sqlite' | 'postgres';
  all<T = Row>(sql: string, ...params: unknown[]): Promise<T[]>;
  get<T = Row>(sql: string, ...params: unknown[]): Promise<T | undefined>;
  /** Esegue un comando e restituisce le righe modificate */
  run(sql: string, ...params: unknown[]): Promise<number>;
  /** Uno o più comandi senza parametri */
  exec(sql: string): Promise<void>;
  /**
   * Esegue fn in una transazione: commit se ok, rollback su eccezione. Le transazioni sono una alla volta
   * (come in SQLite) e una transazione dentro un'altra ne fa parte.
   */
  transaction<T>(fn: () => Promise<T>): Promise<T>;
  close(): Promise<void>;
}

export interface AppData extends SeedData {
  overtimeDecisions: Record<string, OvertimeDecision>;
  scans: ScanEvent[];
}
export const MIGRATIONS: string[] = [
  // v1 — schema iniziale
  `
  CREATE TABLE departments (
    id              TEXT PRIMARY KEY,
    lead            TEXT NOT NULL,
    total_employees INTEGER NOT NULL CHECK (total_employees >= 0),
    roles           TEXT NOT NULL DEFAULT '[]',
    stations        TEXT NOT NULL DEFAULT '[]',
    sort_order      INTEGER NOT NULL
  );
  CREATE TABLE employees (
    id                  TEXT PRIMARY KEY,
    code                TEXT NOT NULL UNIQUE,
    name                TEXT NOT NULL,
    department          TEXT NOT NULL REFERENCES departments(id),
    role                TEXT NOT NULL,
    station             TEXT NOT NULL,
    certs               TEXT NOT NULL DEFAULT '[]',
    status              TEXT NOT NULL CHECK (status IN ('In Servizio','In Turno','Assente / Permesso','Malattia')),
    monthly_hours       REAL NOT NULL DEFAULT 168 CHECK (monthly_hours >= 0),
    sickness_hours      REAL NOT NULL DEFAULT 0 CHECK (sickness_hours >= 0),
    other_absence_hours REAL NOT NULL DEFAULT 0 CHECK (other_absence_hours >= 0),
    overtime_hours      REAL NOT NULL DEFAULT 0 CHECK (overtime_hours >= 0),
    vacation_hours      REAL NOT NULL DEFAULT 0,
    rol_hours           REAL NOT NULL DEFAULT 0,
    law104_hours        REAL NOT NULL DEFAULT 0,
    sort_order          INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX idx_employees_department ON employees(department);
  CREATE TABLE leave_requests (
    id          TEXT PRIMARY KEY,
    employee_id TEXT NOT NULL REFERENCES employees(id),
    department  TEXT NOT NULL REFERENCES departments(id),
    type        TEXT NOT NULL,
    start_date  TEXT NOT NULL,
    end_date    TEXT NOT NULL CHECK (end_date >= start_date),
    notes       TEXT NOT NULL DEFAULT '',
    status      TEXT NOT NULL CHECK (status IN ('In attesa','Approvato','Rifiutato','Rifiutato (Auto 10%)')),
    created_at  TEXT NOT NULL,
    decided_at  TEXT,
    reason      TEXT,
    hours       REAL NOT NULL DEFAULT 0
  );
  CREATE INDEX idx_requests_department ON leave_requests(department, status);
  CREATE INDEX idx_requests_employee ON leave_requests(employee_id);
  CREATE TABLE justifications (
    id          TEXT PRIMARY KEY,
    employee_id TEXT NOT NULL REFERENCES employees(id),
    department  TEXT NOT NULL REFERENCES departments(id),
    date        TEXT NOT NULL,
    anomaly     TEXT NOT NULL,
    reason      TEXT NOT NULL,
    actual_time TEXT NOT NULL,
    notes       TEXT NOT NULL DEFAULT '',
    status      TEXT NOT NULL CHECK (status IN ('In attesa','Approvato','Rifiutato')),
    created_at  TEXT NOT NULL,
    decided_at  TEXT
  );
  CREATE TABLE attendance (
    employee_id   TEXT NOT NULL REFERENCES employees(id),
    date          TEXT NOT NULL,
    turnstile_in  TEXT,
    turnstile_out TEXT,
    totem_in      TEXT,
    totem_station TEXT,
    justified     INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (employee_id, date)
  );
  CREATE TABLE shifts (
    employee_id TEXT NOT NULL REFERENCES employees(id),
    day         TEXT NOT NULL CHECK (day IN ('Lun','Mar','Mer','Gio','Ven','Sab','Dom')),
    code        TEXT NOT NULL CHECK (code IN ('M','P','N','G','R','F')),
    PRIMARY KEY (employee_id, day)
  );
  CREATE TABLE overtime_decisions (
    key        TEXT PRIMARY KEY,
    status     TEXT NOT NULL CHECK (status IN ('In attesa','Approvato','Rifiutato')),
    hours      REAL NOT NULL DEFAULT 0,
    decided_at TEXT NOT NULL
  );
  CREATE TABLE scans (
    id          TEXT PRIMARY KEY,
    employee_id TEXT NOT NULL REFERENCES employees(id),
    target      TEXT NOT NULL CHECK (target IN ('TORNELLO','TOTEM')),
    station     TEXT NOT NULL,
    at          TEXT NOT NULL,
    token       TEXT NOT NULL
  );
  CREATE INDEX idx_scans_at ON scans(at DESC);
  CREATE TABLE audit_log (
    id     INTEGER PRIMARY KEY AUTOINCREMENT,
    at     TEXT NOT NULL,
    action TEXT NOT NULL,
    detail TEXT NOT NULL DEFAULT '{}'
  );
  `,
  // v2 — utenti, ruoli e sessioni
  `
  CREATE TABLE users (
    id            TEXT PRIMARY KEY,
    username      TEXT NOT NULL UNIQUE COLLATE NOCASE,
    display_name  TEXT NOT NULL,
    password_hash TEXT NOT NULL,
    role          TEXT NOT NULL CHECK (role IN ('DIPENDENTE','CAPOREPARTO','HR')),
    employee_id   TEXT REFERENCES employees(id) ON DELETE SET NULL,
    department    TEXT REFERENCES departments(id),
    active        INTEGER NOT NULL DEFAULT 1,
    created_at    TEXT NOT NULL,
    CHECK (role <> 'DIPENDENTE' OR employee_id IS NOT NULL),
    CHECK (role <> 'CAPOREPARTO' OR department IS NOT NULL)
  );
  CREATE UNIQUE INDEX idx_users_employee ON users(employee_id) WHERE employee_id IS NOT NULL;
  CREATE TABLE sessions (
    token_hash TEXT PRIMARY KEY,
    user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at TEXT NOT NULL,
    expires_at TEXT NOT NULL
  );
  CREATE INDEX idx_sessions_user ON sessions(user_id);
  ALTER TABLE audit_log ADD COLUMN user_id TEXT;
  `,
  // v3 — rifiuto automatico per preavviso; la soglia usa gli operatori censiti (niente forza lavoro dichiarata)
  `
  CREATE TABLE leave_requests_v3 (
    id          TEXT PRIMARY KEY,
    employee_id TEXT NOT NULL REFERENCES employees(id),
    department  TEXT NOT NULL REFERENCES departments(id),
    type        TEXT NOT NULL,
    start_date  TEXT NOT NULL,
    end_date    TEXT NOT NULL CHECK (end_date >= start_date),
    notes       TEXT NOT NULL DEFAULT '',
    status      TEXT NOT NULL CHECK (status IN ('In attesa','Approvato','Rifiutato','Rifiutato (Auto 10%)','Rifiutato (Auto preavviso)')),
    created_at  TEXT NOT NULL,
    decided_at  TEXT,
    reason      TEXT,
    hours       REAL NOT NULL DEFAULT 0
  );
  INSERT INTO leave_requests_v3 (id, employee_id, department, type, start_date, end_date, notes, status, created_at, decided_at, reason, hours)
    SELECT id, employee_id, department, type, start_date, end_date, notes, status, created_at, decided_at, reason, hours FROM leave_requests;
  DROP TABLE leave_requests;
  ALTER TABLE leave_requests_v3 RENAME TO leave_requests;
  CREATE INDEX idx_requests_department ON leave_requests(department, status);
  CREATE INDEX idx_requests_employee ON leave_requests(employee_id);
  CREATE INDEX idx_requests_dates ON leave_requests(start_date, end_date);
  ALTER TABLE departments DROP COLUMN total_employees;
  `,
  // v4 — notifiche al lavoratore (rifiuti e promemoria turno)
  `
  CREATE TABLE notifications (
    id          TEXT PRIMARY KEY,
    employee_id TEXT NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
    kind        TEXT NOT NULL CHECK (kind IN ('rifiuto','turno')),
    title       TEXT NOT NULL,
    message     TEXT NOT NULL DEFAULT '',
    created_at  TEXT NOT NULL,
    read_at     TEXT,
    -- evita doppioni (es. un solo promemoria per turno)
    dedupe_key  TEXT UNIQUE
  );
  CREATE INDEX idx_notifications_employee ON notifications(employee_id, created_at DESC);
  `,
  // v5 — contatti obbligatori sugli account e questionario iniziale al primo accesso
  `
  ALTER TABLE users ADD COLUMN phone TEXT;
  ALTER TABLE users ADD COLUMN email TEXT;
  ALTER TABLE users ADD COLUMN onboarded_at TEXT;
  ALTER TABLE employees ADD COLUMN phone TEXT;
  ALTER TABLE employees ADD COLUMN email TEXT;
  ALTER TABLE employees ADD COLUMN onboarded_at TEXT;
  `,
  // v6 — mansione rinominata; la postazione la assegna il QR del totem macchina
  `
  UPDATE employees SET role = 'Operatore Pressa Taglio' WHERE role = 'Addetto Taglio';
  UPDATE departments SET roles = REPLACE(roles, '"Addetto Taglio"', '"Operatore Pressa Taglio"');
  `,
  // v7 — ruolo Capoturno (stesso perimetro di reparto del caporeparto, senza decisioni sui permessi)
  `
  CREATE TABLE sessions_v7 AS SELECT * FROM sessions;
  CREATE TABLE users_v7 (
    id            TEXT PRIMARY KEY,
    username      TEXT NOT NULL UNIQUE COLLATE NOCASE,
    display_name  TEXT NOT NULL,
    password_hash TEXT NOT NULL,
    role          TEXT NOT NULL CHECK (role IN ('DIPENDENTE','CAPOREPARTO','CAPOTURNO','HR')),
    employee_id   TEXT REFERENCES employees(id) ON DELETE SET NULL,
    department    TEXT REFERENCES departments(id),
    active        INTEGER NOT NULL DEFAULT 1,
    created_at    TEXT NOT NULL,
    phone         TEXT,
    email         TEXT,
    onboarded_at  TEXT,
    CHECK (role <> 'DIPENDENTE' OR employee_id IS NOT NULL),
    CHECK (role NOT IN ('CAPOREPARTO','CAPOTURNO') OR department IS NOT NULL)
  );
  INSERT INTO users_v7 (id, username, display_name, password_hash, role, employee_id, department, active, created_at, phone, email, onboarded_at)
    SELECT id, username, display_name, password_hash, role, employee_id, department, active, created_at, phone, email, onboarded_at FROM users;
  DROP TABLE users;
  ALTER TABLE users_v7 RENAME TO users;
  CREATE UNIQUE INDEX idx_users_employee ON users(employee_id) WHERE employee_id IS NOT NULL;
  INSERT OR IGNORE INTO sessions SELECT * FROM sessions_v7;
  DROP TABLE sessions_v7;
  `,
  // v8 — accesso biometrico (Face ID / impronta digitale) con passkey WebAuthn del dispositivo
  `
  CREATE TABLE biometric_credentials (
    id           TEXT PRIMARY KEY,
    user_id      TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    public_key   TEXT NOT NULL,
    sign_count   INTEGER NOT NULL DEFAULT 0,
    label        TEXT NOT NULL DEFAULT '',
    created_at   TEXT NOT NULL,
    last_used_at TEXT
  );
  CREATE INDEX idx_biometric_user ON biometric_credentials(user_id);
  `,
  // v9 — capi (caporeparto, capoturno) anche lavoratori: indiretti produttivi, solo tornello
  `
  ALTER TABLE employees ADD COLUMN indirect INTEGER NOT NULL DEFAULT 0;
  `,
  // v10 — il capoturno guida una squadra: turno Mattino lun–ven al posto del Giornaliero
  `
  UPDATE shifts SET code = 'M'
   WHERE code = 'G' AND employee_id IN (SELECT employee_id FROM users WHERE role = 'CAPOTURNO' AND employee_id IS NOT NULL);
  `,
  // v11 — simulatore turni della demo: timbrature generate (le altre non vengono mai toccate)
  `
  CREATE TABLE simulated_attendance (key TEXT PRIMARY KEY);
  `,
  // v12 — permessi a ore: uscita anticipata / entrata posticipata in un solo giorno
  `
  ALTER TABLE leave_requests ADD COLUMN partial_mode TEXT;
  ALTER TABLE leave_requests ADD COLUMN partial_hours REAL;
  ALTER TABLE leave_requests ADD COLUMN partial_time TEXT;
  `,
];

/**
 * Schema PostgreSQL (Supabase), applicato da server/pg.ts e registrato nella tabella schema_migrations.
 * v1 equivale allo schema SQLite dopo le MIGRATIONS v1–v12. Le tabelle stanno nello schema public con
 * Row Level Security attiva e nessuna policy: l'API pubblica di Supabase non le legge né le scrive,
 * solo il server (proprietario delle tabelle) vi accede.
 * Ogni modifica futura è una nuova voce: le voci già applicate non si cambiano.
 */
export const PG_MIGRATIONS: string[] = [
  // v1 — schema completo (equivalente a SQLite v12)
  `
  CREATE TABLE departments (
    id         TEXT PRIMARY KEY,
    lead       TEXT NOT NULL,
    roles      TEXT NOT NULL DEFAULT '[]',
    stations   TEXT NOT NULL DEFAULT '[]',
    sort_order INTEGER NOT NULL
  );
  CREATE TABLE employees (
    id                  TEXT PRIMARY KEY,
    code                TEXT NOT NULL UNIQUE,
    name                TEXT NOT NULL,
    department          TEXT NOT NULL REFERENCES departments(id),
    role                TEXT NOT NULL,
    station             TEXT NOT NULL,
    certs               TEXT NOT NULL DEFAULT '[]',
    status              TEXT NOT NULL CHECK (status IN ('In Servizio','In Turno','Assente / Permesso','Malattia')),
    monthly_hours       DOUBLE PRECISION NOT NULL DEFAULT 168 CHECK (monthly_hours >= 0),
    sickness_hours      DOUBLE PRECISION NOT NULL DEFAULT 0 CHECK (sickness_hours >= 0),
    other_absence_hours DOUBLE PRECISION NOT NULL DEFAULT 0 CHECK (other_absence_hours >= 0),
    overtime_hours      DOUBLE PRECISION NOT NULL DEFAULT 0 CHECK (overtime_hours >= 0),
    vacation_hours      DOUBLE PRECISION NOT NULL DEFAULT 0,
    rol_hours           DOUBLE PRECISION NOT NULL DEFAULT 0,
    law104_hours        DOUBLE PRECISION NOT NULL DEFAULT 0,
    sort_order          INTEGER NOT NULL DEFAULT 0,
    phone               TEXT,
    email               TEXT,
    onboarded_at        TEXT,
    indirect            INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX idx_employees_department ON employees(department);
  CREATE TABLE leave_requests (
    seq           BIGINT GENERATED ALWAYS AS IDENTITY,
    id            TEXT PRIMARY KEY,
    employee_id   TEXT NOT NULL REFERENCES employees(id),
    department    TEXT NOT NULL REFERENCES departments(id),
    type          TEXT NOT NULL,
    start_date    TEXT NOT NULL,
    end_date      TEXT NOT NULL CHECK (end_date >= start_date),
    notes         TEXT NOT NULL DEFAULT '',
    status        TEXT NOT NULL CHECK (status IN ('In attesa','Approvato','Rifiutato','Rifiutato (Auto 10%)','Rifiutato (Auto preavviso)')),
    created_at    TEXT NOT NULL,
    decided_at    TEXT,
    reason        TEXT,
    hours         DOUBLE PRECISION NOT NULL DEFAULT 0,
    partial_mode  TEXT,
    partial_hours DOUBLE PRECISION,
    partial_time  TEXT
  );
  CREATE INDEX idx_requests_department ON leave_requests(department, status);
  CREATE INDEX idx_requests_employee ON leave_requests(employee_id);
  CREATE INDEX idx_requests_dates ON leave_requests(start_date, end_date);
  CREATE TABLE justifications (
    seq         BIGINT GENERATED ALWAYS AS IDENTITY,
    id          TEXT PRIMARY KEY,
    employee_id TEXT NOT NULL REFERENCES employees(id),
    department  TEXT NOT NULL REFERENCES departments(id),
    date        TEXT NOT NULL,
    anomaly     TEXT NOT NULL,
    reason      TEXT NOT NULL,
    actual_time TEXT NOT NULL,
    notes       TEXT NOT NULL DEFAULT '',
    status      TEXT NOT NULL CHECK (status IN ('In attesa','Approvato','Rifiutato')),
    created_at  TEXT NOT NULL,
    decided_at  TEXT
  );
  CREATE TABLE attendance (
    employee_id   TEXT NOT NULL REFERENCES employees(id),
    date          TEXT NOT NULL,
    turnstile_in  TEXT,
    turnstile_out TEXT,
    totem_in      TEXT,
    totem_station TEXT,
    justified     INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (employee_id, date)
  );
  CREATE TABLE shifts (
    employee_id TEXT NOT NULL REFERENCES employees(id),
    day         TEXT NOT NULL CHECK (day IN ('Lun','Mar','Mer','Gio','Ven','Sab','Dom')),
    code        TEXT NOT NULL CHECK (code IN ('M','P','N','G','R','F')),
    PRIMARY KEY (employee_id, day)
  );
  CREATE TABLE overtime_decisions (
    key        TEXT PRIMARY KEY,
    status     TEXT NOT NULL CHECK (status IN ('In attesa','Approvato','Rifiutato')),
    hours      DOUBLE PRECISION NOT NULL DEFAULT 0,
    decided_at TEXT NOT NULL
  );
  CREATE TABLE scans (
    seq         BIGINT GENERATED ALWAYS AS IDENTITY,
    id          TEXT PRIMARY KEY,
    employee_id TEXT NOT NULL REFERENCES employees(id),
    target      TEXT NOT NULL CHECK (target IN ('TORNELLO','TOTEM')),
    station     TEXT NOT NULL,
    at          TEXT NOT NULL,
    token       TEXT NOT NULL
  );
  CREATE INDEX idx_scans_at ON scans(at DESC);
  CREATE TABLE audit_log (
    id      BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    at      TEXT NOT NULL,
    action  TEXT NOT NULL,
    detail  TEXT NOT NULL DEFAULT '{}',
    user_id TEXT
  );
  CREATE TABLE users (
    id            TEXT PRIMARY KEY,
    username      TEXT NOT NULL,
    display_name  TEXT NOT NULL,
    password_hash TEXT NOT NULL,
    role          TEXT NOT NULL CHECK (role IN ('DIPENDENTE','CAPOREPARTO','CAPOTURNO','HR')),
    employee_id   TEXT REFERENCES employees(id) ON DELETE SET NULL,
    department    TEXT REFERENCES departments(id),
    active        INTEGER NOT NULL DEFAULT 1,
    created_at    TEXT NOT NULL,
    phone         TEXT,
    email         TEXT,
    onboarded_at  TEXT,
    CHECK (role <> 'DIPENDENTE' OR employee_id IS NOT NULL),
    CHECK (role NOT IN ('CAPOREPARTO','CAPOTURNO') OR department IS NOT NULL)
  );
  -- nome utente unico senza distinzione tra maiuscole e minuscole (come COLLATE NOCASE in SQLite)
  CREATE UNIQUE INDEX idx_users_username ON users (lower(username));
  CREATE UNIQUE INDEX idx_users_employee ON users(employee_id) WHERE employee_id IS NOT NULL;
  CREATE TABLE sessions (
    token_hash TEXT PRIMARY KEY,
    user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at TEXT NOT NULL,
    expires_at TEXT NOT NULL
  );
  CREATE INDEX idx_sessions_user ON sessions(user_id);
  CREATE TABLE notifications (
    seq         BIGINT GENERATED ALWAYS AS IDENTITY,
    id          TEXT PRIMARY KEY,
    employee_id TEXT NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
    kind        TEXT NOT NULL CHECK (kind IN ('rifiuto','turno')),
    title       TEXT NOT NULL,
    message     TEXT NOT NULL DEFAULT '',
    created_at  TEXT NOT NULL,
    read_at     TEXT,
    dedupe_key  TEXT UNIQUE
  );
  CREATE INDEX idx_notifications_employee ON notifications(employee_id, created_at DESC);
  CREATE TABLE biometric_credentials (
    id           TEXT PRIMARY KEY,
    user_id      TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    public_key   TEXT NOT NULL,
    sign_count   INTEGER NOT NULL DEFAULT 0,
    label        TEXT NOT NULL DEFAULT '',
    created_at   TEXT NOT NULL,
    last_used_at TEXT
  );
  CREATE INDEX idx_biometric_user ON biometric_credentials(user_id);
  CREATE TABLE simulated_attendance (key TEXT PRIMARY KEY);
  ALTER TABLE departments ENABLE ROW LEVEL SECURITY;
  ALTER TABLE employees ENABLE ROW LEVEL SECURITY;
  ALTER TABLE leave_requests ENABLE ROW LEVEL SECURITY;
  ALTER TABLE justifications ENABLE ROW LEVEL SECURITY;
  ALTER TABLE attendance ENABLE ROW LEVEL SECURITY;
  ALTER TABLE shifts ENABLE ROW LEVEL SECURITY;
  ALTER TABLE overtime_decisions ENABLE ROW LEVEL SECURITY;
  ALTER TABLE scans ENABLE ROW LEVEL SECURITY;
  ALTER TABLE audit_log ENABLE ROW LEVEL SECURITY;
  ALTER TABLE users ENABLE ROW LEVEL SECURITY;
  ALTER TABLE sessions ENABLE ROW LEVEL SECURITY;
  ALTER TABLE notifications ENABLE ROW LEVEL SECURITY;
  ALTER TABLE biometric_credentials ENABLE ROW LEVEL SECURITY;
  ALTER TABLE simulated_attendance ENABLE ROW LEVEL SECURITY;
  `,
];

export interface BiometricCredential {
  id: string;
  userId: string;
  /** Chiave pubblica P-256 (SPKI, base64url) */
  publicKey: string;
  signCount: number;
  label: string;
  createdAt: string;
  lastUsedAt?: string;
}

export interface UserRecord {
  id: string;
  username: string;
  displayName: string;
  passwordHash: string;
  role: Role;
  employeeId?: string;
  department?: DepartmentId;
  active: boolean;
  createdAt: string;
  phone?: string;
  email?: string;
  /** Questionario iniziale compilato */
  onboardedAt?: string;
}

/** Database SQLite: la connessione nativa resta raggiungibile (es. salvataggio della demo nel browser) */
export interface SqliteDb extends Db {
  readonly dialect: 'sqlite';
  readonly raw: DatabaseSyncType;
}

const sqliteArgs = (params: unknown[]) => params.map((p) => (p === undefined ? null : typeof p === 'boolean' ? (p ? 1 : 0) : p)) as never[];

/** SQLite è sincrono e ha una sola connessione: ogni chiamata gira subito, le transazioni non si sovrappongono */
class SqliteDatabase implements SqliteDb {
  readonly dialect = 'sqlite' as const;
  private depth = 0;
  constructor(readonly raw: DatabaseSyncType) {}
  async all<T = Row>(sql: string, ...params: unknown[]) {
    return this.raw.prepare(sql).all(...sqliteArgs(params)) as T[];
  }
  async get<T = Row>(sql: string, ...params: unknown[]) {
    return this.raw.prepare(sql).get(...sqliteArgs(params)) as T | undefined;
  }
  async run(sql: string, ...params: unknown[]) {
    return Number(this.raw.prepare(sql).run(...sqliteArgs(params)).changes);
  }
  async exec(sql: string) {
    this.raw.exec(sql);
  }
  async transaction<T>(fn: () => Promise<T>): Promise<T> {
    if (this.depth > 0) return fn();
    this.raw.exec('BEGIN IMMEDIATE');
    this.depth++;
    try {
      const out = await fn();
      this.raw.exec('COMMIT');
      return out;
    } catch (err) {
      this.raw.exec('ROLLBACK');
      throw err;
    } finally {
      this.depth--;
    }
  }
  async close() {
    this.raw.close();
  }
}

export function openDatabase(path: string): SqliteDb {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
  const raw = new DatabaseSync(path);
  raw.exec('PRAGMA foreign_keys = ON;');
  if (path !== ':memory:') raw.exec('PRAGMA journal_mode = WAL;');
  migrate(raw);
  return new SqliteDatabase(raw);
}

function migrate(raw: DatabaseSyncType): void {
  const row = raw.prepare('PRAGMA user_version').get() as { user_version: number };
  for (let v = row.user_version; v < MIGRATIONS.length; v++) {
    raw.exec('BEGIN IMMEDIATE');
    try {
      raw.exec(MIGRATIONS[v] as string);
      raw.exec(`PRAGMA user_version = ${v + 1}`);
      raw.exec('COMMIT');
    } catch (err) {
      raw.exec('ROLLBACK');
      throw err;
    }
  }
}

/** Esegue fn in una transazione: commit se ok, rollback su eccezione */
export const transaction = <T>(db: Db, fn: () => Promise<T>): Promise<T> => db.transaction(fn);

// ---------------------------------------------------------------------------
// Lettura
// ---------------------------------------------------------------------------
const str = (v: unknown) => (v == null ? undefined : String(v));
const num = (v: unknown) => Number(v ?? 0);
const json = <T>(v: unknown, fallback: T): T => {
  try {
    return v == null ? fallback : (JSON.parse(String(v)) as T);
  } catch {
    return fallback;
  }
};
/** Ordine di inserimento: rowid in SQLite, colonna seq in PostgreSQL */
const seq = (db: Db) => (db.dialect === 'postgres' ? 'seq' : 'rowid');
const count = async (db: Db, sql: string) => Number((await db.get<{ n: unknown }>(sql))?.n ?? 0);

const toDepartment = (r: Row): Department => ({
  id: r.id as DepartmentId,
  lead: String(r.lead),
  roles: json(r.roles, []),
  stations: json(r.stations, []),
});

const toEmployee = (r: Row): Employee => ({
  id: String(r.id),
  code: String(r.code),
  name: String(r.name),
  department: r.department as DepartmentId,
  role: String(r.role),
  station: String(r.station),
  certs: json(r.certs, []),
  status: r.status as Employee['status'],
  monthlyHours: num(r.monthly_hours),
  sicknessHours: num(r.sickness_hours),
  otherAbsenceHours: num(r.other_absence_hours),
  overtimeHours: num(r.overtime_hours),
  balances: { vacationHours: num(r.vacation_hours), rolHours: num(r.rol_hours), law104Hours: num(r.law104_hours) },
  phone: str(r.phone),
  email: str(r.email),
  onboardedAt: str(r.onboarded_at),
  ...(Number(r.indirect ?? 0) ? { indirect: true } : {}),
});

const toRequest = (r: Row): LeaveRequest => ({
  id: String(r.id),
  employeeId: String(r.employee_id),
  department: r.department as DepartmentId,
  type: r.type as LeaveRequest['type'],
  startDate: String(r.start_date),
  endDate: String(r.end_date),
  notes: String(r.notes ?? ''),
  status: r.status as LeaveRequest['status'],
  createdAt: String(r.created_at),
  decidedAt: str(r.decided_at),
  reason: str(r.reason),
  hours: num(r.hours),
  partial: r.partial_mode ? { mode: r.partial_mode as PartialMode, hours: num(r.partial_hours), time: String(r.partial_time ?? '') } : undefined,
});

const toJustification = (r: Row): Justification => ({
  id: String(r.id),
  employeeId: String(r.employee_id),
  department: r.department as DepartmentId,
  date: String(r.date),
  anomaly: r.anomaly as Justification['anomaly'],
  reason: r.reason as Justification['reason'],
  actualTime: String(r.actual_time),
  notes: String(r.notes ?? ''),
  status: r.status as Justification['status'],
  createdAt: String(r.created_at),
  decidedAt: str(r.decided_at),
});

const toAttendance = (r: Row): AttendanceRecord => ({
  employeeId: String(r.employee_id),
  date: String(r.date),
  turnstileIn: str(r.turnstile_in),
  turnstileOut: str(r.turnstile_out),
  totemIn: str(r.totem_in),
  totemStation: str(r.totem_station),
  justified: r.justified ? true : undefined,
});

const one = async <T>(p: Promise<Row | undefined>, map: (r: Row) => T): Promise<T | undefined> => {
  const r = await p;
  return r ? map(r) : undefined;
};

export const repo = {
  departments: async (db: Db) => (await db.all('SELECT * FROM departments ORDER BY sort_order')).map(toDepartment),
  department: (db: Db, id: string) => one(db.get('SELECT * FROM departments WHERE id = ?', id), toDepartment),
  employees: async (db: Db) => (await db.all('SELECT * FROM employees ORDER BY sort_order, code')).map(toEmployee),
  employee: (db: Db, id: string) => one(db.get('SELECT * FROM employees WHERE id = ?', id), toEmployee),
  requests: async (db: Db) => (await db.all(`SELECT * FROM leave_requests ORDER BY created_at DESC, ${seq(db)} DESC`)).map(toRequest),
  request: (db: Db, id: string) => one(db.get('SELECT * FROM leave_requests WHERE id = ?', id), toRequest),
  justifications: async (db: Db) => (await db.all(`SELECT * FROM justifications ORDER BY created_at DESC, ${seq(db)} DESC`)).map(toJustification),
  justification: (db: Db, id: string) => one(db.get('SELECT * FROM justifications WHERE id = ?', id), toJustification),
  attendance: async (db: Db): Promise<Record<string, AttendanceRecord>> => {
    const out: Record<string, AttendanceRecord> = {};
    for (const r of await db.all('SELECT * FROM attendance')) {
      const a = toAttendance(r);
      out[`${a.employeeId}|${a.date}`] = a;
    }
    return out;
  },
  attendanceRecord: (db: Db, employeeId: string, date: string) =>
    one(db.get('SELECT * FROM attendance WHERE employee_id = ? AND date = ?', employeeId, date), toAttendance),
  shifts: async (db: Db): Promise<Record<string, WeekPlan>> => {
    const out: Record<string, WeekPlan> = {};
    for (const r of await db.all('SELECT * FROM shifts')) {
      const id = String(r.employee_id);
      (out[id] ??= {})[r.day as WeekDay] = r.code as ShiftCode;
    }
    return out;
  },
  overtimeDecisions: async (db: Db): Promise<Record<string, OvertimeDecision>> => {
    const out: Record<string, OvertimeDecision> = {};
    for (const r of await db.all('SELECT key, status FROM overtime_decisions')) out[String(r.key)] = r.status as OvertimeDecision;
    return out;
  },
  overtimeDecisionHours: (db: Db, key: string) =>
    one(db.get('SELECT status, hours FROM overtime_decisions WHERE key = ?', key), (r) => ({ status: r.status as OvertimeDecision, hours: num(r.hours) })),
  scans: async (db: Db, limit = 50): Promise<ScanEvent[]> =>
    (await db.all(`SELECT * FROM scans ORDER BY at DESC, ${seq(db)} DESC LIMIT ?`, limit)).map((r) => ({
      id: String(r.id),
      employeeId: String(r.employee_id),
      target: r.target as ScanEvent['target'],
      station: String(r.station),
      at: String(r.at),
      token: String(r.token),
    })),

  // -------------------------------------------------------------------------
  // Scrittura
  // -------------------------------------------------------------------------
  insertDepartment: (db: Db, d: Department, order: number) =>
    db.run('INSERT INTO departments (id, lead, roles, stations, sort_order) VALUES (?, ?, ?, ?, ?)', d.id, d.lead, JSON.stringify(d.roles), JSON.stringify(d.stations), order),

  upsertEmployee: (db: Db, e: Employee, order?: number) =>
    db.run(
      `INSERT INTO employees (id, code, name, department, role, station, certs, status, monthly_hours, sickness_hours,
         other_absence_hours, overtime_hours, vacation_hours, rol_hours, law104_hours, phone, email, onboarded_at, indirect, sort_order)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, COALESCE(?, (SELECT COALESCE(MAX(sort_order), 0) + 1 FROM employees)))
       ON CONFLICT(id) DO UPDATE SET code = excluded.code, name = excluded.name, department = excluded.department,
         role = excluded.role, station = excluded.station, certs = excluded.certs, status = excluded.status,
         monthly_hours = excluded.monthly_hours, sickness_hours = excluded.sickness_hours,
         other_absence_hours = excluded.other_absence_hours, overtime_hours = excluded.overtime_hours,
         vacation_hours = excluded.vacation_hours, rol_hours = excluded.rol_hours, law104_hours = excluded.law104_hours,
         phone = excluded.phone, email = excluded.email, onboarded_at = excluded.onboarded_at, indirect = excluded.indirect`,
      e.id, e.code, e.name, e.department, e.role, e.station, JSON.stringify(e.certs), e.status, e.monthlyHours,
      e.sicknessHours, e.otherAbsenceHours, e.overtimeHours, e.balances.vacationHours, e.balances.rolHours,
      e.balances.law104Hours, e.phone ?? null, e.email ?? null, e.onboardedAt ?? null, e.indirect ? 1 : 0, order ?? null,
    ),

  insertRequest: (db: Db, r: LeaveRequest) =>
    db.run(
      `INSERT INTO leave_requests (id, employee_id, department, type, start_date, end_date, notes, status, created_at, decided_at, reason, hours, partial_mode, partial_hours, partial_time)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      r.id, r.employeeId, r.department, r.type, r.startDate, r.endDate, r.notes, r.status, r.createdAt, r.decidedAt ?? null, r.reason ?? null, r.hours,
      r.partial?.mode ?? null, r.partial?.hours ?? null, r.partial?.time ?? null,
    ),
  decideRequest: (db: Db, id: string, status: LeaveRequest['status'], decidedAt: string, hours: number, reason?: string) =>
    db.run('UPDATE leave_requests SET status = ?, decided_at = ?, hours = ?, reason = COALESCE(?, reason) WHERE id = ?', status, decidedAt, hours, reason ?? null, id),
  moveEmployeeRequests: (db: Db, employeeId: string, department: string) =>
    db.run('UPDATE leave_requests SET department = ? WHERE employee_id = ?', department, employeeId),

  insertJustification: (db: Db, j: Justification) =>
    db.run(
      `INSERT INTO justifications (id, employee_id, department, date, anomaly, reason, actual_time, notes, status, created_at, decided_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      j.id, j.employeeId, j.department, j.date, j.anomaly, j.reason, j.actualTime, j.notes, j.status, j.createdAt, j.decidedAt ?? null,
    ),
  decideJustification: (db: Db, id: string, status: Justification['status'], decidedAt: string) =>
    db.run('UPDATE justifications SET status = ?, decided_at = ? WHERE id = ?', status, decidedAt, id),
  moveEmployeeJustifications: (db: Db, employeeId: string, department: string) =>
    db.run('UPDATE justifications SET department = ? WHERE employee_id = ?', department, employeeId),

  upsertAttendance: (db: Db, a: AttendanceRecord) =>
    db.run(
      `INSERT INTO attendance (employee_id, date, turnstile_in, turnstile_out, totem_in, totem_station, justified)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(employee_id, date) DO UPDATE SET turnstile_in = excluded.turnstile_in, turnstile_out = excluded.turnstile_out,
         totem_in = excluded.totem_in, totem_station = excluded.totem_station, justified = excluded.justified`,
      a.employeeId, a.date, a.turnstileIn ?? null, a.turnstileOut ?? null, a.totemIn ?? null, a.totemStation ?? null, a.justified ? 1 : 0,
    ),

  setShift: (db: Db, employeeId: string, day: WeekDay, code: ShiftCode) =>
    db.run('INSERT INTO shifts (employee_id, day, code) VALUES (?, ?, ?) ON CONFLICT(employee_id, day) DO UPDATE SET code = excluded.code', employeeId, day, code),

  setOvertimeDecision: (db: Db, key: string, status: OvertimeDecision, hours: number, at: string) =>
    db.run(
      `INSERT INTO overtime_decisions (key, status, hours, decided_at) VALUES (?, ?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET status = excluded.status, hours = excluded.hours, decided_at = excluded.decided_at`,
      key, status, hours, at,
    ),

  insertScan: (db: Db, s: ScanEvent) =>
    db.run('INSERT INTO scans (id, employee_id, target, station, at, token) VALUES (?, ?, ?, ?, ?, ?)', s.id, s.employeeId, s.target, s.station, s.at, s.token),

  // -------------------------------------------------------------------------
  // Notifiche
  // -------------------------------------------------------------------------
  notificationsFor: async (db: Db, employeeId: string, limit = 30): Promise<AppNotification[]> =>
    (await db.all(`SELECT * FROM notifications WHERE employee_id = ? ORDER BY created_at DESC, ${seq(db)} DESC LIMIT ?`, employeeId, limit)).map((r) => ({
      id: String(r.id),
      employeeId: String(r.employee_id),
      kind: r.kind as NotificationKind,
      title: String(r.title),
      message: String(r.message),
      createdAt: String(r.created_at),
      readAt: r.read_at == null ? undefined : String(r.read_at),
    })),
  /** Inserisce la notifica; con dedupeKey già presente non fa nulla. Restituisce true se inserita */
  insertNotification: async (db: Db, n: AppNotification, dedupeKey?: string): Promise<boolean> =>
    (await db.run(
      'INSERT INTO notifications (id, employee_id, kind, title, message, created_at, dedupe_key) VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING',
      n.id, n.employeeId, n.kind, n.title, n.message, n.createdAt, dedupeKey ?? null,
    )) > 0,
  markNotificationsRead: (db: Db, employeeId: string, at: string) =>
    db.run('UPDATE notifications SET read_at = ? WHERE employee_id = ? AND read_at IS NULL', at, employeeId),

  audit: (db: Db, action: string, detail: Record<string, unknown>, at: string, userId?: string) =>
    db.run('INSERT INTO audit_log (at, action, detail, user_id) VALUES (?, ?, ?, ?)', at, action, JSON.stringify(detail), userId ?? null),

  isEmpty: async (db: Db) => (await count(db, 'SELECT COUNT(*) AS n FROM departments')) === 0,

  wipe: (db: Db) =>
    db.exec(`DELETE FROM notifications; DELETE FROM biometric_credentials; DELETE FROM sessions; DELETE FROM users; DELETE FROM scans; DELETE FROM overtime_decisions; DELETE FROM shifts;
             DELETE FROM attendance; DELETE FROM justifications; DELETE FROM leave_requests; DELETE FROM employees;
             DELETE FROM departments; DELETE FROM simulated_attendance;`),

  simulatedKeys: async (db: Db) => new Set((await db.all<{ key: string }>('SELECT key FROM simulated_attendance')).map((r) => r.key)),
  addSimulatedKey: (db: Db, key: string) => db.run('INSERT INTO simulated_attendance (key) VALUES (?) ON CONFLICT DO NOTHING', key),

  // -------------------------------------------------------------------------
  // Utenti e sessioni
  // -------------------------------------------------------------------------
  users: async (db: Db) => (await db.all('SELECT * FROM users ORDER BY role, username')).map(toUser),
  user: (db: Db, id: string) => one(db.get('SELECT * FROM users WHERE id = ?', id), toUser),
  /** Nome utente senza distinzione tra maiuscole e minuscole */
  userByUsername: (db: Db, username: string) => one(db.get('SELECT * FROM users WHERE lower(username) = lower(?)', username), toUser),
  userCount: (db: Db) => count(db, 'SELECT COUNT(*) AS n FROM users'),
  insertUser: (db: Db, u: UserRecord) =>
    db.run(
      `INSERT INTO users (id, username, display_name, password_hash, role, employee_id, department, active, created_at, phone, email, onboarded_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      u.id, u.username, u.displayName, u.passwordHash, u.role, u.employeeId ?? null, u.department ?? null, u.active ? 1 : 0, u.createdAt,
      u.phone ?? null, u.email ?? null, u.onboardedAt ?? null,
    ),
  /** Contatti dell'account; con onboardedAt segna il questionario come compilato */
  setUserContacts: (db: Db, id: string, phone: string | undefined, email: string | undefined, onboardedAt?: string) =>
    db.run('UPDATE users SET phone = ?, email = ?, onboarded_at = COALESCE(?, onboarded_at) WHERE id = ?', phone ?? null, email ?? null, onboardedAt ?? null, id),
  setUserPassword: (db: Db, id: string, hash: string) => db.run('UPDATE users SET password_hash = ? WHERE id = ?', hash, id),
  setUserActive: (db: Db, id: string, active: boolean) => db.run('UPDATE users SET active = ? WHERE id = ?', active ? 1 : 0, id),
  /** Allinea il reparto di un caporeparto o il nome visualizzato */
  updateUserProfile: (db: Db, id: string, displayName: string, department?: string) =>
    db.run('UPDATE users SET display_name = ?, department = ? WHERE id = ?', displayName, department ?? null, id),
  /** Nome del caporeparto mostrato sul reparto */
  setDepartmentLead: (db: Db, id: string, lead: string) => db.run('UPDATE departments SET lead = ? WHERE id = ?', lead, id),

  insertSession: (db: Db, tokenHash: string, userId: string, createdAt: string, expiresAt: string) =>
    db.run('INSERT INTO sessions (token_hash, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)', tokenHash, userId, createdAt, expiresAt),
  sessionUser: (db: Db, tokenHash: string, now: string) =>
    one(
      db.get(
        `SELECT u.* FROM sessions s JOIN users u ON u.id = s.user_id
         WHERE s.token_hash = ? AND s.expires_at > ? AND u.active = 1`,
        tokenHash,
        now,
      ),
      toUser,
    ),
  /** Contatti e nome dell'account (gestione HR) */
  updateUserAccount: (db: Db, u: Pick<UserRecord, 'id' | 'displayName' | 'role' | 'phone' | 'email'> & { department?: string }) =>
    db.run('UPDATE users SET display_name = ?, role = ?, department = ?, phone = ?, email = ? WHERE id = ?', u.displayName, u.role, u.department ?? null, u.phone ?? null, u.email ?? null, u.id),
  setUserEmployee: (db: Db, id: string, employeeId: string | undefined) => db.run('UPDATE users SET employee_id = ? WHERE id = ?', employeeId ?? null, id),
  deleteUser: (db: Db, id: string) => db.run('DELETE FROM users WHERE id = ?', id),
  /** Toglie il lavoratore dal listone con tutto il suo storico (dimissioni) */
  deleteEmployee: async (db: Db, id: string) => {
    for (const t of ['notifications', 'scans', 'shifts', 'attendance', 'justifications', 'leave_requests']) await db.run(`DELETE FROM ${t} WHERE employee_id = ?`, id);
    await db.run("DELETE FROM overtime_decisions WHERE key LIKE ? ESCAPE '\\'", `${id.replace(/[\\%_]/g, (c) => `\\${c}`)}|%`);
    await db.run('DELETE FROM employees WHERE id = ?', id);
  },

  biometricCredentials: async (db: Db, userId: string) =>
    (await db.all('SELECT * FROM biometric_credentials WHERE user_id = ? ORDER BY created_at', userId)).map(toCredential),
  biometricCredential: (db: Db, id: string) => one(db.get('SELECT * FROM biometric_credentials WHERE id = ?', id), toCredential),
  insertBiometricCredential: (db: Db, c: BiometricCredential) =>
    db.run('INSERT INTO biometric_credentials (id, user_id, public_key, sign_count, label, created_at) VALUES (?, ?, ?, ?, ?, ?)', c.id, c.userId, c.publicKey, c.signCount, c.label, c.createdAt),
  touchBiometricCredential: (db: Db, id: string, signCount: number, at: string) =>
    db.run('UPDATE biometric_credentials SET sign_count = ?, last_used_at = ? WHERE id = ?', signCount, at, id),
  deleteBiometricCredentials: (db: Db, userId: string) => db.run('DELETE FROM biometric_credentials WHERE user_id = ?', userId),

  deleteSession: (db: Db, tokenHash: string) => db.run('DELETE FROM sessions WHERE token_hash = ?', tokenHash),
  deleteUserSessions: (db: Db, userId: string) => db.run('DELETE FROM sessions WHERE user_id = ?', userId),
  purgeExpiredSessions: (db: Db, now: string) => db.run('DELETE FROM sessions WHERE expires_at <= ?', now),
};

function toCredential(r: Row): BiometricCredential {
  return {
    id: String(r.id),
    userId: String(r.user_id),
    publicKey: String(r.public_key),
    signCount: Number(r.sign_count),
    label: String(r.label),
    createdAt: String(r.created_at),
    lastUsedAt: r.last_used_at == null ? undefined : String(r.last_used_at),
  };
}

function toUser(r: Row): UserRecord {
  return {
    id: String(r.id),
    username: String(r.username),
    displayName: String(r.display_name),
    passwordHash: String(r.password_hash),
    role: r.role as UserRecord['role'],
    employeeId: str(r.employee_id),
    department: str(r.department) as DepartmentId | undefined,
    active: Boolean(Number(r.active)),
    createdAt: String(r.created_at),
    phone: str(r.phone),
    email: str(r.email),
    onboardedAt: str(r.onboarded_at),
  };
}

/** Snapshot completo dello stato (dataset di un singolo stabilimento: poche centinaia di righe) */
export async function loadState(db: Db): Promise<AppData> {
  const [departments, employees, requests, justifications, attendance, shifts, overtimeDecisions, scans] = await Promise.all([
    repo.departments(db),
    repo.employees(db),
    repo.requests(db),
    repo.justifications(db),
    repo.attendance(db),
    repo.shifts(db),
    repo.overtimeDecisions(db),
    repo.scans(db),
  ]);
  return { departments, employees, requests, justifications, attendance, shifts, overtimeDecisions, scans };
}

/** Popola il database con i dati demo (sostituendo quelli esistenti, account compresi) */
export async function seedDatabase(db: Db, seed: SeedData): Promise<void> {
  await db.transaction(async () => {
    await repo.wipe(db);
    for (const [i, d] of seed.departments.entries()) await repo.insertDepartment(db, d, i);
    for (const [i, e] of seed.employees.entries()) await repo.upsertEmployee(db, e, i);
    for (const [employeeId, plan] of Object.entries(seed.shifts))
      for (const [day, code] of Object.entries(plan)) if (code) await repo.setShift(db, employeeId, day as WeekDay, code);
    for (const a of Object.values(seed.attendance)) await repo.upsertAttendance(db, a);
    // le richieste seed sono inserite dalla più vecchia alla più recente
    for (const r of [...seed.requests].reverse()) await repo.insertRequest(db, r);
    for (const j of seed.justifications) await repo.insertJustification(db, j);
  });
}

/** Installazione reale: solo l'organigramma dei reparti, senza dati demo */
export async function seedDepartments(db: Db, departments: Department[]): Promise<void> {
  await db.transaction(async () => {
    for (const [i, d] of departments.entries()) await repo.insertDepartment(db, d, i);
  });
}
