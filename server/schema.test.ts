// Gli schemi SQLite (MIGRATIONS) e PostgreSQL (PG_MIGRATIONS) devono restare uguali:
// una nuova migrazione va scritta per entrambi i motori.
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { describe, expect, it } from 'vitest';
import { buildSeed } from '../src/domain/seed';
import { addDays } from '../src/lib/dates';
import { openDatabase, PG_MIGRATIONS, seedDatabase, type Db } from './db';
import { createPgDb, describeUrl, migratePg, parseDbUrl, toPgParams, type PgConnection } from './pg';
import { openPglite } from './pglite';
import { supabaseMigrationFiles } from './supabase-sql';

/** PGlite senza schema, per applicare a mano i file SQL di Supabase */
async function rawPglite(): Promise<{ pg: PGlite; db: Db }> {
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
  return { pg, db };
}

/** Tabelle, viste e colonne dello schema public (senza seq e schema_migrations) */
async function pgColumns(db: Db): Promise<Record<string, string[]>> {
  const cols = await db.all<{ table_name: string; column_name: string }>(
    "SELECT table_name, column_name FROM information_schema.columns WHERE table_schema = 'public' AND table_name <> 'schema_migrations'",
  );
  const out: Record<string, string[]> = {};
  for (const c of cols) if (c.column_name !== 'seq') (out[c.table_name] ??= []).push(c.column_name);
  for (const k of Object.keys(out)) out[k]!.sort();
  return out;
}

describe('schema dei database', { timeout: 120_000 }, () => {
  it('SQLite e PostgreSQL hanno le stesse tabelle, viste e colonne', async () => {
    const lite = openDatabase(':memory:');
    const pg = await openPglite();
    try {
      const liteTables = await lite.all<{ name: string }>("SELECT name FROM sqlite_master WHERE type IN ('table', 'view') AND name NOT LIKE 'sqlite_%' ORDER BY name");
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

  it('i file SQL di supabase/migrations sono aggiornati (npm run db:sql)', () => {
    for (const f of supabaseMigrationFiles()) {
      const disk = readFileSync(new URL(`../supabase/migrations/${f.name}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
      expect(disk, f.name).toBe(f.sql);
    }
  });

  it('i file SQL di Supabase creano lo stesso schema del server, si possono ripetere e il server li riconosce', async () => {
    const files = supabaseMigrationFiles();
    const ref = await openPglite();
    const { pg, db } = await rawPglite();
    try {
      for (let round = 0; round < 2; round++) for (const f of files) await pg.exec(f.sql);
      expect(await pgColumns(db)).toEqual(await pgColumns(ref));
      expect(await migratePg(db)).toBe(PG_MIGRATIONS.length);
      const versions = await db.all<{ version: number }>('SELECT version FROM schema_migrations ORDER BY version');
      expect(versions.map((v) => v.version)).toEqual(PG_MIGRATIONS.map((_, i) => i + 1));
      // su un database già preparato dal server i file non cambiano niente e non danno errori
      for (const f of files) await ref.exec(f.sql);
    } finally {
      await ref.close();
      await db.close();
    }
  });

  it('PostgreSQL: il database registra da solo le timbrature di ogni lavoratore in turno (simula_timbrature)', async () => {
    const db = await openPglite();
    try {
      const today = '2026-12-14'; // lunedì
      await seedDatabase(db, buildSeed(today));
      const before = await db.all<{ employee_id: string; date: string; turnstile_in: string | null }>("SELECT employee_id, date, turnstile_in FROM attendance WHERE employee_id = 'emp-89421'");
      // martedì alle 15:00: tutto lunedì e il turno del mattino di oggi
      const n1 = (await db.get<{ n: number }>("SELECT workshift.simula_timbrature('2026-12-15 15:00'::timestamp) AS n"))!.n;
      expect(n1).toBeGreaterThan(50);
      // stessa ora: niente da cambiare (non riscrive)
      expect((await db.get<{ n: number }>("SELECT workshift.simula_timbrature('2026-12-15 15:00'::timestamp) AS n"))!.n).toBe(0);
      // il lavoratore demo timbra solo dall'app
      expect(await db.all("SELECT employee_id, date, turnstile_in FROM attendance WHERE employee_id = 'emp-89421'")).toEqual(before);
      // turno M di martedì chiuso, turno P aperto (uscita alle 22)
      const tue = await db.all<{ code: string; aperte: number; chiuse: number }>(
        `SELECT s.code, COUNT(*) FILTER (WHERE a.turnstile_out IS NULL) AS aperte, COUNT(*) FILTER (WHERE a.turnstile_out IS NOT NULL) AS chiuse
         FROM attendance a JOIN shifts s ON s.employee_id = a.employee_id AND s.day = 'Mar' WHERE a.date = '2026-12-15' GROUP BY s.code ORDER BY s.code`,
      );
      const byCode = Object.fromEntries(tue.map((r) => [r.code, r]));
      expect(byCode.M?.aperte).toBe(0);
      expect(byCode.M?.chiuse).toBeGreaterThan(10);
      expect(byCode.P?.chiuse ?? 0).toBe(0);
      expect(byCode.P?.aperte).toBeGreaterThan(10);
      // nessuna timbratura per chi ha una richiesta approvata (malattia seed in Qualità)
      expect(await db.all("SELECT * FROM attendance WHERE employee_id = 'emp-89443' AND date >= '2026-12-14'")).toEqual([]);
      // più tardi si chiude anche il pomeriggio
      await db.get("SELECT workshift.simula_timbrature('2026-12-15 23:00'::timestamp) AS n");
      const open = await db.get<{ n: number }>(
        "SELECT COUNT(*) AS n FROM attendance a JOIN shifts s ON s.employee_id = a.employee_id AND s.day = 'Mar' WHERE a.date = '2026-12-15' AND s.code = 'P' AND a.turnstile_out IS NULL",
      );
      expect(open?.n).toBe(0);
      expect((await db.get<{ r: string }>('SELECT workshift.imposta_simulazione(true) AS r'))?.r).toBe('pg_cron non disponibile');
    } finally {
      await db.close();
    }
  });

  it('registro giornaliero: una riga per lavoratore e giorno, da 7 giorni fa a 60 giorni avanti, uguale nei due motori', async () => {
    const lite = openDatabase(':memory:');
    const pg = await openPglite();
    try {
      const today = (await pg.get<{ d: string }>("SELECT to_char((now() AT TIME ZONE 'Europe/Rome')::date, 'YYYY-MM-DD') AS d"))!.d;
      const liteToday = (await lite.get<{ d: string }>("SELECT date('now', 'localtime') AS d"))!.d;
      const seed = buildSeed(today);
      await seedDatabase(lite, seed);
      await seedDatabase(pg, seed);
      const employees = seed.employees.length;
      for (const db of [lite, pg]) {
        const n = await db.get<{ n: number; first: string; last: string }>('SELECT COUNT(*) AS n, MIN(data) AS first, MAX(data) AS last FROM registro_giornaliero');
        expect(Number(n?.n)).toBe(employees * 68);
      }
      const pgRange = await pg.get<{ first: string; last: string }>('SELECT MIN(data) AS first, MAX(data) AS last FROM registro_giornaliero');
      expect(pgRange).toEqual({ first: addDays(today, -7), last: addDays(today, 60) });
      // stessi stati nei due motori (quando i due orologi danno lo stesso giorno)
      if (liteToday === today) {
        const q = 'SELECT employee_id, data, giorno, turno, orario, richiesta, ingresso_tornello, ingresso_totem, uscita_tornello, stato FROM registro_giornaliero ORDER BY employee_id, data';
        expect(await lite.all(q)).toEqual(await pg.all(q));
      }
      const future = await pg.all<{ stato: string }>('SELECT DISTINCT stato FROM registro_giornaliero WHERE data > ?', addDays(today, 1));
      expect(future.map((r) => r.stato)).toContain('Programmato');
      const sick = await pg.get<{ stato: string; richiesta: string }>('SELECT stato, richiesta FROM registro_giornaliero WHERE employee_id = ? AND data = ?', 'emp-89443', today);
      expect(sick?.stato).toBe('Assente: Malattia');
      expect(sick?.richiesta).toBe('Malattia (Approvato)');
    } finally {
      await lite.close();
      await pg.close();
    }
  });
});
