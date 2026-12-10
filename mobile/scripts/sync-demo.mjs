// Costruisce la demo web (npm run build:demo nella cartella principale) e la copia in mobile/assets/web/.
// Eseguito da `npm run sync` e in automatico prima di avvio, build Android Studio e build EAS.
import { execSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const mobile = join(dirname(fileURLToPath(import.meta.url)), '..');
const root = join(mobile, '..');
const out = join(root, 'dist-demo', 'workshift-demo.html');
const dest = join(mobile, 'assets', 'web', 'workshift.html');

if (process.argv.includes('--if-missing') && existsSync(dest)) process.exit(0);
if (!existsSync(join(root, 'node_modules'))) execSync('npm ci', { cwd: root, stdio: 'inherit' });
execSync('npm run build:demo', { cwd: root, stdio: 'inherit' });
mkdirSync(dirname(dest), { recursive: true });
copyFileSync(out, dest);
console.log(`Demo copiata in ${dest}`);
