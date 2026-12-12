#!/usr/bin/env node
// ---------------------------------------------------------------------------
// Versioni di WorkShift Pro: un branch per ogni aggiornamento, commit con parole chiave,
// un tag di versione (vX.Y.Z) per ogni rilascio e un registro leggibile in VERSIONI.md.
//
//   npm run aggiornamento -- <parola-chiave>        nuovo branch feature/<parola-chiave> dal main
//   npm run rilascio -- "<titolo>" [--chiavi a,b] [--tipo minor|patch|major]
//                                                  verifica, versione, registro, main, tag, push
//   npm run versioni                               elenco delle versioni
//   npm run ripristina -- <versione>               apre la versione in un branch ripristino/<versione>
//   npm run ripristina -- <versione> --main        riporta il main a quella versione (nuovo commit + nuova versione)
//   npm run pubblica-tag                           crea i tag mancanti dai branch versione/… e li invia
//
// Non riscrive mai la storia: niente force push, i tag non si spostano.
// ---------------------------------------------------------------------------
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';

const REGISTRO = 'VERSIONI.md';
const TABELLA = ['<!-- tabella:inizio -->', '<!-- tabella:fine -->'];
const DETTAGLI = '<!-- dettagli -->';
/** File della gestione versioni: non tornano indietro con un ripristino */
const TOOLING = ['VERSIONI.md', 'CLAUDE.md', 'scripts/versioni.mjs', '.githooks/commit-msg', '.github/workflows/verifica.yml', '.github/workflows/rilascio.yml'];
const VERSION_SCRIPTS = ['prepare', 'aggiornamento', 'rilascio', 'versioni', 'ripristina'];
const TIPI = ['nuovo', 'migliora', 'correggi', 'test', 'docs', 'manutenzione', 'rilascio', 'ripristino'];
export const COMMIT_RE = new RegExp(`^(${TIPI.join('|')})\\(([a-z0-9][a-z0-9.-]*)\\): .+`);

const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim();
const tryGit = (...args) => {
  try {
    return execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch {
    return '';
  }
};
const npm = (script) => execFileSync(process.platform === 'win32' ? 'npm.cmd' : 'npm', ['run', '-s', script], { stdio: 'inherit', shell: process.platform === 'win32' });
const fail = (msg) => {
  console.error(`\n✖ ${msg}\n`);
  process.exit(1);
};
const ok = (msg) => console.log(`✔ ${msg}`);
const sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
const today = () => new Date().toISOString().slice(0, 10);
const slug = (s) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

/** Push con 4 tentativi (rete instabile) */
function push(...refs) {
  if (process.env.VERSIONI_NO_PUSH === '1') return ok(`push saltato (VERSIONI_NO_PUSH): ${refs.join(' ')}`);
  for (let i = 0; i < 4; i++) {
    try {
      execFileSync('git', ['push', '-u', 'origin', ...refs], { stdio: 'inherit' });
      return ok(`inviato su GitHub: ${refs.join(' ')}`);
    } catch {
      if (i < 3) sleep(2 ** (i + 1) * 1000);
    }
  }
  fail(`push non riuscito per ${refs.join(' ')}: riprova con "git push -u origin ${refs.join(' ')}"`);
}

/** Invio del tag: un solo tentativo e mai bloccante (alcuni ambienti non consentono il push dei tag) */
function pushTag(version) {
  if (process.env.VERSIONI_NO_PUSH === '1' || process.env.VERSIONI_NO_TAG_PUSH === '1') return console.warn(`⚠ Tag ${version} non inviato (VERSIONI_NO_TAG_PUSH): resta il branch versione/${version}.`);
  try {
    execFileSync('git', ['push', 'origin', `refs/tags/${version}`], { stdio: 'inherit' });
    ok(`tag ${version} inviato su GitHub (la Release con la demo si crea da sola)`);
  } catch {
    console.warn(`⚠ Il tag ${version} non è stato inviato: resta il branch versione/${version}. Dal tuo computer: git push origin --tags`);
  }
}

/** Riferimento di una versione: il tag se c'è, altrimenti il branch versione/<v> (anche solo su GitHub) */
function versionRef(version) {
  if (tryGit('rev-parse', '--verify', '-q', `refs/tags/${version}`)) return version;
  tryGit('fetch', '-q', 'origin', `versione/${version}`);
  for (const r of [`refs/heads/versione/${version}`, `refs/remotes/origin/versione/${version}`]) if (tryGit('rev-parse', '--verify', '-q', r)) return r;
  return '';
}

/** Tutte le versioni (tag e branch versione/…), dalla più recente */
function allVersions() {
  tryGit('fetch', '-q', '--tags', 'origin', '+refs/heads/versione/*:refs/remotes/origin/versione/*');
  const map = new Map();
  const add = (out, re) => {
    for (const line of out.split('\n').filter(Boolean)) {
      const [name, date, subject] = line.split('\t');
      const v = re.exec(name)?.[1];
      if (v && !map.has(v)) map.set(v, { v, date, title: subject.replace(/^(rilascio|ripristino)\(v[\d.]+\): /, '') });
    }
  };
  const fmt = '--format=%(refname:short)\t%(creatordate:short)\t%(contents:subject)';
  add(tryGit('for-each-ref', fmt, 'refs/tags/v*'), /^(v\d+\.\d+\.\d+)$/);
  add(tryGit('for-each-ref', fmt, 'refs/heads/versione/', 'refs/remotes/origin/versione/'), /versione\/(v\d+\.\d+\.\d+)$/);
  const key = (v) => v.slice(1).split('.').map(Number);
  return [...map.values()].sort((a, b) => {
    const [x, y] = [key(a.v), key(b.v)];
    return y[0] - x[0] || y[1] - x[1] || y[2] - x[2];
  });
}

const requireClean = () => {
  if (git('status', '--porcelain')) fail('Ci sono modifiche non salvate: fai prima un commit (es. "nuovo(chiave): descrizione").');
};
const args = process.argv.slice(2);
const flag = (name) => {
  const i = args.indexOf(`--${name}`);
  if (i < 0) return undefined;
  const v = args[i + 1];
  args.splice(i, v && !v.startsWith('--') ? 2 : 1);
  return v && !v.startsWith('--') ? v : true;
};
/** Righe finali aggiunte ai commit di rilascio (es. firme), una per riga */
const trailers = () => (process.env.VERSIONI_TRAILER ? `\n\n${process.env.VERSIONI_TRAILER.trim()}` : '');

// la versione più alta tra tag e branch versione/…: le versioni pubblicate da una sessione cloud hanno solo il branch
// (git describe vedeva solo i tag e ripartiva da una versione vecchia: così è nata la v1.14.2 dopo la v1.15.0)
const lastTag = () => allVersions()[0]?.v || '';
const bump = (tag, tipo) => {
  const [maj, min, pat] = (tag || 'v0.0.0').slice(1).split('.').map(Number);
  if (tipo === 'major') return `v${maj + 1}.0.0`;
  if (tipo === 'patch') return `v${maj}.${min}.${pat + 1}`;
  return `v${maj}.${min + 1}.0`;
};

function setPackageVersion(v) {
  // anche l'app mobile (Expo Go, dev client, build EAS) porta lo stesso numero di versione;
  // i numeri di build (versionCode / buildNumber) li incrementa EAS (appVersionSource: remote)
  for (const f of ['package.json', 'package-lock.json', 'mobile/package.json', 'mobile/package-lock.json']) {
    if (!existsSync(f)) continue;
    const j = JSON.parse(readFileSync(f, 'utf8'));
    j.version = v.slice(1);
    if (j.packages?.['']) j.packages[''].version = v.slice(1);
    writeFileSync(f, `${JSON.stringify(j, null, 2)}\n`);
  }
  const appJson = 'mobile/app.json';
  if (existsSync(appJson)) {
    // solo il campo version, senza riformattare il resto del file
    const s = readFileSync(appJson, 'utf8');
    writeFileSync(appJson, s.replace(/("expo"\s*:\s*\{[\s\S]*?"version"\s*:\s*")[^"]*(")/, `$1${v.slice(1)}$2`));
  }
}

/** Aggiunge la versione in testa alla tabella e ai dettagli di VERSIONI.md */
function writeRegistro({ version, title, keywords, branch, changes, restore }) {
  let s = readFileSync(REGISTRO, 'utf8');
  const row = `| [${version}](#${version.replace(/\./g, '')}) | ${today()} | ${title} | ${keywords.map((k) => `\`${k}\``).join(' ')} | \`${branch}\` |`;
  const [a, b] = TABELLA;
  const start = s.indexOf(a);
  const end = s.indexOf(b);
  if (start < 0 || end < 0 || !s.includes(DETTAGLI)) fail(`${REGISTRO}: mancano i segnaposto della tabella o dei dettagli`);
  const head = s.slice(start + a.length, end).trim().split('\n');
  const [h1, h2, ...rows] = head;
  s = `${s.slice(0, start + a.length)}\n${[h1, h2, row, ...rows].join('\n')}\n${s.slice(end)}`;
  const section = [
    `### ${version}`,
    '',
    `**${title}** · ${today()}${restore ? ` · ripristino della versione ${restore}` : ''}`,
    '',
    `- Parole chiave: ${keywords.map((k) => `\`${k}\``).join(', ')}`,
    `- Branch: \`${branch}\``,
    ...(changes.length ? ['- Modifiche:', ...changes.map((c) => `  - ${c}`)] : []),
    `- Tornare a questa versione: \`npm run ripristina -- ${version}\``,
  ].join('\n');
  s = s.replace(DETTAGLI, `${DETTAGLI}\n\n${section}`);
  writeFileSync(REGISTRO, s);
}

/** Commit, tag annotato e push: la parte comune di rilascio e ripristino */
function publish({ version, title, keywords, branch, changes, restore, refs }) {
  setPackageVersion(version);
  writeRegistro({ version, title, keywords, branch, changes, restore });
  git('add', '-A');
  const kind = restore ? 'ripristino' : 'rilascio';
  execFileSync('git', ['commit', '-q', '-F', '-'], { input: `${kind}(${version}): ${title}\n\nParole chiave: ${keywords.join(', ')}${trailers()}\n` });
  ok(`commit ${kind}(${version})`);
  return () => {
    execFileSync('git', ['tag', '-a', version, '-F', '-'], { input: `${title}\n\nParole chiave: ${keywords.join(', ')}\nBranch: ${branch}\n${changes.map((c) => `- ${c}`).join('\n')}\n` });
    // un branch fisso per ogni versione: punto di ritorno visibile su GitHub anche senza tag
    git('branch', `versione/${version}`, version);
    ok(`tag ${version} e branch versione/${version}`);
    push(...refs, `versione/${version}`);
    pushTag(version);
  };
}

function nuovo() {
  const key = slug(args[0] ?? '');
  if (!key) fail('Indica una parola chiave: npm run aggiornamento -- turni-notte');
  requireClean();
  tryGit('fetch', '-q', 'origin', 'main');
  const base = tryGit('rev-parse', '--verify', 'origin/main') ? 'origin/main' : 'main';
  const branch = `feature/${key}`;
  if (tryGit('rev-parse', '--verify', branch)) fail(`Il branch ${branch} esiste già: scegli un'altra parola chiave o usa "git switch ${branch}".`);
  git('switch', '-q', '-c', branch, base);
  ok(`nuovo branch ${branch} (da ${base})`);
  push(branch);
  console.log(`\nAdesso: un commit per ogni risultato, nel formato\n  nuovo(${key}): cosa hai aggiunto\n  correggi(${key}): cosa hai sistemato\nPoi: npm run rilascio -- "Titolo dell'aggiornamento"\n`);
}

function rilascio() {
  const tipo = flag('tipo') ?? 'minor';
  const chiavi = flag('chiavi');
  const skipChecks = flag('senza-verifiche') === true;
  const title = args.join(' ').trim();
  if (!title) fail('Indica un titolo: npm run rilascio -- "Turni di notte nel calendario" --chiavi turni,notte');
  const branch = git('rev-parse', '--abbrev-ref', 'HEAD');
  if (!branch.startsWith('feature/')) fail(`Il rilascio parte da un branch feature/… (ora sei su ${branch}). Crealo con: npm run aggiornamento -- <parola-chiave>`);
  requireClean();
  tryGit('fetch', '-q', 'origin', 'main');
  const main = tryGit('rev-parse', '--verify', 'origin/main') ? 'origin/main' : 'main';
  if (!execOk('merge-base', '--is-ancestor', main, 'HEAD'))
    fail(`Il main è andato avanti: aggiorna prima il branch con "git rebase ${main}" e ripeti.`);
  if (!skipChecks) {
    console.log('\n▶ Verifiche: typecheck, test e demo');
    npm('typecheck');
    npm('test');
    npm('build:demo');
    ok('verifiche superate');
  }
  const prev = lastTag();
  const version = bump(prev, tipo);
  if (versionRef(version)) fail(`La versione ${version} esiste già.`);
  const prevRef = prev ? versionRef(prev) : '';
  const range = prevRef ? `${prevRef}..HEAD` : 'HEAD';
  const subjects = tryGit('log', '--format=%s', range).split('\n').filter((s) => s && !/^(rilascio|ripristino)\(/.test(s)).reverse();
  if (!subjects.length) fail('Nessun commit nuovo rispetto all\'ultima versione.');
  const scopes = subjects.map((s) => COMMIT_RE.exec(s)?.[2]).filter(Boolean);
  const keywords = [...new Set([...(typeof chiavi === 'string' ? chiavi.split(',').map(slug) : []), branch.slice('feature/'.length), ...scopes])].filter(Boolean);
  const finish = publish({ version, title, keywords, branch, changes: subjects, refs: [branch, 'main'] });
  // il main avanza solo in avanti (fast-forward): niente storia riscritta
  git('switch', '-q', 'main');
  if (main === 'origin/main') git('merge', '-q', '--ff-only', 'origin/main');
  try {
    git('merge', '-q', '--ff-only', branch);
  } catch {
    fail(`Il main non si può portare avanti a ${branch}: aggiorna il branch con "git rebase main" e ripeti.`);
  }
  ok(`main aggiornato a ${version}`);
  finish();
  console.log(`\n🎉 Versione ${version} pubblicata: "${title}"\n   Per tornare qui in futuro: npm run ripristina -- ${version}\n`);
}

function execOk(...a) {
  try {
    execFileSync('git', a, { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

function elenco() {
  const list = allVersions();
  if (!list.length) return console.log('Nessuna versione ancora.');
  const cur = lastTag();
  console.log('\nVersione   Data        Titolo');
  for (const { v, date, title } of list) console.log(`${(cur === v ? '▶ ' : '  ') + v.padEnd(9)} ${date}  ${title}`);
  console.log('\nDettagli e parole chiave: VERSIONI.md · Tornare a una versione: npm run ripristina -- <versione>\n');
}

function ripristina() {
  const toMain = flag('main') === true;
  const version = args[0];
  if (!version || !/^v\d+\.\d+\.\d+$/.test(version)) fail('Indica la versione: npm run ripristina -- v1.12.0   (elenco: npm run versioni)');
  tryGit('fetch', '-q', '--tags', 'origin');
  const ref = versionRef(version);
  if (!ref) fail(`La versione ${version} non esiste. Elenco: npm run versioni`);
  requireClean();
  if (!toMain) {
    const branch = `ripristino/${version}`;
    if (tryGit('rev-parse', '--verify', branch)) git('switch', '-q', branch);
    else git('switch', '-q', '-c', branch, ref);
    ok(`sei sulla versione ${version} nel branch ${branch} (il main non è cambiato)`);
    console.log(`\nProvala con: npm install && npm run dev   ·   demo: npm run build:demo\nPer riportare il main a questa versione: git switch main && npm run ripristina -- ${version} --main\nPer tornare all'ultima versione: git switch main\n`);
    return;
  }
  if (git('rev-parse', '--abbrev-ref', 'HEAD') !== 'main') git('switch', '-q', 'main');
  tryGit('fetch', '-q', 'origin', 'main');
  if (tryGit('rev-parse', '--verify', 'origin/main')) git('merge', '-q', '--ff-only', 'origin/main');
  const from = lastTag();
  // i file tornano come nella versione scelta; la storia resta tutta (nuovo commit sopra).
  // Restano aggiornati solo gli strumenti delle versioni (registro, script, controlli, istruzioni).
  const pkgNow = JSON.parse(readFileSync('package.json', 'utf8'));
  git('restore', `--source=${ref}`, '--staged', '--worktree', ':/');
  const keep = TOOLING.filter((f) => execOk('cat-file', '-e', `HEAD:${f}`));
  if (keep.length) git('restore', '--source=HEAD', '--staged', '--worktree', '--', ...keep);
  const pkg = JSON.parse(readFileSync('package.json', 'utf8'));
  pkg.scripts = { ...pkg.scripts, ...Object.fromEntries(VERSION_SCRIPTS.filter((k) => pkgNow.scripts?.[k]).map((k) => [k, pkgNow.scripts[k]])) };
  writeFileSync('package.json', `${JSON.stringify(pkg, null, 2)}\n`);
  git('add', '-A');
  const title = `Ritorno alla versione ${version}`;
  const subject = allVersions().find((x) => x.v === version)?.title ?? '';
  const next = bump(from, 'patch');
  const finish = publish({ version: next, title, keywords: ['ripristino', version], branch: 'main', changes: [`Codice riportato a ${version} (${subject}) a partire da ${from}`], restore: version, refs: ['main'] });
  finish();
  console.log(`\n↩ Il main ora è uguale a ${version} (pubblicato come ${next}). Per annullare: npm run ripristina -- ${from} --main\n`);
}

/** Crea i tag mancanti dai branch versione/vX.Y.Z e li invia su GitHub (dal tuo computer) */
function pubblicaTag() {
  tryGit('fetch', '-q', '--tags', 'origin', '+refs/heads/versione/*:refs/remotes/origin/versione/*');
  const created = [];
  for (const { v } of allVersions()) {
    if (tryGit('rev-parse', '--verify', '-q', `refs/tags/${v}`)) continue;
    const ref = versionRef(v);
    const subject = tryGit('log', '-1', '--format=%s', ref).replace(/^(rilascio|ripristino)\(v[\d.]+\): /, '');
    execFileSync('git', ['tag', '-a', v, ref, '-F', '-'], { input: `${subject}\n` });
    created.push(v);
  }
  if (!created.length) ok('tutti i tag esistono già in locale');
  else ok(`tag creati: ${created.join(', ')}`);
  try {
    execFileSync('git', ['push', 'origin', '--tags'], { stdio: 'inherit' });
    ok('tag inviati su GitHub. Release di una versione: Actions → Rilascio → Run workflow');
  } catch {
    fail('invio dei tag non riuscito: riprova con "git push origin --tags"');
  }
}

/** Collega i controlli dei commit (eseguito da npm install) */
function hooks() {
  if (!existsSync('.git') || !existsSync('.githooks')) return;
  if (tryGit('config', 'core.hooksPath') !== '.githooks') tryGit('config', 'core.hooksPath', '.githooks');
}

/** Note della versione (per la Release su GitHub) */
function note() {
  const version = args[0];
  const s = readFileSync(REGISTRO, 'utf8');
  const start = s.indexOf(`### ${version}\n`);
  if (start < 0) return console.log(tryGit('for-each-ref', '--format=%(contents)', `refs/tags/${version}`));
  const end = s.indexOf('\n### ', start + 4);
  console.log(s.slice(start, end < 0 ? undefined : end).trim());
}

const cmd = args.shift();
const commands = { nuovo, rilascio, elenco, ripristina, hooks, note, 'pubblica-tag': pubblicaTag };
if (!cmd || !commands[cmd]) fail(`Comandi: ${Object.keys(commands).join(', ')}`);
commands[cmd]();
