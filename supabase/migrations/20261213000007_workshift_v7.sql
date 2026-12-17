-- WorkShift Pro — schema PostgreSQL per Supabase (generato da PG_MIGRATIONS in server/db.ts con "npm run db:sql").
-- Non modificare a mano: si può eseguire più volte, crea solo ciò che manca.
-- Versione 7

CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL);
ALTER TABLE schema_migrations ENABLE ROW LEVEL SECURITY;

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

INSERT INTO schema_migrations (version, applied_at) VALUES (7, to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')) ON CONFLICT (version) DO NOTHING;
