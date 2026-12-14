-- WorkShift Pro — schema PostgreSQL per Supabase (generato da PG_MIGRATIONS in server/db.ts con "npm run db:sql").
-- Non modificare a mano: si può eseguire più volte, crea solo ciò che manca.
-- Versione 3

CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL);
ALTER TABLE schema_migrations ENABLE ROW LEVEL SECURITY;

CREATE TABLE IF NOT EXISTS safety_roles (
  name       TEXT PRIMARY KEY,
  sort_order INTEGER NOT NULL DEFAULT 0
);
INSERT INTO safety_roles (name, sort_order) VALUES
  ('Antincendio', 1), ('Primo Soccorso', 2), ('Carrellista', 3), ('PES/PAV', 4), ('Lavori Quota', 5),
  ('Gruista', 6), ('Saldatore EN 9606', 7), ('Preposto', 8), ('RLS', 9)
  ON CONFLICT (name) DO NOTHING;
ALTER TABLE safety_roles ENABLE ROW LEVEL SECURITY;

INSERT INTO schema_migrations (version, applied_at) VALUES (3, to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')) ON CONFLICT (version) DO NOTHING;
