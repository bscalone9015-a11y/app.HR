-- WorkShift Pro — schema PostgreSQL per Supabase (generato da PG_MIGRATIONS in server/db.ts con "npm run db:sql").
-- Non modificare a mano: si può eseguire più volte, crea solo ciò che manca.
-- Versione 1

CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL);
ALTER TABLE schema_migrations ENABLE ROW LEVEL SECURITY;

CREATE TABLE IF NOT EXISTS departments (
  id         TEXT PRIMARY KEY,
  lead       TEXT NOT NULL,
  roles      TEXT NOT NULL DEFAULT '[]',
  stations   TEXT NOT NULL DEFAULT '[]',
  sort_order INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS employees (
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
CREATE INDEX IF NOT EXISTS idx_employees_department ON employees(department);
CREATE TABLE IF NOT EXISTS leave_requests (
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
CREATE INDEX IF NOT EXISTS idx_requests_department ON leave_requests(department, status);
CREATE INDEX IF NOT EXISTS idx_requests_employee ON leave_requests(employee_id);
CREATE INDEX IF NOT EXISTS idx_requests_dates ON leave_requests(start_date, end_date);
CREATE TABLE IF NOT EXISTS justifications (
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
CREATE TABLE IF NOT EXISTS attendance (
  employee_id   TEXT NOT NULL REFERENCES employees(id),
  date          TEXT NOT NULL,
  turnstile_in  TEXT,
  turnstile_out TEXT,
  totem_in      TEXT,
  totem_station TEXT,
  justified     INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (employee_id, date)
);
CREATE TABLE IF NOT EXISTS shifts (
  employee_id TEXT NOT NULL REFERENCES employees(id),
  day         TEXT NOT NULL CHECK (day IN ('Lun','Mar','Mer','Gio','Ven','Sab','Dom')),
  code        TEXT NOT NULL CHECK (code IN ('M','P','N','G','R','F')),
  PRIMARY KEY (employee_id, day)
);
CREATE TABLE IF NOT EXISTS overtime_decisions (
  key        TEXT PRIMARY KEY,
  status     TEXT NOT NULL CHECK (status IN ('In attesa','Approvato','Rifiutato')),
  hours      DOUBLE PRECISION NOT NULL DEFAULT 0,
  decided_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS scans (
  seq         BIGINT GENERATED ALWAYS AS IDENTITY,
  id          TEXT PRIMARY KEY,
  employee_id TEXT NOT NULL REFERENCES employees(id),
  target      TEXT NOT NULL CHECK (target IN ('TORNELLO','TOTEM')),
  station     TEXT NOT NULL,
  at          TEXT NOT NULL,
  token       TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_scans_at ON scans(at DESC);
CREATE TABLE IF NOT EXISTS audit_log (
  id      BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  at      TEXT NOT NULL,
  action  TEXT NOT NULL,
  detail  TEXT NOT NULL DEFAULT '{}',
  user_id TEXT
);
CREATE TABLE IF NOT EXISTS users (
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
CREATE UNIQUE INDEX IF NOT EXISTS idx_users_username ON users (lower(username));
CREATE UNIQUE INDEX IF NOT EXISTS idx_users_employee ON users(employee_id) WHERE employee_id IS NOT NULL;
CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);
CREATE TABLE IF NOT EXISTS notifications (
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
CREATE INDEX IF NOT EXISTS idx_notifications_employee ON notifications(employee_id, created_at DESC);
CREATE TABLE IF NOT EXISTS biometric_credentials (
  id           TEXT PRIMARY KEY,
  user_id      TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  public_key   TEXT NOT NULL,
  sign_count   INTEGER NOT NULL DEFAULT 0,
  label        TEXT NOT NULL DEFAULT '',
  created_at   TEXT NOT NULL,
  last_used_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_biometric_user ON biometric_credentials(user_id);
CREATE TABLE IF NOT EXISTS simulated_attendance (key TEXT PRIMARY KEY);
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

INSERT INTO schema_migrations (version, applied_at) VALUES (1, to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')) ON CONFLICT (version) DO NOTHING;
