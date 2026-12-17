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
import { CERTIFICATIONS } from '../src/domain/constants';
import { JOB_ROLE_CATALOG, type JobRole } from '../src/domain/hierarchy';
import type { Device } from '../src/domain/devices';
import type { RegistrationRequest } from '../src/domain/api';

/** Reparto della versione ufficiale ancora senza caporeparto */
export const LEAD_TO_APPOINT = 'Da nominare';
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
  safetyRoles: string[];
  jobRoles: JobRole[];
  devices: Device[];
  /** Richieste di registrazione in attesa dell'approvazione HR */
  registrationRequests: RegistrationRequest[];
  /** Codice aziendale da dare ai lavoratori per registrarsi (versione ufficiale) */
  companyCode?: string;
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
  // v13 — registro giornaliero: per ogni dipendente e ogni giorno (7 giorni fa → 60 giorni avanti)
  //       turno previsto, richieste, timbrature e stato. Stessa vista di PostgreSQL v2.
  `
  CREATE VIEW registro_giornaliero AS
  WITH RECURSIVE giorni(giorno) AS (
    SELECT date('now', 'localtime', '-7 days')
    UNION ALL SELECT date(giorno, '+1 day') FROM giorni WHERE giorno < date('now', 'localtime', '+60 days')
  ),
  righe AS (
    SELECT e.id AS employee_id, e.code AS matricola, e.name AS nome, e.department AS reparto, g.giorno AS data,
           date('now', 'localtime') AS oggi,
           CASE strftime('%w', g.giorno) WHEN '1' THEN 'Lun' WHEN '2' THEN 'Mar' WHEN '3' THEN 'Mer' WHEN '4' THEN 'Gio'
             WHEN '5' THEN 'Ven' WHEN '6' THEN 'Sab' ELSE 'Dom' END AS giorno_settimana,
           (SELECT lr.rowid FROM leave_requests lr
             WHERE lr.employee_id = e.id AND lr.status IN ('Approvato','In attesa') AND lr.start_date <= g.giorno AND lr.end_date >= g.giorno
             ORDER BY CASE WHEN lr.status = 'Approvato' THEN 0 ELSE 1 END, lr.rowid LIMIT 1) AS rq_id
    FROM employees e CROSS JOIN giorni g
  )
  SELECT r.employee_id, r.matricola, r.nome, r.reparto, r.data, r.giorno_settimana AS giorno,
         s.code AS turno,
         CASE s.code WHEN 'M' THEN '06:00-14:00' WHEN 'P' THEN '14:00-22:00' WHEN 'N' THEN '22:00-06:00' WHEN 'G' THEN '08:00-17:00' END AS orario,
         CASE WHEN rq.id IS NOT NULL THEN rq.type || ' (' || rq.status || CASE WHEN rq.partial_mode IS NOT NULL THEN ', ' || CAST(rq.partial_hours AS INTEGER) || 'h' ELSE '' END || ')' END AS richiesta,
         a.turnstile_in AS ingresso_tornello, a.totem_in AS ingresso_totem, a.turnstile_out AS uscita_tornello,
         CASE
           WHEN rq.status = 'Approvato' AND rq.partial_mode IS NULL THEN 'Assente: ' || rq.type
           WHEN s.code = 'F' THEN 'Ferie / Assenza'
           WHEN s.code IS NULL OR s.code = 'R' THEN 'Riposo'
           WHEN a.turnstile_in IS NOT NULL AND a.turnstile_out IS NOT NULL THEN 'Presente'
           WHEN a.turnstile_in IS NOT NULL THEN CASE WHEN r.data >= date(r.oggi, '-1 day') THEN 'In servizio' ELSE 'Uscita mancante' END
           WHEN r.data > r.oggi THEN 'Programmato'
           WHEN r.data = r.oggi THEN 'Da timbrare'
           ELSE 'Assente'
         END AS stato
  FROM righe r
  LEFT JOIN shifts s ON s.employee_id = r.employee_id AND s.day = r.giorno_settimana
  LEFT JOIN attendance a ON a.employee_id = r.employee_id AND a.date = r.data
  LEFT JOIN leave_requests rq ON rq.rowid = r.rq_id;
  `,
  // v14 — catalogo dei ruoli di sicurezza (antincendio, primo soccorso, carrellista…) gestito dall'HR
  `
  CREATE TABLE safety_roles (
    name       TEXT PRIMARY KEY,
    sort_order INTEGER NOT NULL DEFAULT 0
  );
  INSERT INTO safety_roles (name, sort_order) VALUES
    ('Antincendio', 1), ('Primo Soccorso', 2), ('Carrellista', 3), ('PES/PAV', 4), ('Lavori Quota', 5),
    ('Gruista', 6), ('Saldatore EN 9606', 7), ('Preposto', 8), ('RLS', 9);
  `,
  // v15 — catalogo delle mansioni con la gerarchia (chi gestisce i permessi di chi), gestito dall'HR
  `
  CREATE TABLE job_roles (
    name       TEXT PRIMARY KEY,
    manager    TEXT,
    sort_order INTEGER NOT NULL DEFAULT 0
  );
  INSERT INTO job_roles (name, manager, sort_order) VALUES
    ('Caporeparto Presse HF+Taglio', 'Responsabile Produzione', 1),
    ('Caporeparto Laser Cut+Shot', 'Responsabile Produzione', 2),
    ('Caporeparto Welding Machine', 'Responsabile Produzione', 3),
    ('Caporeparto Qualità', 'Manager di Qualità', 4),
    ('Responsabile Manutenzione', 'Manager di Plant', 5),
    ('Responsabile Produzione', 'Manager di Plant', 6),
    ('Programmatore Produzione', 'Responsabile Produzione', 7),
    ('Manager di Qualità', 'Manager di Plant', 8),
    ('Manager di Plant', NULL, 9),
    ('Manager di Progetto', 'Manager di Plant', 10),
    ('Manager di Logistica', 'Manager di Plant', 11),
    ('Manutentore', 'Responsabile Manutenzione', 12),
    ('Lavoratore addetto alle Presse HF+Taglio', 'Caporeparto Presse HF+Taglio', 13),
    ('Lavoratore addetto Laser Cut+Shot', 'Caporeparto Laser Cut+Shot', 14),
    ('Lavoratore addetto Welding Machine', 'Caporeparto Welding Machine', 15),
    ('Impiegato Ufficio', 'Manager di Plant', 16),
    ('Carrellista/magazziniere', 'Manager di Logistica', 17),
    ('Carrellista di linea produttiva', 'Responsabile Produzione', 18);
  `,
  // v16 — ruolo Manager (vede tutto in sola lettura): nuovo vincolo sui ruoli, tabella utenti ricostruita
  // conservando sessioni e dispositivi biometrici
  `
  CREATE TABLE sessions_v16 AS SELECT * FROM sessions;
  CREATE TABLE biometric_v16 AS SELECT * FROM biometric_credentials;
  CREATE TABLE users_v16 (
    id            TEXT PRIMARY KEY,
    username      TEXT NOT NULL UNIQUE COLLATE NOCASE,
    display_name  TEXT NOT NULL,
    password_hash TEXT NOT NULL,
    role          TEXT NOT NULL CHECK (role IN ('DIPENDENTE','CAPOREPARTO','CAPOTURNO','HR','MANAGER')),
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
  INSERT INTO users_v16 (id, username, display_name, password_hash, role, employee_id, department, active, created_at, phone, email, onboarded_at)
    SELECT id, username, display_name, password_hash, role, employee_id, department, active, created_at, phone, email, onboarded_at FROM users;
  DROP TABLE users;
  ALTER TABLE users_v16 RENAME TO users;
  CREATE UNIQUE INDEX idx_users_employee ON users(employee_id) WHERE employee_id IS NOT NULL;
  INSERT OR IGNORE INTO sessions SELECT * FROM sessions_v16;
  INSERT OR IGNORE INTO biometric_credentials SELECT * FROM biometric_v16;
  DROP TABLE sessions_v16;
  DROP TABLE biometric_v16;
  `,
  // v17 — versione ufficiale: ruolo IT (configura l'impianto e crea i primi account HR) e dispositivi
  // delle timbrature (macchine con il loro totem per reparto, tornelli di ingresso e uscita)
  `
  CREATE TABLE sessions_v17 AS SELECT * FROM sessions;
  CREATE TABLE biometric_v17 AS SELECT * FROM biometric_credentials;
  CREATE TABLE users_v17 (
    id            TEXT PRIMARY KEY,
    username      TEXT NOT NULL UNIQUE COLLATE NOCASE,
    display_name  TEXT NOT NULL,
    password_hash TEXT NOT NULL,
    role          TEXT NOT NULL CHECK (role IN ('DIPENDENTE','CAPOREPARTO','CAPOTURNO','HR','MANAGER','IT')),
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
  INSERT INTO users_v17 (id, username, display_name, password_hash, role, employee_id, department, active, created_at, phone, email, onboarded_at)
    SELECT id, username, display_name, password_hash, role, employee_id, department, active, created_at, phone, email, onboarded_at FROM users;
  DROP TABLE users;
  ALTER TABLE users_v17 RENAME TO users;
  CREATE UNIQUE INDEX idx_users_employee ON users(employee_id) WHERE employee_id IS NOT NULL;
  INSERT OR IGNORE INTO sessions SELECT * FROM sessions_v17;
  INSERT OR IGNORE INTO biometric_credentials SELECT * FROM biometric_v17;
  DROP TABLE sessions_v17;
  DROP TABLE biometric_v17;
  CREATE TABLE devices (
    id         TEXT PRIMARY KEY,
    kind       TEXT NOT NULL CHECK (kind IN ('MACCHINA','TORNELLO')),
    code       TEXT NOT NULL,
    name       TEXT NOT NULL DEFAULT '',
    department TEXT REFERENCES departments(id) ON DELETE CASCADE,
    totem      TEXT,
    direction  TEXT CHECK (direction IN ('INGRESSO','USCITA','INGRESSO_USCITA')),
    active     INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL,
    CHECK (kind <> 'MACCHINA' OR (department IS NOT NULL AND totem IS NOT NULL)),
    CHECK (kind <> 'TORNELLO' OR direction IS NOT NULL)
  );
  CREATE UNIQUE INDEX idx_devices_code ON devices (lower(code));
  CREATE UNIQUE INDEX idx_devices_totem ON devices (lower(totem)) WHERE totem IS NOT NULL;
  `,
  // v18 — pubblicazione sugli store: codice aziendale per registrarsi (impostazioni) e richieste di
  // registrazione in attesa dell'approvazione HR (il lavoratore entra nel listone solo dopo l'ok)
  `
  CREATE TABLE settings (
    key   TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );
  CREATE TABLE registration_requests (
    id            TEXT PRIMARY KEY,
    first_name    TEXT NOT NULL,
    last_name     TEXT NOT NULL,
    phone         TEXT NOT NULL,
    email         TEXT NOT NULL,
    department    TEXT NOT NULL REFERENCES departments(id) ON DELETE CASCADE,
    password_hash TEXT NOT NULL,
    created_at    TEXT NOT NULL
  );
  CREATE UNIQUE INDEX idx_registration_email ON registration_requests (lower(email));
  CREATE UNIQUE INDEX idx_registration_phone ON registration_requests (phone);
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
  // v2 — registro giornaliero (stessa vista di SQLite v13) e registrazione automatica delle timbrature demo
  //      fatta dal database stesso (pg_cron), anche con il server spento. Le funzioni stanno nello schema
  //      privato "workshift", che l'API pubblica di Supabase non espone.
  `
  CREATE OR REPLACE VIEW registro_giornaliero WITH (security_invoker = true) AS
  WITH oggi AS (SELECT (now() AT TIME ZONE 'Europe/Rome')::date AS d),
  giorni AS (
    SELECT g::date AS giorno, oggi.d AS oggi
    FROM oggi, generate_series(oggi.d - 7, oggi.d + 60, interval '1 day') AS g
  ),
  righe AS (
    SELECT e.id AS employee_id, e.code AS matricola, e.name AS nome, e.department AS reparto,
           to_char(g.giorno, 'YYYY-MM-DD') AS data, g.giorno, g.oggi,
           (ARRAY['Lun','Mar','Mer','Gio','Ven','Sab','Dom'])[extract(isodow FROM g.giorno)::int] AS giorno_settimana
    FROM employees e CROSS JOIN giorni g
  )
  SELECT r.employee_id, r.matricola, r.nome, r.reparto, r.data, r.giorno_settimana AS giorno,
         s.code AS turno,
         CASE s.code WHEN 'M' THEN '06:00-14:00' WHEN 'P' THEN '14:00-22:00' WHEN 'N' THEN '22:00-06:00' WHEN 'G' THEN '08:00-17:00' END AS orario,
         rq.descrizione AS richiesta,
         a.turnstile_in AS ingresso_tornello, a.totem_in AS ingresso_totem, a.turnstile_out AS uscita_tornello,
         CASE
           WHEN rq.status = 'Approvato' AND rq.partial_mode IS NULL THEN 'Assente: ' || rq.type
           WHEN s.code = 'F' THEN 'Ferie / Assenza'
           WHEN s.code IS NULL OR s.code = 'R' THEN 'Riposo'
           WHEN a.turnstile_in IS NOT NULL AND a.turnstile_out IS NOT NULL THEN 'Presente'
           WHEN a.turnstile_in IS NOT NULL THEN CASE WHEN r.giorno >= r.oggi - 1 THEN 'In servizio' ELSE 'Uscita mancante' END
           WHEN r.giorno > r.oggi THEN 'Programmato'
           WHEN r.giorno = r.oggi THEN 'Da timbrare'
           ELSE 'Assente'
         END AS stato
  FROM righe r
  LEFT JOIN shifts s ON s.employee_id = r.employee_id AND s.day = r.giorno_settimana
  LEFT JOIN attendance a ON a.employee_id = r.employee_id AND a.date = r.data
  LEFT JOIN LATERAL (
    SELECT lr.type, lr.status, lr.partial_mode,
           lr.type || ' (' || lr.status || CASE WHEN lr.partial_mode IS NOT NULL THEN ', ' || lr.partial_hours::int || 'h' ELSE '' END || ')' AS descrizione
    FROM leave_requests lr
    WHERE lr.employee_id = r.employee_id AND lr.status IN ('Approvato','In attesa') AND lr.start_date <= r.data AND lr.end_date >= r.data
    ORDER BY CASE WHEN lr.status = 'Approvato' THEN 0 ELSE 1 END, lr.seq
    LIMIT 1
  ) rq ON true;

  CREATE SCHEMA IF NOT EXISTS workshift;
  REVOKE ALL ON SCHEMA workshift FROM PUBLIC;

  -- numero pseudo-casuale stabile in [0, 1) per una chiave (stesso ruolo di unit() in server/simulator.ts)
  CREATE OR REPLACE FUNCTION workshift.unit(k TEXT, salt INTEGER DEFAULT 0) RETURNS DOUBLE PRECISION
  LANGUAGE sql IMMUTABLE AS $ws_unit$
    SELECT ('x' || substr(md5(k || ':' || salt), 1, 8))::bit(32)::bigint / 4294967296.0
  $ws_unit$;

  -- Timbrature demo fino ad "adesso" (ora di Roma), come server/simulator.ts: tornello, totem e uscita
  -- dei lavoratori in turno negli ultimi 7 giorni, con qualche ritardo, totem mancante e assenza.
  -- Tocca solo le timbrature create dal simulatore (tabella simulated_attendance): quelle reali restano.
  CREATE OR REPLACE FUNCTION workshift.simula_timbrature(adesso TIMESTAMP DEFAULT (now() AT TIME ZONE 'Europe/Rome'))
  RETURNS INTEGER LANGUAGE plpgsql SET search_path = public, pg_temp AS $ws_sim$
  DECLARE
    oggi DATE := adesso::date;
    giorno DATE;
    data_txt TEXT;
    wd TEXT;
    s RECORD;
    e RECORD;
    k TEXT;
    r DOUBLE PRECISION;
    inizio TIMESTAMP;
    fine TIMESTAMP;
    t_in TIMESTAMP;
    t_totem TIMESTAMP;
    t_out TIMESTAMP;
    esiste BOOLEAN;
    o_in TEXT; o_out TEXT; o_totem TEXT; o_station TEXT;
    n_in TEXT; n_out TEXT; n_totem TEXT; n_station TEXT;
    cambiate INTEGER := 0;
  BEGIN
    -- una scrittura alla volta, come le transazioni del server
    PERFORM pg_advisory_xact_lock(727274001);
    IF NOT EXISTS (SELECT 1 FROM simulated_attendance WHERE key = '__init__') THEN
      INSERT INTO simulated_attendance (key)
        SELECT employee_id || '|' || date FROM attendance
        WHERE date = to_char(oggi, 'YYYY-MM-DD') AND turnstile_in IS NOT NULL AND turnstile_out IS NULL AND employee_id <> 'emp-89421'
      ON CONFLICT DO NOTHING;
      INSERT INTO simulated_attendance (key) VALUES ('__init__') ON CONFLICT DO NOTHING;
    END IF;
    FOR giorno IN SELECT g::date FROM generate_series(oggi - 6, oggi, interval '1 day') AS g LOOP
      data_txt := to_char(giorno, 'YYYY-MM-DD');
      wd := (ARRAY['Lun','Mar','Mer','Gio','Ven','Sab','Dom'])[extract(isodow FROM giorno)::int];
      FOR s IN SELECT * FROM (VALUES ('M','06:00','14:00'), ('P','14:00','22:00'), ('N','22:00','06:00'), ('G','08:00','17:00')) AS v(code, t0, t1) LOOP
        inizio := giorno + s.t0::time;
        fine := giorno + s.t1::time;
        IF fine <= inizio THEN fine := fine + interval '1 day'; END IF;
        CONTINUE WHEN inizio > adesso;
        FOR e IN
          SELECT em.id, em.indirect,
                 COALESCE(NULLIF(em.station, ''), (SELECT d.stations::jsonb ->> 0 FROM departments d WHERE d.id = em.department)) AS st
          FROM employees em JOIN shifts sh ON sh.employee_id = em.id
          WHERE sh.day = wd AND sh.code = s.code AND em.id <> 'emp-89421'
            AND NOT (giorno = oggi AND em.status IN ('Assente / Permesso','Malattia'))
            AND NOT EXISTS (SELECT 1 FROM leave_requests lr WHERE lr.employee_id = em.id AND lr.status = 'Approvato' AND lr.start_date <= data_txt AND lr.end_date >= data_txt)
        LOOP
          k := e.id || '|' || data_txt;
          SELECT turnstile_in, turnstile_out, totem_in, totem_station INTO o_in, o_out, o_totem, o_station
            FROM attendance WHERE employee_id = e.id AND date = data_txt;
          esiste := FOUND;
          CONTINUE WHEN esiste AND NOT EXISTS (SELECT 1 FROM simulated_attendance WHERE key = k);
          r := workshift.unit(k);
          CONTINUE WHEN r < 0.04; -- assenza
          t_in := inizio + make_interval(mins => CASE WHEN r < 0.11 THEN 10 + floor(workshift.unit(k, 1) * 36)::int ELSE -2 - floor(workshift.unit(k, 2) * 10)::int END);
          t_totem := t_in + make_interval(mins => 5 + floor(workshift.unit(k, 3) * 6)::int);
          t_out := fine + make_interval(mins => floor(workshift.unit(k, 4) * 9)::int);
          n_in := o_in; n_out := o_out; n_totem := o_totem; n_station := o_station;
          IF n_in IS NULL AND t_in <= adesso THEN n_in := to_char(t_in, 'HH24:MI'); END IF;
          IF n_in IS NOT NULL AND e.indirect = 0 AND NOT (r >= 0.11 AND r < 0.15) AND n_totem IS NULL AND t_totem <= adesso THEN
            n_totem := to_char(t_totem, 'HH24:MI');
            n_station := e.st;
          END IF;
          IF n_in IS NOT NULL AND n_out IS NULL AND t_out <= adesso THEN n_out := to_char(t_out, 'HH24:MI'); END IF;
          CONTINUE WHEN n_in IS NULL AND NOT esiste;
          CONTINUE WHEN esiste AND (n_in, n_out, n_totem, n_station) IS NOT DISTINCT FROM (o_in, o_out, o_totem, o_station);
          INSERT INTO attendance (employee_id, date, turnstile_in, turnstile_out, totem_in, totem_station)
          VALUES (e.id, data_txt, n_in, n_out, n_totem, n_station)
          ON CONFLICT (employee_id, date) DO UPDATE SET turnstile_in = excluded.turnstile_in, turnstile_out = excluded.turnstile_out,
            totem_in = excluded.totem_in, totem_station = excluded.totem_station;
          INSERT INTO simulated_attendance (key) VALUES (k) ON CONFLICT DO NOTHING;
          cambiate := cambiate + 1;
        END LOOP;
      END LOOP;
    END LOOP;
    RETURN cambiate;
  END
  $ws_sim$;

  -- Attiva o disattiva la registrazione automatica ogni 10 minuti (pg_cron, disponibile su Supabase).
  CREATE OR REPLACE FUNCTION workshift.imposta_simulazione(attiva BOOLEAN) RETURNS TEXT
  LANGUAGE plpgsql AS $ws_cron$
  BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_available_extensions WHERE name = 'pg_cron') THEN
      RETURN 'pg_cron non disponibile';
    END IF;
    IF attiva THEN
      EXECUTE 'CREATE EXTENSION IF NOT EXISTS pg_cron WITH SCHEMA pg_catalog';
      EXECUTE $q$SELECT cron.schedule('workshift-timbrature', '*/10 * * * *', 'SELECT workshift.simula_timbrature()')$q$;
      RETURN 'attiva (ogni 10 minuti)';
    END IF;
    IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
      EXECUTE $q$SELECT cron.unschedule(jobid) FROM cron.job WHERE jobname = 'workshift-timbrature'$q$;
    END IF;
    RETURN 'disattivata';
  END
  $ws_cron$;
  REVOKE ALL ON ALL FUNCTIONS IN SCHEMA workshift FROM PUBLIC;

  -- su Supabase i ruoli dell'API pubblica non vedono il registro
  DO $ws_grant$
  BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
      EXECUTE 'REVOKE ALL ON registro_giornaliero FROM anon, authenticated';
    END IF;
  END
  $ws_grant$;
  `,
  // v3 — catalogo dei ruoli di sicurezza (antincendio, primo soccorso, carrellista…) gestito dall'HR
  `
  CREATE TABLE safety_roles (
    name       TEXT PRIMARY KEY,
    sort_order INTEGER NOT NULL DEFAULT 0
  );
  INSERT INTO safety_roles (name, sort_order) VALUES
    ('Antincendio', 1), ('Primo Soccorso', 2), ('Carrellista', 3), ('PES/PAV', 4), ('Lavori Quota', 5),
    ('Gruista', 6), ('Saldatore EN 9606', 7), ('Preposto', 8), ('RLS', 9)
    ON CONFLICT (name) DO NOTHING;
  ALTER TABLE safety_roles ENABLE ROW LEVEL SECURITY;
  `,
  // v4 — catalogo delle mansioni con la gerarchia (chi gestisce i permessi di chi), gestito dall'HR
  `
  CREATE TABLE job_roles (
    name       TEXT PRIMARY KEY,
    manager    TEXT,
    sort_order INTEGER NOT NULL DEFAULT 0
  );
  INSERT INTO job_roles (name, manager, sort_order) VALUES
    ('Caporeparto Presse HF+Taglio', 'Responsabile Produzione', 1),
    ('Caporeparto Laser Cut+Shot', 'Responsabile Produzione', 2),
    ('Caporeparto Welding Machine', 'Responsabile Produzione', 3),
    ('Caporeparto Qualità', 'Manager di Qualità', 4),
    ('Responsabile Manutenzione', 'Manager di Plant', 5),
    ('Responsabile Produzione', 'Manager di Plant', 6),
    ('Programmatore Produzione', 'Responsabile Produzione', 7),
    ('Manager di Qualità', 'Manager di Plant', 8),
    ('Manager di Plant', NULL, 9),
    ('Manager di Progetto', 'Manager di Plant', 10),
    ('Manager di Logistica', 'Manager di Plant', 11),
    ('Manutentore', 'Responsabile Manutenzione', 12),
    ('Lavoratore addetto alle Presse HF+Taglio', 'Caporeparto Presse HF+Taglio', 13),
    ('Lavoratore addetto Laser Cut+Shot', 'Caporeparto Laser Cut+Shot', 14),
    ('Lavoratore addetto Welding Machine', 'Caporeparto Welding Machine', 15),
    ('Impiegato Ufficio', 'Manager di Plant', 16),
    ('Carrellista/magazziniere', 'Manager di Logistica', 17),
    ('Carrellista di linea produttiva', 'Responsabile Produzione', 18)
    ON CONFLICT (name) DO NOTHING;
  ALTER TABLE job_roles ENABLE ROW LEVEL SECURITY;
  `,
  // v5 — ruolo Manager (Plant, Quality, Production, Logistics, Project): vede tutto in sola lettura.
  // Si può eseguire più volte (server e integrazione GitHub di Supabase): sostituisce il vincolo sui ruoli.
  `
  DO $$
  DECLARE c record;
  BEGIN
    FOR c IN SELECT conname FROM pg_constraint
      WHERE conrelid = 'users'::regclass AND contype = 'c'
        AND pg_get_constraintdef(oid) LIKE '%''HR''%' AND conname <> 'users_role_check_v5'
    LOOP
      EXECUTE format('ALTER TABLE users DROP CONSTRAINT %I', c.conname);
    END LOOP;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'users'::regclass AND conname = 'users_role_check_v5') THEN
      ALTER TABLE users ADD CONSTRAINT users_role_check_v5 CHECK (role IN ('DIPENDENTE','CAPOREPARTO','CAPOTURNO','HR','MANAGER'));
    END IF;
  END $$;
  `,
  // v6 — versione ufficiale: ruolo IT e dispositivi delle timbrature (macchine con totem, tornelli).
  // Si può eseguire più volte (server e integrazione GitHub di Supabase).
  `
  DO $$
  DECLARE c record;
  BEGIN
    FOR c IN SELECT conname FROM pg_constraint
      WHERE conrelid = 'users'::regclass AND contype = 'c'
        AND pg_get_constraintdef(oid) LIKE '%''HR''%' AND conname <> 'users_role_check_v6'
    LOOP
      EXECUTE format('ALTER TABLE users DROP CONSTRAINT %I', c.conname);
    END LOOP;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = 'users'::regclass AND conname = 'users_role_check_v6') THEN
      ALTER TABLE users ADD CONSTRAINT users_role_check_v6 CHECK (role IN ('DIPENDENTE','CAPOREPARTO','CAPOTURNO','HR','MANAGER','IT'));
    END IF;
  END $$;
  CREATE TABLE IF NOT EXISTS devices (
    id         TEXT PRIMARY KEY,
    kind       TEXT NOT NULL CHECK (kind IN ('MACCHINA','TORNELLO')),
    code       TEXT NOT NULL,
    name       TEXT NOT NULL DEFAULT '',
    department TEXT REFERENCES departments(id) ON DELETE CASCADE,
    totem      TEXT,
    direction  TEXT CHECK (direction IN ('INGRESSO','USCITA','INGRESSO_USCITA')),
    active     INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL,
    CHECK (kind <> 'MACCHINA' OR (department IS NOT NULL AND totem IS NOT NULL)),
    CHECK (kind <> 'TORNELLO' OR direction IS NOT NULL)
  );
  CREATE UNIQUE INDEX IF NOT EXISTS idx_devices_code ON devices (lower(code));
  CREATE UNIQUE INDEX IF NOT EXISTS idx_devices_totem ON devices (lower(totem)) WHERE totem IS NOT NULL;
  ALTER TABLE devices ENABLE ROW LEVEL SECURITY;
  `,
  // v7 — pubblicazione sugli store: codice aziendale e richieste di registrazione da approvare.
  // Si può eseguire più volte (server e integrazione GitHub di Supabase).
  `
  CREATE TABLE IF NOT EXISTS settings (
    key   TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS registration_requests (
    id            TEXT PRIMARY KEY,
    first_name    TEXT NOT NULL,
    last_name     TEXT NOT NULL,
    phone         TEXT NOT NULL,
    email         TEXT NOT NULL,
    department    TEXT NOT NULL REFERENCES departments(id) ON DELETE CASCADE,
    password_hash TEXT NOT NULL,
    created_at    TEXT NOT NULL
  );
  CREATE UNIQUE INDEX IF NOT EXISTS idx_registration_email ON registration_requests (lower(email));
  CREATE UNIQUE INDEX IF NOT EXISTS idx_registration_phone ON registration_requests (phone);
  ALTER TABLE settings ENABLE ROW LEVEL SECURITY;
  ALTER TABLE registration_requests ENABLE ROW LEVEL SECURITY;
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

const toDevice = (r: Row): Device => ({
  id: String(r.id),
  kind: String(r.kind) as Device['kind'],
  code: String(r.code),
  name: String(r.name ?? ''),
  department: str(r.department) as Device['department'],
  totem: str(r.totem),
  direction: str(r.direction) as Device['direction'],
  active: Number(r.active) === 1,
  createdAt: String(r.created_at),
});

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

  // -------------------------------------------------------------------------
  // Dispositivi delle timbrature (codificati dall'IT)
  // -------------------------------------------------------------------------
  devices: async (db: Db) => (await db.all('SELECT * FROM devices ORDER BY kind, department, code')).map(toDevice),
  device: (db: Db, id: string) => one(db.get('SELECT * FROM devices WHERE id = ?', id), toDevice),
  insertDevice: (db: Db, d: Device) =>
    db.run(
      'INSERT INTO devices (id, kind, code, name, department, totem, direction, active, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
      d.id, d.kind, d.code, d.name, d.department ?? null, d.totem ?? null, d.direction ?? null, d.active ? 1 : 0, d.createdAt,
    ),
  updateDevice: (db: Db, d: Device) =>
    db.run(
      'UPDATE devices SET code = ?, name = ?, department = ?, totem = ?, direction = ?, active = ? WHERE id = ?',
      d.code, d.name, d.department ?? null, d.totem ?? null, d.direction ?? null, d.active ? 1 : 0, d.id,
    ),
  deleteDevice: (db: Db, id: string) => db.run('DELETE FROM devices WHERE id = ?', id),

  // -------------------------------------------------------------------------
  // Impostazioni (codice aziendale) e richieste di registrazione da approvare
  // -------------------------------------------------------------------------
  setting: async (db: Db, key: string) => (await db.get<{ value: string }>('SELECT value FROM settings WHERE key = ?', key))?.value,
  setSetting: (db: Db, key: string, value: string) =>
    db.run('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value', key, value),
  registrationRequests: async (db: Db) => (await db.all('SELECT * FROM registration_requests ORDER BY created_at')).map(toRegistrationRequest),
  /** Con l'hash della password: serve solo all'approvazione e all'accesso di chi è in attesa */
  registrationRequestRecord: (db: Db, id: string) => one(db.get('SELECT * FROM registration_requests WHERE id = ?', id), toRegistrationRecord),
  registrationRequestByEmail: (db: Db, email: string) =>
    one(db.get('SELECT * FROM registration_requests WHERE lower(email) = lower(?)', email), toRegistrationRecord),
  insertRegistrationRequest: (db: Db, r: RegistrationRecord) =>
    db.run(
      'INSERT INTO registration_requests (id, first_name, last_name, phone, email, department, password_hash, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
      r.id, r.firstName, r.lastName, r.phone, r.email, r.department, r.passwordHash, r.createdAt,
    ),
  deleteRegistrationRequest: (db: Db, id: string) => db.run('DELETE FROM registration_requests WHERE id = ?', id),
  /** Le postazioni del reparto sono le sue macchine attive codificate dall'IT */
  setDepartmentStations: (db: Db, id: string, stations: string[]) => db.run('UPDATE departments SET stations = ? WHERE id = ?', JSON.stringify(stations), id),

  /**
   * Versione ufficiale vergine: cancella account, personale, richieste, presenze, turni, timbrature,
   * notifiche, registro e dispositivi. Restano i reparti (senza postazioni né caporeparto) e i cataloghi
   * di mansioni e ruoli di sicurezza.
   */
  resetToVirgin: (db: Db) =>
    db.exec(`DELETE FROM notifications; DELETE FROM biometric_credentials; DELETE FROM sessions; DELETE FROM users; DELETE FROM scans;
             DELETE FROM overtime_decisions; DELETE FROM shifts; DELETE FROM attendance; DELETE FROM justifications;
             DELETE FROM leave_requests; DELETE FROM employees; DELETE FROM simulated_attendance; DELETE FROM audit_log; DELETE FROM devices;
             DELETE FROM registration_requests; DELETE FROM settings;
             UPDATE departments SET stations = '[]', lead = '${LEAD_TO_APPOINT}';`),

  wipe: (db: Db) =>
    db.exec(`DELETE FROM registration_requests; DELETE FROM settings; DELETE FROM devices; DELETE FROM notifications; DELETE FROM biometric_credentials; DELETE FROM sessions; DELETE FROM users; DELETE FROM scans; DELETE FROM overtime_decisions; DELETE FROM shifts;
             DELETE FROM attendance; DELETE FROM justifications; DELETE FROM leave_requests; DELETE FROM employees;
             DELETE FROM departments; DELETE FROM simulated_attendance; DELETE FROM safety_roles; DELETE FROM job_roles;`),

  simulatedKeys: async (db: Db) => new Set((await db.all<{ key: string }>('SELECT key FROM simulated_attendance')).map((r) => r.key)),
  addSimulatedKey: (db: Db, key: string) => db.run('INSERT INTO simulated_attendance (key) VALUES (?) ON CONFLICT DO NOTHING', key),

  // -------------------------------------------------------------------------
  // Utenti e sessioni
  // -------------------------------------------------------------------------
  users: async (db: Db) => (await db.all('SELECT * FROM users ORDER BY role, username')).map(toUser),
  user: (db: Db, id: string) => one(db.get('SELECT * FROM users WHERE id = ?', id), toUser),
  /** Nome utente senza distinzione tra maiuscole e minuscole */
  userByUsername: (db: Db, username: string) => one(db.get('SELECT * FROM users WHERE lower(username) = lower(?)', username), toUser),
  /** Accesso con nome utente (matricola) oppure con l'email, se appartiene a un solo account */
  userByLogin: async (db: Db, login: string): Promise<UserRecord | undefined> => {
    const byName = await repo.userByUsername(db, login);
    if (byName || !login.includes('@')) return byName;
    const byEmail = await repo.usersByEmail(db, login);
    return byEmail.length === 1 ? byEmail[0] : undefined;
  },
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
  /** Mansioni previste nel reparto (gestite dall'HR) */
  setDepartmentRoles: (db: Db, id: string, roles: string[]) => db.run('UPDATE departments SET roles = ? WHERE id = ?', JSON.stringify(roles), id),
  /** Account con questa email (il confronto ignora maiuscole e minuscole) */
  usersByEmail: async (db: Db, email: string) => (await db.all('SELECT * FROM users WHERE lower(email) = lower(?)', email)).map(toUser),

  // -------------------------------------------------------------------------
  // Ruoli di sicurezza (antincendio, primo soccorso, carrellista…)
  // -------------------------------------------------------------------------
  safetyRoles: async (db: Db) => (await db.all<{ name: string }>('SELECT name FROM safety_roles ORDER BY sort_order, name')).map((r) => String(r.name)),
  addSafetyRole: (db: Db, name: string) =>
    db.run('INSERT INTO safety_roles (name, sort_order) VALUES (?, (SELECT COALESCE(MAX(sort_order), 0) + 1 FROM safety_roles))', name),
  deleteSafetyRole: (db: Db, name: string) => db.run('DELETE FROM safety_roles WHERE name = ?', name),

  // -------------------------------------------------------------------------
  // Mansioni e gerarchia (chi gestisce i permessi di chi)
  // -------------------------------------------------------------------------
  jobRoles: async (db: Db): Promise<JobRole[]> =>
    (await db.all<{ name: string; manager: string | null }>('SELECT name, manager FROM job_roles ORDER BY sort_order, name')).map((r) =>
      r.manager ? { name: String(r.name), manager: String(r.manager) } : { name: String(r.name) },
    ),
  addJobRole: (db: Db, name: string, manager?: string) =>
    db.run('INSERT INTO job_roles (name, manager, sort_order) VALUES (?, ?, (SELECT COALESCE(MAX(sort_order), 0) + 1 FROM job_roles))', name, manager ?? null),
  setJobRoleManager: (db: Db, name: string, manager?: string) => db.run('UPDATE job_roles SET manager = ? WHERE name = ?', manager ?? null, name),
  /** Le mansioni che dipendevano da quella eliminata passano al suo responsabile */
  deleteJobRole: async (db: Db, name: string, manager?: string) => {
    await db.run('UPDATE job_roles SET manager = ? WHERE manager = ?', manager ?? null, name);
    await db.run('DELETE FROM job_roles WHERE name = ?', name);
  },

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

export const COMPANY_CODE_KEY = 'company_code';

/** Richiesta di registrazione con l'hash della password (non esce mai dal server) */
export interface RegistrationRecord extends RegistrationRequest {
  passwordHash: string;
}
function toRegistrationRequest(r: Record<string, unknown>): RegistrationRequest {
  return {
    id: String(r.id),
    firstName: String(r.first_name),
    lastName: String(r.last_name),
    phone: String(r.phone),
    email: String(r.email),
    department: String(r.department) as RegistrationRequest['department'],
    createdAt: String(r.created_at),
  };
}
const toRegistrationRecord = (r: Record<string, unknown>): RegistrationRecord => ({ ...toRegistrationRequest(r), passwordHash: String(r.password_hash) });

/** Snapshot completo dello stato (dataset di un singolo stabilimento: poche centinaia di righe) */
export async function loadState(db: Db): Promise<AppData> {
  const [departments, employees, requests, justifications, attendance, shifts, overtimeDecisions, scans, safetyRoles, jobRoles, devices, registrationRequests, companyCode] = await Promise.all([
    repo.departments(db),
    repo.employees(db),
    repo.requests(db),
    repo.justifications(db),
    repo.attendance(db),
    repo.shifts(db),
    repo.overtimeDecisions(db),
    repo.scans(db),
    repo.safetyRoles(db),
    repo.jobRoles(db),
    repo.devices(db),
    repo.registrationRequests(db),
    repo.setting(db, COMPANY_CODE_KEY),
  ]);
  return { departments, employees, requests, justifications, attendance, shifts, overtimeDecisions, scans, safetyRoles, jobRoles, devices, registrationRequests, companyCode };
}

/** Popola il database con i dati demo (sostituendo quelli esistenti, account compresi) */
export async function seedDatabase(db: Db, seed: SeedData): Promise<void> {
  await db.transaction(async () => {
    await repo.wipe(db);
    for (const [i, d] of seed.departments.entries()) await repo.insertDepartment(db, d, i);
    for (const name of CERTIFICATIONS) await repo.addSafetyRole(db, name);
    for (const r of JOB_ROLE_CATALOG) await repo.addJobRole(db, r.name, r.manager);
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
