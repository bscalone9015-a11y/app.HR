// ---------------------------------------------------------------------------
// Solo test: PostgreSQL in memoria (PGlite) con lo stesso motore usato per Supabase.
// Così la suite dei test verifica schema e query PostgreSQL senza un server esterno.
// ---------------------------------------------------------------------------
import { PGlite } from '@electric-sql/pglite';
import type { Db } from './db';
import { createPgDb, migratePg, type PgConnection } from './pg';

export async function openPglite(): Promise<Db & { reset(): Promise<void> }> {
  // BIGINT (COUNT, seq) come numero, come con node-postgres
  const pg = new PGlite({ parsers: { 20: (v: string) => Number(v) } });
  const conn: PgConnection = {
    query: async (sql, params) => {
      const r = await pg.query<Record<string, unknown>>(sql, params);
      return { rows: r.rows, changes: r.affectedRows ?? 0 };
    },
    exec: async (sql) => {
      await pg.exec(sql);
    },
  };
  const db = createPgDb({ single: true, pooled: conn, connect: async () => ({ ...conn, release() {} }), end: () => pg.close() });
  await migratePg(db);
  return Object.assign(db, {
    /** Database vuoto con lo schema appena creato (ogni test riparte da zero) */
    async reset() {
      await db.exec('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
      await migratePg(db);
    },
  });
}
