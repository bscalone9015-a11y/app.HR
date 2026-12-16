-- WorkShift Pro — schema PostgreSQL per Supabase (generato da PG_MIGRATIONS in server/db.ts con "npm run db:sql").
-- Non modificare a mano: si può eseguire più volte, crea solo ciò che manca.
-- Versione 6

CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL);
ALTER TABLE schema_migrations ENABLE ROW LEVEL SECURITY;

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

INSERT INTO schema_migrations (version, applied_at) VALUES (6, to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')) ON CONFLICT (version) DO NOTHING;
