// ---------------------------------------------------------------------------
// Adattatore con la stessa API di node:sqlite (DatabaseSync) sopra sql.js,
// SQLite compilato in JavaScript: lo schema e le query del server restano identici.
// ---------------------------------------------------------------------------
import initSqlJs from 'sql.js/dist/sql-asm.js';
import type { Database, SqlJsStatic, SqlValue } from 'sql.js';

let SQL: SqlJsStatic | undefined;
export async function loadSqlite() {
  SQL ??= await initSqlJs();
}

const norm = (args: unknown[]): SqlValue[] =>
  args.map((a) => (a === undefined ? null : typeof a === 'boolean' ? (a ? 1 : 0) : (a as SqlValue)));

export class DatabaseSync {
  /** Byte da cui aprire il prossimo database (stato salvato nel browser) */
  static initialBytes: Uint8Array | undefined;
  private inner: Database;

  constructor(_path: string) {
    if (!SQL) throw new Error('sql.js non inizializzato');
    this.inner = new SQL.Database(DatabaseSync.initialBytes);
  }

  exec(sql: string) {
    this.inner.exec(sql);
  }

  prepare(sql: string) {
    const db = () => this.inner;
    const withStmt = <T>(args: unknown[], fn: (s: ReturnType<Database['prepare']>) => T): T => {
      const s = db().prepare(sql);
      try {
        s.bind(norm(args));
        return fn(s);
      } finally {
        s.free();
      }
    };
    return {
      run: (...args: unknown[]) => withStmt(args, (s) => (s.step(), { changes: db().getRowsModified(), lastInsertRowid: 0 })),
      get: (...args: unknown[]) => withStmt(args, (s) => (s.step() ? s.getAsObject() : undefined)),
      all: (...args: unknown[]) =>
        withStmt(args, (s) => {
          const out: Record<string, SqlValue>[] = [];
          while (s.step()) out.push(s.getAsObject());
          return out;
        }),
    };
  }

  /** Esporta il database (sql.js riapre la connessione: si riattivano le foreign key) */
  export(): Uint8Array {
    const bytes = this.inner.export();
    this.inner.exec('PRAGMA foreign_keys = ON;');
    return bytes;
  }

  /** Sostituisce il contenuto con quello salvato da un'altra scheda */
  replace(bytes: Uint8Array) {
    if (!SQL) return;
    this.inner.close();
    this.inner = new SQL.Database(bytes);
    this.inner.exec('PRAGMA foreign_keys = ON;');
  }

  close() {
    this.inner.close();
  }
}
