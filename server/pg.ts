// ---------------------------------------------------------------------------
// Motore PostgreSQL (Supabase) dell'interfaccia Db.
// - query con i parametri `?` del repository convertiti in $1, $2, …
// - transazioni una alla volta (come SQLite), anche tra più istanze del server (advisory lock):
//   le regole automatiche (soglia 10%, saldi) leggono e scrivono senza sovrapposizioni
// - dentro una transazione ogni query usa la stessa connessione (AsyncLocalStorage)
// - schema applicato all'avvio da PG_MIGRATIONS (tabella schema_migrations)
// ---------------------------------------------------------------------------
import { AsyncLocalStorage } from 'node:async_hooks';
import { readFileSync } from 'node:fs';
import pg from 'pg';
import { PG_MIGRATIONS, type Db } from './db';

/** Connessione minima: node-postgres (Supabase) o PGlite (PostgreSQL in memoria per i test) */
export interface PgConnection {
  query(sql: string, params: unknown[]): Promise<{ rows: Record<string, unknown>[]; changes: number }>;
  exec(sql: string): Promise<void>;
}
export interface PgDriver {
  /** Connessione riservata a una transazione */
  connect(): Promise<PgConnection & { release(): void }>;
  /** Query fuori transazione (dal pool) */
  pooled: PgConnection;
  /** Una sola connessione condivisa (PGlite): anche le letture aspettano le transazioni */
  single: boolean;
  end(): Promise<void>;
}

/** Chiave dell'advisory lock che serializza le transazioni dell'app */
const TX_LOCK = 727_274_001;

/** `?` → `$n`, saltando il testo tra apici */
export function toPgParams(sql: string): string {
  let n = 0;
  let quoted = false;
  let out = '';
  for (const ch of sql) {
    if (ch === "'") quoted = !quoted;
    out += ch === '?' && !quoted ? `$${++n}` : ch;
  }
  return out;
}

const args = (params: unknown[]) => params.map((p) => (p === undefined ? null : typeof p === 'boolean' ? (p ? 1 : 0) : p));

export function createPgDb(driver: PgDriver): Db {
  const tx = new AsyncLocalStorage<PgConnection>();
  // coda delle transazioni di questo processo (l'advisory lock copre le altre istanze)
  let queue: Promise<unknown> = Promise.resolve();
  const exclusive = <T>(fn: () => Promise<T>): Promise<T> => {
    const run = queue.then(fn, fn);
    queue = run.catch(() => undefined);
    return run;
  };
  const conn = <T>(fn: (c: PgConnection) => Promise<T>): Promise<T> => {
    const inside = tx.getStore();
    if (inside) return fn(inside);
    return driver.single ? exclusive(() => fn(driver.pooled)) : fn(driver.pooled);
  };
  const query = (sql: string, params: unknown[]) => conn((c) => c.query(toPgParams(sql), args(params)));

  return {
    dialect: 'postgres',
    all: async <T>(sql: string, ...params: unknown[]) => (await query(sql, params)).rows as T[],
    get: async <T>(sql: string, ...params: unknown[]) => (await query(sql, params)).rows[0] as T | undefined,
    run: async (sql: string, ...params: unknown[]) => (await query(sql, params)).changes,
    exec: (sql: string) => conn((c) => c.exec(sql)),
    transaction<T>(fn: () => Promise<T>): Promise<T> {
      if (tx.getStore()) return fn();
      return exclusive(async () => {
        const c = await driver.connect();
        try {
          await c.exec('BEGIN');
          await c.query('SELECT pg_advisory_xact_lock($1)', [TX_LOCK]);
          const out = await tx.run(c, fn);
          await c.exec('COMMIT');
          return out;
        } catch (err) {
          await c.exec('ROLLBACK').catch(() => undefined);
          throw err;
        } finally {
          c.release();
        }
      });
    },
    close: () => driver.end(),
  };
}

/** Applica le voci di PG_MIGRATIONS non ancora registrate. Restituisce la versione dello schema. */
export async function migratePg(db: Db): Promise<number> {
  await db.exec('CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL)');
  await db.exec('ALTER TABLE schema_migrations ENABLE ROW LEVEL SECURITY');
  return db.transaction(async () => {
    const row = await db.get<{ v: unknown }>('SELECT MAX(version) AS v FROM schema_migrations');
    const from = Number(row?.v ?? 0);
    for (let v = from; v < PG_MIGRATIONS.length; v++) {
      await db.exec(PG_MIGRATIONS[v] as string);
      await db.run('INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)', v + 1, new Date().toISOString());
    }
    return PG_MIGRATIONS.length;
  });
}

// ------------------------------------------------------------------ node-postgres (Supabase)
// COUNT(*) e le colonne BIGINT arrivano come testo: qui diventano numeri (valori piccoli)
pg.types.setTypeParser(pg.types.builtins.INT8, (v) => Number(v));

const isLocal = (host: string) => ['localhost', '127.0.0.1', '::1', '[::1]'].includes(host);

/**
 * Opzioni SSL. Supabase richiede connessioni cifrate: con DATABASE_CA_CERT (certificato scaricato
 * da Supabase → Database Settings → SSL) il server ne verifica anche l'identità.
 */
function sslFor(url: URL, caPath = process.env.DATABASE_CA_CERT): pg.PoolConfig['ssl'] {
  if (isLocal(url.hostname) && url.searchParams.get('sslmode') !== 'require') return false;
  if (caPath) return { ca: readFileSync(caPath, 'utf8'), rejectUnauthorized: true };
  return { rejectUnauthorized: false };
}

/**
 * Legge DATABASE_URL accettando anche password con simboli (? # / @ % …) scritte così come sono:
 * la password viene codificata prima di interpretare l'indirizzo. Una password già codificata resta uguale.
 */
export function parseDbUrl(connectionString: string): URL {
  const m = /^([a-z][a-z0-9+.-]*:\/\/)([^:/@]*):(.*)@([^@]*)$/i.exec(connectionString.trim());
  if (!m) return new URL(connectionString.trim());
  const [, scheme = '', user = '', password = '', rest = ''] = m;
  let plain = password;
  try {
    plain = decodeURIComponent(password);
  } catch {
    // contiene un % che non è una codifica: la password è scritta in chiaro
  }
  return new URL(`${scheme}${user}:${encodeURIComponent(plain)}@${rest}`);
}

/** Apre il database Supabase indicato da DATABASE_URL e applica lo schema */
export async function openPostgres(connectionString: string, opts: { max?: number } = {}): Promise<Db> {
  const url = parseDbUrl(connectionString);
  const ssl = sslFor(url);
  // l'SSL lo decidono le opzioni qui sopra, non i parametri della stringa
  for (const k of ['sslmode', 'sslrootcert', 'sslcert', 'sslkey']) url.searchParams.delete(k);
  const pool = new pg.Pool({ connectionString: url.toString(), ssl, max: opts.max ?? 5, idleTimeoutMillis: 30_000, connectionTimeoutMillis: 15_000 });
  pool.on('error', (err) => console.error('[db] connessione PostgreSQL:', err.message));
  const wrap = (c: pg.Pool | pg.PoolClient): PgConnection => ({
    query: async (sql, params) => {
      const r = await c.query(sql, params);
      return { rows: r.rows, changes: r.rowCount ?? 0 };
    },
    exec: async (sql) => {
      await c.query(sql);
    },
  });
  const db = createPgDb({
    single: false,
    pooled: wrap(pool),
    connect: async () => {
      const client = await pool.connect();
      return { ...wrap(client), release: () => client.release() };
    },
    end: () => pool.end(),
  });
  await migratePg(db);
  return db;
}

/** Descrizione della connessione senza credenziali, per i log */
export function describeUrl(connectionString: string): string {
  try {
    const u = parseDbUrl(connectionString);
    return `postgres://${u.username ? `${decodeURIComponent(u.username)}@` : ''}${u.hostname}:${u.port || 5432}${u.pathname}`;
  } catch {
    return 'postgres (indirizzo non valido)';
  }
}
