// Azzeramento per la versione ufficiale: salva una copia di sicurezza di tutte le tabelle in data/
// (esclusa da git) e poi cancella account, personale, richieste, presenze, turni, timbrature,
// notifiche, registro e dispositivi. Restano i reparti (senza postazioni né caporeparto) e i
// cataloghi di mansioni e ruoli di sicurezza. Al prossimo avvio l'app chiede di creare l'account IT.
//   npm run db:azzera                 mostra cosa verrebbe cancellato, senza toccare niente
//   npm run db:azzera -- --conferma   copia di sicurezza + azzeramento
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { openDatabase, repo, type Db } from './db';
import { describeUrl, openPostgres } from './pg';

if (existsSync('.env')) process.loadEnvFile('.env');

const TABLES = [
  'users', 'sessions', 'biometric_credentials', 'employees', 'leave_requests', 'justifications', 'attendance', 'shifts',
  'overtime_decisions', 'scans', 'notifications', 'audit_log', 'simulated_attendance', 'devices', 'registration_requests', 'settings', 'departments', 'job_roles', 'safety_roles',
];

const url = process.env.DATABASE_URL?.trim();
const db: Db = url ? await openPostgres(url) : openDatabase(resolve(process.env.DATABASE_PATH || 'data/workshift.db'));
console.log(`• Database: ${url ? describeUrl(url) : 'file SQLite locale'}`);

const counts: Record<string, number> = {};
for (const t of TABLES) counts[t] = Number((await db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM ${t}`))?.n ?? 0);
console.log('• Righe attuali:', Object.entries(counts).map(([t, n]) => `${t}=${n}`).join(' · '));

if (!process.argv.includes('--conferma')) {
  console.log('\nNessuna modifica. Per azzerare: npm run db:azzera -- --conferma');
  await db.close();
  process.exit(0);
}

const backup: Record<string, unknown[]> = {};
for (const t of TABLES) backup[t] = await db.all(`SELECT * FROM ${t}`);
mkdirSync('data', { recursive: true });
const file = `data/backup-prima-azzeramento-${new Date().toISOString().replace(/[:.]/g, '-')}.json`;
writeFileSync(file, JSON.stringify(backup, null, 1));
console.log(`• Copia di sicurezza: ${file}`);

await db.transaction(() => repo.resetToVirgin(db));
const after: string[] = [];
for (const t of TABLES) after.push(`${t}=${Number((await db.get<{ n: number }>(`SELECT COUNT(*) AS n FROM ${t}`))?.n ?? 0)}`);
console.log('• Dopo l’azzeramento:', after.join(' · '));
console.log('\n✔ Database vergine: aprendo l’app si crea l’account IT (configurazione iniziale).');
await db.close();
