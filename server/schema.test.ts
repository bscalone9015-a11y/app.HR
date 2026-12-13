// Gli schemi SQLite (MIGRATIONS) e PostgreSQL (PG_MIGRATIONS) devono restare uguali:
// una nuova migrazione va scritta per entrambi i motori.
import { describe, expect, it } from 'vitest';
import { openDatabase } from './db';
import { describeUrl, parseDbUrl, toPgParams } from './pg';
import { openPglite } from './pglite';

describe('schema dei database', () => {
  it('SQLite e PostgreSQL hanno le stesse tabelle e colonne', async () => {
    const lite = openDatabase(':memory:');
    const pg = await openPglite();
    try {
      const liteTables = await lite.all<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name");
      const sqlite: Record<string, string[]> = {};
      for (const { name } of liteTables) sqlite[name] = (await lite.all<{ name: string }>(`SELECT name FROM pragma_table_info('${name}')`)).map((c) => c.name).sort();

      const cols = await pg.all<{ table_name: string; column_name: string }>(
        "SELECT table_name, column_name FROM information_schema.columns WHERE table_schema = 'public' AND table_name <> 'schema_migrations'",
      );
      const postgres: Record<string, string[]> = {};
      // seq: ordine di inserimento (in SQLite è il rowid implicito)
      for (const c of cols) if (c.column_name !== 'seq') (postgres[c.table_name] ??= []).push(c.column_name);
      for (const k of Object.keys(postgres)) postgres[k]!.sort();

      expect(postgres).toEqual(sqlite);
    } finally {
      await lite.close();
      await pg.close();
    }
  });

  it('PostgreSQL: Row Level Security attiva su tutte le tabelle (API pubblica di Supabase chiusa)', async () => {
    const pg = await openPglite();
    try {
      const open = await pg.all<{ relname: string }>("SELECT relname FROM pg_class WHERE relkind = 'r' AND relnamespace = 'public'::regnamespace AND NOT relrowsecurity");
      expect(open).toEqual([]);
    } finally {
      await pg.close();
    }
  });

  it('converte i parametri ? in $n senza toccare il testo tra apici', () => {
    expect(toPgParams("SELECT * FROM t WHERE a = ? AND b = '?' AND c LIKE ? ESCAPE '\\'")).toBe("SELECT * FROM t WHERE a = $1 AND b = '?' AND c LIKE $2 ESCAPE '\\'");
  });
  it('accetta in DATABASE_URL password con simboli, scritte in chiaro o già codificate', () => {
    const host = '@aws-0-eu-west-3.pooler.supabase.com:5432/postgres';
    for (const pw of ['Prova?123!', 'Prova%3F123!']) {
      const u = parseDbUrl(`postgresql://postgres.abc:${pw}${host}`);
      expect(decodeURIComponent(u.password)).toBe('Prova?123!');
      expect(u.hostname).toBe('aws-0-eu-west-3.pooler.supabase.com');
      expect(u.pathname).toBe('/postgres');
    }
    expect(decodeURIComponent(parseDbUrl('postgres://u:a@b#c/d%e' + host).password)).toBe('a@b#c/d%e');
    expect(describeUrl('postgresql://postgres.abc:Prova?123!' + host)).toBe('postgres://postgres.abc@aws-0-eu-west-3.pooler.supabase.com:5432/postgres');
  });
});
