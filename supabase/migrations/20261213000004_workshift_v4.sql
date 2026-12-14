-- WorkShift Pro — schema PostgreSQL per Supabase (generato da PG_MIGRATIONS in server/db.ts con "npm run db:sql").
-- Non modificare a mano: si può eseguire più volte, crea solo ciò che manca.
-- Versione 4

CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL);
ALTER TABLE schema_migrations ENABLE ROW LEVEL SECURITY;

CREATE TABLE IF NOT EXISTS job_roles (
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

INSERT INTO schema_migrations (version, applied_at) VALUES (4, to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')) ON CONFLICT (version) DO NOTHING;
