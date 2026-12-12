// Verifica del database Supabase: connessione, schema e righe per tabella (nessun dato viene modificato,
// salvo creare le tabelle se mancano). Uso: npm run db:verifica
import { existsSync } from 'node:fs';
import { describeUrl, openPostgres } from './pg';

if (existsSync('.env')) process.loadEnvFile('.env');
const url = process.env.DATABASE_URL?.trim();
if (!url) {
  console.error('DATABASE_URL non impostata: copia .env.example in .env e inserisci la stringa di connessione di Supabase.');
  process.exit(1);
}

console.log(`Connessione a ${describeUrl(url)} …`);
const started = Date.now();
try {
  const db = await openPostgres(url, { max: 1 });
  const version = await db.get<{ v: number; server: string }>('SELECT MAX(version) AS v, version() AS server FROM schema_migrations');
  console.log(`Connesso in ${Date.now() - started} ms · ${String(version?.server).split(' on ')[0]} · schema v${version?.v}`);
  const tables = await db.all<{ name: string }>("SELECT tablename AS name FROM pg_tables WHERE schemaname = 'public' ORDER BY tablename");
  for (const { name } of tables) {
    const row = await db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM "${name.replace(/"/g, '')}"`);
    console.log(`  ${name.padEnd(24)} ${String(row?.n ?? 0).padStart(6)} righe`);
  }
  await db.close();
} catch (err) {
  console.error(`Connessione non riuscita: ${(err as Error).message}`);
  process.exit(1);
}
