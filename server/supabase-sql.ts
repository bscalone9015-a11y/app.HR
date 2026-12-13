// File SQL per Supabase (cartella supabase/migrations), generati da PG_MIGRATIONS.
// Servono all'integrazione GitHub di Supabase e a chi vuole leggere o applicare lo schema a mano
// (SQL Editor). Ogni file si può eseguire più volte e anche su un database già preparato dal server:
// crea solo ciò che manca e registra la versione in schema_migrations, la stessa tabella usata dal server.
// Non si modificano a mano: `npm run db:sql` li rigenera (il test server/schema.test.ts li controlla).
import { PG_MIGRATIONS } from './db';

const HEADER = `-- WorkShift Pro — schema PostgreSQL per Supabase (generato da PG_MIGRATIONS in server/db.ts con "npm run db:sql").
-- Non modificare a mano: si può eseguire più volte, crea solo ciò che manca.`;

/** Rende ripetibili CREATE TABLE / CREATE INDEX (le altre istruzioni delle migrazioni lo sono già) */
export const idempotent = (sql: string): string =>
  sql
    .replace(/CREATE TABLE (?!IF NOT EXISTS)/g, 'CREATE TABLE IF NOT EXISTS ')
    .replace(/CREATE (UNIQUE )?INDEX (?!IF NOT EXISTS)/g, (_m, u: string | undefined) => `CREATE ${u ?? ''}INDEX IF NOT EXISTS `);

const dedent = (sql: string): string => {
  const lines = sql.replace(/^\n+|\s+$/g, '').split('\n');
  const pad = Math.min(...lines.filter((l) => l.trim()).map((l) => l.match(/^ */)?.[0].length ?? 0));
  return lines.map((l) => l.slice(pad)).join('\n');
};

export interface SqlFile {
  name: string;
  sql: string;
}

/** Un file per versione: supabase/migrations/20261213000001_workshift_v1.sql, … */
export function supabaseMigrationFiles(): SqlFile[] {
  return PG_MIGRATIONS.map((body, i) => {
    const v = i + 1;
    const sql = [
      HEADER,
      `-- Versione ${v}`,
      '',
      'CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL);',
      'ALTER TABLE schema_migrations ENABLE ROW LEVEL SECURITY;',
      '',
      dedent(idempotent(body)),
      '',
      `INSERT INTO schema_migrations (version, applied_at) VALUES (${v}, to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')) ON CONFLICT (version) DO NOTHING;`,
      '',
    ].join('\n');
    return { name: `20261213${String(v).padStart(6, '0')}_workshift_v${v}.sql`, sql };
  });
}
