// npm run db:sql — rigenera i file SQL di supabase/migrations da PG_MIGRATIONS (server/db.ts)
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { supabaseMigrationFiles } from './supabase-sql';

const dir = resolve('supabase/migrations');
mkdirSync(dir, { recursive: true });
const files = supabaseMigrationFiles();
const wanted = new Set(files.map((f) => f.name));
for (const old of readdirSync(dir)) if (/_workshift_v\d+\.sql$/.test(old) && !wanted.has(old)) rmSync(join(dir, old));
for (const f of files) {
  const path = join(dir, f.name);
  let before = '';
  try {
    before = readFileSync(path, 'utf8');
  } catch {
    // file nuovo
  }
  if (before.replace(/\r\n/g, '\n') !== f.sql) {
    writeFileSync(path, f.sql);
    console.log(`scritto supabase/migrations/${f.name}`);
  }
}
console.log(`${files.length} file SQL aggiornati in supabase/migrations`);
