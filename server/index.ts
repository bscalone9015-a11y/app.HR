// Avvio del server WorkShift Pro (API + client in produzione)
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { buildSeed, SEED_DEPARTMENTS } from '../src/domain/seed';
import { toISODate } from '../src/lib/dates';
import { createApp } from './app';
import { createInitialAdmin, ensureDemoDevices, ensureManagerAccounts, seedDemoUsers } from './auth';
import { LEAD_TO_APPOINT, openDatabase, repo, seedDatabase, seedDepartments, type Db } from './db';
import { describeUrl, openPostgres } from './pg';

// Variabili da .env (es. DATABASE_URL di Supabase): quelle già impostate nell'ambiente hanno la precedenza
if (existsSync('.env')) process.loadEnvFile('.env');

// Orari di timbratura e "oggi" seguono il fuso dello stabilimento
process.env.TZ = process.env.APP_TIMEZONE || process.env.TZ || 'Europe/Rome';

const port = Number(process.env.PORT || 3001);
const production = process.env.NODE_ENV === 'production';
// Modalità demo: dati e account di prova (password condivisa). Disattivata di default in produzione.
const demo = process.env.DEMO_MODE ? process.env.DEMO_MODE === 'true' : !production;

/**
 * Supabase (PostgreSQL) con DATABASE_URL, altrimenti il file SQLite locale. La versione ufficiale
 * registra ogni account su Supabase: senza DATABASE_URL non parte (niente account finiti per sbaglio
 * in un file sul computer), a meno di ALLOW_LOCAL_DB=1 per un'installazione voluta su SQLite.
 */
async function open(): Promise<{ db: Db; label: string }> {
  const url = process.env.DATABASE_URL?.trim();
  if (url) return { db: await openPostgres(url), label: describeUrl(url) };
  if (!demo && process.env.ALLOW_LOCAL_DB !== '1') {
    console.error('[db] versione ufficiale senza DATABASE_URL: gli account non finirebbero su Supabase. Imposta DATABASE_URL in .env (o ALLOW_LOCAL_DB=1 per usare apposta un file SQLite).');
    process.exit(1);
  }
  const path = resolve(process.env.DATABASE_PATH || 'data/workshift.db');
  return { db: openDatabase(path), label: path };
}

const { db, label } = await open();
const now = new Date();

if (await repo.isEmpty(db)) {
  if (demo) {
    await seedDatabase(db, buildSeed(toISODate(now)));
    console.log('[db] database vuoto: caricati i dati demo');
  } else {
    // versione ufficiale: reparti senza postazioni (le codifica l'IT) e senza caporeparto (lo nomina l'HR)
    await seedDepartments(db, SEED_DEPARTMENTS.map((d) => ({ ...d, lead: LEAD_TO_APPOINT, stations: [] })));
    console.log('[db] database vuoto: creati i 6 reparti');
  }
}

if ((await repo.userCount(db)) === 0) {
  const { ADMIN_USERNAME, ADMIN_PASSWORD } = process.env;
  if (ADMIN_USERNAME && ADMIN_PASSWORD) {
    if (ADMIN_PASSWORD.length < 12) {
      console.error('[auth] ADMIN_PASSWORD deve avere almeno 12 caratteri');
      process.exit(1);
    }
    await createInitialAdmin(db, ADMIN_USERNAME.trim().toLowerCase(), ADMIN_PASSWORD, now);
    console.log(`[auth] creato l'amministratore HR "${ADMIN_USERNAME}"`);
  } else if (demo) {
    const accounts = await db.transaction(() => seedDemoUsers(db, now));
    console.log(`[auth] creati ${accounts.length} account demo (password: demo1234) — es. hr.admin, capo.presse, emp-89421`);
  } else {
    // versione ufficiale vergine: il primo account (IT) si crea dal browser, nella schermata di accesso
    console.log('[auth] nessun account: apri l\'app dal browser e crea l\'account IT (configurazione iniziale)');
  }
}

// Demo: account dei manager (Plant, Quality, Production, Logistics, Project) anche sui database già avviati
if (demo) {
  const added = await db.transaction(() => ensureManagerAccounts(db, now));
  if (added) console.log(`[auth] creati ${added} account demo mancanti (manager e IT, password demo)`);
  const devices = await db.transaction(() => ensureDemoDevices(db, now));
  if (devices) console.log(`[db] codificati ${devices} dispositivi demo (macchine con totem e tornelli)`);
}

// Timbrature demo di ogni giorno. Con Supabase le registra il database stesso ogni 10 minuti (pg_cron),
// anche a server spento: attiva di default in modalità demo, SIMULATE_SHIFTS=0 per spegnerla.
// Con SQLite le genera il server mentre è acceso, solo con SIMULATE_SHIFTS=1.
const postgres = db.dialect === 'postgres';
if (postgres) {
  const on = demo && process.env.SIMULATE_SHIFTS !== '0';
  try {
    const r = await db.get<{ stato: string }>('SELECT workshift.imposta_simulazione(?) AS stato', on);
    if (on) {
      const n = await db.get<{ n: number }>('SELECT workshift.simula_timbrature() AS n');
      console.log(`[db] registrazione automatica delle timbrature: ${r?.stato} — aggiornate ora: ${n?.n ?? 0}`);
    } else {
      console.log(`[db] registrazione automatica delle timbrature: ${r?.stato}`);
    }
  } catch (err) {
    console.error('[db] registrazione automatica non impostata:', err instanceof Error ? err.message : err);
  }
}

const app = await createApp({
  db,
  demo,
  staticDir: production ? resolve('dist') : undefined,
  reminderIntervalMs: 30_000,
  simulate: !postgres && demo && process.env.SIMULATE_SHIFTS === '1',
  watchDatabase: postgres,
  // registrazione dei nuovi lavoratori dalla schermata di accesso (REGISTRATION=0 la chiude)
  registration: process.env.REGISTRATION !== '0',
  // dietro il proxy di Render (o simili) TRUST_PROXY=1: i limiti di tentativi contano l'IP vero
  trustProxy: Number(process.env.TRUST_PROXY) || undefined,
});
const server = app.listen(port, () => {
  console.log(`[server] WorkShift Pro su http://localhost:${port} — db: ${label} — TZ ${process.env.TZ}${demo ? ' — MODALITÀ DEMO' : ''}`);
});

const shutdown = () => {
  server.close(() => {
    void db.close().finally(() => process.exit(0));
  });
  // le connessioni SSE restano aperte: chiusura forzata dopo 2s
  setTimeout(() => process.exit(0), 2000).unref();
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
