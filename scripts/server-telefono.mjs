// Server per il telefono: costruisce l'app web e avvia il server (API + pagine) raggiungibile dal Wi-Fi di casa,
// collegato al database di .env (Supabase con DATABASE_URL, altrimenti il file SQLite locale).
// Scrive anche mobile/.env con l'indirizzo del server, così l'app su Expo Go si collega da sola.
//   npm run server:telefono             versione ufficiale: database di .env, niente dati né account di prova
//   npm run server:demo                 demo separata: file SQLite data/demo.db con dati e account di prova
//   ... -- --veloce                     avvia senza ricostruire l'app web
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { networkInterfaces } from 'node:os';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const port = process.env.PORT || '3001';
const veloce = process.argv.includes('--veloce');
// la demo non tocca mai il database ufficiale (Supabase): usa un file SQLite tutto suo
const demo = process.argv.includes('--demo');

/** Indirizzo del PC nella rete di casa (192.168.x.x di preferenza) */
function lanAddress() {
  const all = Object.values(networkInterfaces())
    .flat()
    .filter((i) => i && i.family === 'IPv4' && !i.internal)
    .map((i) => i.address);
  return all.find((a) => a.startsWith('192.168.')) ?? all.find((a) => a.startsWith('10.')) ?? all.find((a) => /^172\.(1[6-9]|2\d|3[01])\./.test(a)) ?? all[0];
}

const ip = lanAddress();
if (!ip) {
  console.error('✖ Nessuna rete trovata: collega il PC al Wi-Fi (lo stesso del telefono).');
  process.exit(1);
}
const url = `http://${ip}:${port}`;

const envFile = `${root}.env`;
const hasDb = !demo && existsSync(envFile) && /^\s*DATABASE_URL\s*=\s*\S/m.test(readFileSync(envFile, 'utf8'));
if (!demo && !hasDb) {
  console.error('✖ Versione ufficiale: manca DATABASE_URL in .env, gli account non verrebbero salvati su Supabase.');
  console.error('  Per provare senza Supabase usa la demo: npm run server:demo');
  process.exit(1);
}
console.log(demo ? '• DEMO: file SQLite data/demo.db con dati e account di prova (password demo1234)' : hasDb ? '• Versione ufficiale · database: Supabase (DATABASE_URL in .env)' : '• Versione ufficiale · database: file SQLite locale (nessun DATABASE_URL in .env)');

// mobile/.env: EXPO_PUBLIC_SERVER_URL letto da Expo all'avvio di Metro
const mobileEnv = `${root}mobile/.env`;
const line = `EXPO_PUBLIC_SERVER_URL=${url}`;
const before = existsSync(mobileEnv) ? readFileSync(mobileEnv, 'utf8') : '';
const after = /^EXPO_PUBLIC_SERVER_URL=.*$/m.test(before)
  ? before.replace(/^EXPO_PUBLIC_SERVER_URL=.*$/m, line)
  : `${before}${before && !before.endsWith('\n') ? '\n' : ''}# Server a cui si collega l'app (scritto da npm run server:telefono). Cancella la riga per usare la demo senza server.\n${line}\n`;
if (after !== before) {
  writeFileSync(mobileEnv, after);
  console.log(`• Scritto mobile/.env → ${url}  (riavvia Expo con "npx expo start --go --clear" per usarlo)`);
}

if (!veloce || !existsSync(`${root}dist/index.html`)) {
  console.log('• Costruisco l\'app web…');
  const build = spawnSync('npx', ['vite', 'build'], { cwd: root, stdio: 'inherit', shell: true });
  if (build.status !== 0) process.exit(build.status ?? 1);
}

console.log(`\n• Server per il telefono: ${url}  (il telefono deve essere sullo stesso Wi-Fi)\n`);
const server = spawn('npx', ['tsx', '--disable-warning=ExperimentalWarning', 'server/index.ts'], {
  cwd: root,
  stdio: 'inherit',
  shell: true,
  env: {
    ...process.env,
    NODE_ENV: 'production',
    PORT: port,
    ...(demo ? { DEMO_MODE: 'true', DATABASE_URL: '', DATABASE_PATH: 'data/demo.db' } : { DEMO_MODE: 'false' }),
  },
});
server.on('exit', (code) => process.exit(code ?? 0));
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => server.kill(sig));
