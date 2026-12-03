// Avvio del server WorkShift Pro (API + client in produzione)
import { resolve } from 'node:path';
import { buildSeed } from '../src/domain/seed';
import { toISODate } from '../src/lib/dates';
import { createApp } from './app';
import { openDatabase, repo, seedDatabase } from './db';

// Orari di timbratura e "oggi" seguono il fuso dello stabilimento
process.env.TZ = process.env.APP_TIMEZONE || process.env.TZ || 'Europe/Rome';

const port = Number(process.env.PORT || 3001);
const dbPath = resolve(process.env.DATABASE_PATH || 'data/workshift.db');
const production = process.env.NODE_ENV === 'production';
const allowReset = process.env.ALLOW_DEMO_RESET ? process.env.ALLOW_DEMO_RESET === 'true' : !production;

const db = openDatabase(dbPath);
if (repo.isEmpty(db)) {
  seedDatabase(db, buildSeed(toISODate(new Date())));
  console.log('[db] database vuoto: caricati i dati demo');
}

const app = createApp({ db, allowReset, staticDir: production ? resolve('dist') : undefined });
const server = app.listen(port, () => {
  console.log(`[server] WorkShift Pro API su http://localhost:${port} — db: ${dbPath} — TZ ${process.env.TZ}`);
});

const shutdown = () => {
  server.close(() => {
    db.close();
    process.exit(0);
  });
  // le connessioni SSE restano aperte: chiusura forzata dopo 2s
  setTimeout(() => process.exit(0), 2000).unref();
};
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
