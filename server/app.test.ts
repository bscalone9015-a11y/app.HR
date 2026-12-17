import { mkdtempSync, rmSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Server } from 'node:http';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { AuthConfig, ErrorResponse, MeResponse, MutationResponse, PendingRegistrationResponse, RegisterResponse, Snapshot, UserAccount } from '../src/domain/api';
import { JOB_ROLE_PENDING } from '../src/domain/constants';
import type { Justification } from '../src/domain/types';
import { p256 } from '@noble/curves/p256';
import { sha256 } from '@noble/hashes/sha256';
import { toB64url, verifyRegistration } from './biometric';

const fromHex = (h: string) => Uint8Array.from(h.match(/../g)!.map((x) => parseInt(x, 16)));
import { createRequire } from 'node:module';
import { buildSeed } from '../src/domain/seed';
import { detectOvertime } from '../src/domain/rules';
import { addDays, toISODate } from '../src/lib/dates';
import { createApp } from './app';
import { DEMO_PASSWORD, LoginLimiter, seedDemoUsers } from './auth';
import { MIGRATIONS, openDatabase, repo, seedDatabase, type Db } from './db';
import { openPglite } from './pglite';
import { createServices } from './services';
import { simulateShifts } from './simulator';

// martedì 1 dicembre 2026, 10:00 ora locale
const NOW = new Date(2026, 11, 1, 10, 0, 0);
const TODAY = toISODate(NOW);
const clock = () => NOW;

/** Motore dei test: SQLite (app.test.ts) o PostgreSQL in memoria (app.pg.test.ts) */
const PG = process.env.TEST_DB === 'postgres';
let pglite: Awaited<ReturnType<typeof openPglite>> | undefined;
const openTestDb = async (): Promise<Db> => {
  if (!PG) return openDatabase(':memory:');
  // una sola istanza per file (avvio lento): ogni test riparte da uno schema vuoto
  if (pglite) await pglite.reset();
  else pglite = await openPglite();
  return pglite;
};

let db: Db;
let server: Server;
let base: string;

type Body<T> = T & { ok?: boolean; notice?: { kind: string; title: string; message?: string } };
interface Client {
  call: <T = MutationResponse>(method: string, path: string, body?: unknown, headers?: Record<string, string>) => Promise<{ status: number; body: Body<T>; headers: Headers }>;
  state: () => Promise<Snapshot>;
  cookie?: string;
}

const start = async (opts: { demo?: boolean; registration?: boolean; virgin?: boolean } = {}) => {
  db = await openTestDb();
  await seedDatabase(db, buildSeed(TODAY));
  await seedDemoUsers(db, NOW);
  // versione ufficiale appena azzerata: nessun account, restano reparti e cataloghi
  if (opts.virgin) await db.transaction(() => repo.resetToVirgin(db));
  const app = await createApp({ db, clock, demo: opts.demo ?? true, registration: opts.registration, limiter: new LoginLimiter(5, 15 * 60 * 1000) });
  server = await new Promise<Server>((resolve) => {
    const s = app.listen(0, () => resolve(s));
  });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
};

const stop = async () => {
  server.closeAllConnections();
  await new Promise((r) => server.close(r));
  if (!PG) await db.close();
};

const client = (cookie?: string): Client => {
  const call: Client['call'] = async (method, path, body, headers = {}) => {
    const res = await fetch(base + path, {
      method,
      headers: {
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
        ...(cookie ? { Cookie: cookie } : {}),
        ...headers,
      },
      body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
    });
    const text = await res.text();
    return { status: res.status, body: (text ? JSON.parse(text) : {}) as never, headers: res.headers };
  };
  return { call, cookie, state: async () => (await call<Snapshot>('GET', '/state')).body };
};

const anon = () => client();

/** Login e client autenticato con il cookie di sessione */
const as = async (username: string, password = DEMO_PASSWORD): Promise<Client> => {
  const res = await anon().call<MeResponse>('POST', '/auth/login', { username, password });
  expect(res.status, `login ${username}`).toBe(200);
  const cookie = res.headers.get('set-cookie')?.split(';')[0];
  return client(cookie);
};

const leave = (employeeId: string, extra: Record<string, unknown> = {}) => ({
  employeeId,
  type: 'Ferie',
  // ven 11/12: rispetta il preavviso e in Presse c'è ancora un posto (1/2)
  startDate: addDays(TODAY, 10),
  endDate: addDays(TODAY, 10),
  notes: 'test',
  ...extra,
});

const employee = (s: Snapshot, id: string) => s.employees.find((e) => e.id === id)!;

beforeEach(() => start());
afterEach(stop);

// ============================================================================
describe('autenticazione', () => {
  it('blocca le API senza sessione', async () => {
    expect((await anon().call('GET', '/state')).status).toBe(401);
    expect((await anon().call('POST', '/leave-requests', leave('emp-89421'))).status).toBe(401);
    expect((await anon().call('GET', '/health')).status).toBe(200);
  });

  it('login imposta un cookie HttpOnly e /auth/me restituisce il profilo', async () => {
    const res = await anon().call<MeResponse>('POST', '/auth/login', { username: 'EMP-89421', password: DEMO_PASSWORD });
    expect(res.status).toBe(200);
    const setCookie = res.headers.get('set-cookie') ?? '';
    expect(setCookie).toMatch(/wsp_session=/);
    expect(setCookie).toMatch(/HttpOnly/i);
    expect(setCookie).toMatch(/SameSite=Lax/i);
    expect(res.body.user).toMatchObject({ role: 'DIPENDENTE', employeeId: 'emp-89421', displayName: 'Alessandro Rossi' });
    expect(JSON.stringify(res.body)).not.toMatch(/scrypt|password/i);
    const me = await client(setCookie.split(';')[0]).call<MeResponse>('GET', '/auth/me');
    expect(me.body.user.username).toBe('emp-89421');
  });

  it('rifiuta credenziali errate con un messaggio unico', async () => {
    const wrong = await anon().call('POST', '/auth/login', { username: 'hr.admin', password: 'sbagliata' });
    const ghost = await anon().call('POST', '/auth/login', { username: 'non.esiste', password: 'sbagliata' });
    expect(wrong.status).toBe(401);
    expect(ghost.status).toBe(401);
    expect(wrong.body.notice?.message).toBe(ghost.body.notice?.message);
  });

  it('blocca il brute force dopo 5 tentativi', async () => {
    for (let i = 0; i < 5; i++) expect((await anon().call('POST', '/auth/login', { username: 'hr.admin', password: 'x' })).status).toBe(401);
    const locked = await anon().call('POST', '/auth/login', { username: 'hr.admin', password: DEMO_PASSWORD });
    expect(locked.status).toBe(429);
    expect(Number(locked.headers.get('retry-after'))).toBeGreaterThan(0);
  });

  it('il logout invalida la sessione', async () => {
    const hr = await as('hr.admin');
    expect((await hr.call('POST', '/auth/logout', {})).status).toBe(200);
    expect((await hr.call('GET', '/state')).status).toBe(401);
  });

  it('rifiuta mutazioni non JSON (protezione CSRF)', async () => {
    const hr = await as('hr.admin');
    const res = await hr.call('POST', '/leave-requests', 'employeeId=emp-89421', { 'Content-Type': 'application/x-www-form-urlencoded' });
    expect(res.status).toBe(415);
  });

  it('cambio password: serve quella attuale, la nuova funziona', async () => {
    const emp = await as('emp-89421');
    expect((await emp.call('POST', '/auth/password', { currentPassword: 'sbagliata', newPassword: 'NuovaPass2026' })).status).toBe(400);
    expect((await emp.call('POST', '/auth/password', { currentPassword: DEMO_PASSWORD, newPassword: 'corta' })).status).toBe(400);
    expect((await emp.call('POST', '/auth/password', { currentPassword: DEMO_PASSWORD, newPassword: 'NuovaPass2026' })).status).toBe(200);
    expect((await anon().call('POST', '/auth/login', { username: 'emp-89421', password: DEMO_PASSWORD })).status).toBe(401);
    await as('emp-89421', 'NuovaPass2026');
  });

  it('mostra gli account demo solo in modalità demo', async () => {
    const cfg = (await anon().call<AuthConfig>('GET', '/auth/config')).body;
    expect(cfg.demo).toBe(true);
    expect(cfg.demoAccounts?.some((a) => a.username === 'hr.admin')).toBe(true);
    await stop();
    await start({ demo: false });
    const prod = (await anon().call<AuthConfig>('GET', '/auth/config')).body;
    expect(prod).toMatchObject({ demo: false, registration: true });
    expect(prod.demoAccounts).toBeUndefined();
    expect(prod.departments).toHaveLength(6);
    // il promemoria di prova esiste solo in demo
    expect((await (await as('emp-89421')).call('POST', '/notifications/test-reminder', {})).status).toBe(403);
  });
});

// ============================================================================
describe('ruolo DIPENDENTE', () => {
  it('vede solo i propri dati e le statistiche del reparto', async () => {
    const s = await (await as('emp-89421')).state();
    expect(s.employees.map((e) => e.id)).toEqual(['emp-89421']);
    expect(s.departments.map((d) => d.id)).toEqual(['PRESSE HF+TAGLIO']);
    expect(s.requests.every((r) => r.employeeId === 'emp-89421')).toBe(true);
    expect(Object.keys(s.attendance).every((k) => k.startsWith('emp-89421|'))).toBe(true);
    expect(Object.keys(s.shifts)).toEqual(['emp-89421']);
    // l'assenteismo del reparto è calcolato sui dati completi
    expect(s.stats.absenteeism['PRESSE HF+TAGLIO']).toMatchObject({ absent: 0, total: 20, max: 2 });
    // calendario del reparto: solo conteggi per giorno lavorativo, nessun nome
    expect(s.stats.calendar['PRESSE HF+TAGLIO']).toMatchObject({ '2026-12-08': 2, '2026-12-11': 1 });
    expect(s.stats.calendar['PRESSE HF+TAGLIO']?.['2026-12-05']).toBeUndefined(); // sabato
    expect(Object.keys(s.stats.calendar)).toEqual(['PRESSE HF+TAGLIO']);
  });

  it('può inviare richieste e giustificative solo per sé', async () => {
    const emp = await as('emp-89421');
    expect((await emp.call('POST', '/leave-requests', leave('emp-89421'))).status).toBe(201);
    const other = await emp.call('POST', '/leave-requests', leave('emp-89422'));
    expect(other.status).toBe(403);
    expect((await emp.call('POST', '/justifications', { employeeId: 'emp-89422', date: TODAY, anomaly: 'Mancata Uscita', reason: 'Dimenticanza Badge / QR', actualTime: '14:00', notes: '' })).status).toBe(403);
  });

  it('chiede un permesso a ore: uscita anticipata calcolata dal turno, approvato scala solo quelle ore', async () => {
    const capo = await as('capo.presse');
    expect((await capo.call('PUT', '/shifts', { employeeId: 'emp-89421', day: 'Ven', code: 'M' })).status).toBe(200);
    const emp = await as('emp-89421');
    const rolBefore = employee(await emp.state(), 'emp-89421').balances.rolHours;
    const res = await emp.call<{ result: { id: string; status: string; partial?: { mode: string; hours: number; time: string } } }>(
      'POST', '/leave-requests', leave('emp-89421', { type: 'Permesso ROL', partial: { mode: 'uscita', hours: 2 } }));
    expect(res.status).toBe(201);
    // turno Mattino 06:00–14:00, 2 ore di permesso: esce alle 12:00
    expect(res.body.result).toMatchObject({ status: 'In attesa', partial: { mode: 'uscita', hours: 2, time: '12:00' } });
    const id = res.body.result.id;
    expect((await capo.call('POST', `/leave-requests/${id}/decision`, { decision: 'Approvato' })).status).toBe(200);
    const after = employee(await emp.state(), 'emp-89421');
    expect(after.balances.rolHours).toBe(rolBefore - 2);
    expect((await emp.state()).requests.find((r) => r.id === id)).toMatchObject({ status: 'Approvato', hours: 2 });
    // entrata posticipata di 3 ore: entra alle 09:00
    const late = await emp.call<{ result: { partial?: { time: string } } }>('POST', '/leave-requests',
      leave('emp-89421', { type: 'Permesso ROL', startDate: addDays(TODAY, 17), endDate: addDays(TODAY, 17), partial: { mode: 'entrata', hours: 3 } }));
    expect(late.status).toBe(201);
    expect(late.body.result.partial?.time).toBe('09:00');
  });

  it('permesso a ore: solo causali ammesse, un giorno, meno ore del turno', async () => {
    const capo = await as('capo.presse');
    await capo.call('PUT', '/shifts', { employeeId: 'emp-89421', day: 'Ven', code: 'M' });
    const emp = await as('emp-89421');
    expect((await emp.call('POST', '/leave-requests', leave('emp-89421', { type: 'Ferie', partial: { mode: 'uscita', hours: 2 } }))).status).toBe(400);
    expect((await emp.call('POST', '/leave-requests', leave('emp-89421', { type: 'Permesso ROL', endDate: addDays(TODAY, 13), partial: { mode: 'uscita', hours: 2 } }))).status).toBe(400);
    expect((await emp.call('POST', '/leave-requests', leave('emp-89421', { type: 'Permesso ROL', partial: { mode: 'uscita', hours: 8 } }))).status).toBe(400);
    await capo.call('PUT', '/shifts', { employeeId: 'emp-89421', day: 'Ven', code: 'R' });
    expect((await emp.call('POST', '/leave-requests', leave('emp-89421', { type: 'Permesso ROL', partial: { mode: 'uscita', hours: 2 } }))).status).toBe(422);
  });

  it('non può approvare, gestire turni, listone, timbrature o paghe', async () => {
    const emp = await as('emp-89421');
    expect((await emp.call('POST', '/leave-requests/req-seed-1/decision', { decision: 'Approvato' })).status).toBe(403);
    expect((await emp.call('PUT', '/shifts', { employeeId: 'emp-89421', day: 'Sab', code: 'R' })).status).toBe(403);
    expect((await emp.call('POST', '/scans', { employeeId: 'emp-89421', target: 'TORNELLO', token: 'ABCDEF123456' })).status).toBe(403);
    const me = employee(await emp.state(), 'emp-89421');
    expect((await emp.call('PUT', '/employees/emp-89421', { ...me, overtimeHours: 999 })).status).toBe(403);
    expect((await emp.call('GET', '/hr/export.csv')).status).toBe(403);
    expect((await emp.call('GET', '/users')).status).toBe(403);
    expect((await emp.call('POST', '/admin/reset', {})).status).toBe(403);
  });
});

// ============================================================================
describe('ruolo CAPOREPARTO', () => {
  it('vede solo il proprio reparto', async () => {
    const s = await (await as('capo.presse')).state();
    expect(new Set(s.employees.map((e) => e.department))).toEqual(new Set(['PRESSE HF+TAGLIO']));
    expect(s.departments.map((d) => d.id)).toEqual(['PRESSE HF+TAGLIO']);
    expect(s.requests.every((r) => r.department === 'PRESSE HF+TAGLIO')).toBe(true);
  });

  it('approva le richieste del proprio reparto, non quelle degli altri', async () => {
    const capo = await as('capo.presse');
    const ok = await capo.call('POST', '/leave-requests/req-seed-1/decision', { decision: 'Approvato' });
    expect(ok.status).toBe(200);
    expect(ok.body.notice?.title).toBe('Richiesta approvata');
    // req-seed-3 è di WELDING LINE
    expect((await capo.call('POST', '/leave-requests/req-seed-3/decision', { decision: 'Approvato' })).status).toBe(403);
  });

  it('gestisce turni e listone del reparto ma non i dati paga', async () => {
    const capo = await as('capo.presse');
    expect((await capo.call('PUT', '/shifts', { employeeId: 'emp-89421', day: 'Sab', code: 'M' })).status).toBe(200);
    expect((await capo.call('PUT', '/shifts', { employeeId: 'emp-89461', day: 'Sab', code: 'M' })).status).toBe(403);

    const e = employee(await capo.state(), 'emp-89421');
    const res = await capo.call('PUT', '/employees/emp-89421', { ...e, role: 'Capoturno Presse', certs: ['RLS'], overtimeHours: 999, monthlyHours: 1 });
    expect(res.status).toBe(200);
    const after = employee(res.body.state, 'emp-89421');
    // mansione e ruoli di sicurezza li affida solo l'HR
    expect(after.role).toBe(e.role);
    expect(after.certs).toEqual(e.certs);
    expect(after.overtimeHours).toBe(e.overtimeHours); // ignorato: competenza HR
    expect(after.monthlyHours).toBe(e.monthlyHours);

    // non può spostare un lavoratore fuori dal proprio reparto né crearne altrove
    expect((await capo.call('PUT', '/employees/emp-89421', { ...e, department: 'OFFICE' })).status).toBe(403);
    const created = await capo.call('POST', '/employees', { ...e, id: undefined, code: 'EMP-90010', name: 'Nuovo Operatore', overtimeHours: 50 });
    expect(created.status).toBe(201);
    expect(employee(created.body.state, 'emp-90010')).toMatchObject({ overtimeHours: 0, role: JOB_ROLE_PENDING, certs: [] });
    // né il catalogo dei ruoli né le mansioni del reparto
    expect((await capo.call('POST', '/safety-roles', { name: 'Addetto evacuazione' })).status).toBe(403);
    expect((await capo.call('PUT', `/departments/${encodeURIComponent('PRESSE HF+TAGLIO')}/roles`, { roles: ['X'] })).status).toBe(403);
  });

  it('non accede a timbrature QR, paghe e account', async () => {
    const capo = await as('capo.presse');
    expect((await capo.call('POST', '/scans', { employeeId: 'emp-89421', target: 'TORNELLO', token: 'ABCDEF123456' })).status).toBe(403);
    expect((await capo.call('GET', '/hr/kpis')).status).toBe(403);
    expect((await capo.call('GET', '/hr/export.json')).status).toBe(403);
    expect((await capo.call('GET', '/users')).status).toBe(403);
  });
});

// ============================================================================
describe('ruolo CAPOTURNO', () => {
  it('ha il perimetro del caporeparto del suo reparto', async () => {
    const s = await (await as('capoturno.presse')).state();
    expect(s.departments.map((d) => d.id)).toEqual(['PRESSE HF+TAGLIO']);
    expect(new Set(s.employees.map((e) => e.department))).toEqual(new Set(['PRESSE HF+TAGLIO']));
  });

  it('non approva né rifiuta permessi e congedi', async () => {
    const turno = await as('capoturno.presse');
    expect((await turno.call('POST', '/leave-requests/req-seed-1/decision', { decision: 'Approvato' })).status).toBe(403);
    expect((await turno.call('POST', '/leave-requests/req-seed-1/decision', { decision: 'Rifiutato', reason: 'x' })).status).toBe(403);
    // la richiesta resta in attesa per il caporeparto
    expect((await turno.state()).requests.find((r) => r.id === 'req-seed-1')?.status).toBe('In attesa');
  });

  it('giustifica i ritardi: diretto oppure approvando la giustificativa del lavoratore', async () => {
    const turno = await as('capoturno.presse');
    const direct = await turno.call<MutationResponse<Justification>>('POST', '/justifications', { employeeId: 'emp-89422', date: TODAY, anomaly: 'Ritardo', reason: 'Ritardo trasporti / traffico', actualTime: '06:20', notes: 'treno soppresso' });
    expect(direct.status).toBe(201);
    expect(direct.body.result).toMatchObject({ anomaly: 'Ritardo', status: 'Approvato' });
    expect(direct.body.notice?.title).toBe('Ritardo giustificato');
    // fuori dal proprio reparto no
    expect((await turno.call('POST', '/justifications', { employeeId: 'emp-89461', date: TODAY, anomaly: 'Ritardo', reason: 'Visita medica', actualTime: '06:20', notes: '' })).status).toBe(403);

    const emp = await as('emp-89425');
    const sent = await emp.call<MutationResponse<Justification>>('POST', '/justifications', { employeeId: 'emp-89425', date: TODAY, anomaly: 'Ritardo', reason: 'Visita medica', actualTime: '06:30', notes: '' });
    expect(sent.status).toBe(201);
    expect(sent.body.result?.status).toBe('In attesa');
    const ok = await turno.call('POST', `/justifications/${sent.body.result!.id}/decision`, { decision: 'Approvato' });
    expect(ok.status).toBe(200);
    expect(ok.body.state.justifications.find((j) => j.id === sent.body.result!.id)?.status).toBe('Approvato');
  });

  it('non decide gli straordinari e non modifica il listone', async () => {
    const turno = await as('capoturno.laser');
    const s = await turno.state();
    const ot = detectOvertime(s.employees, s.attendance, s.shifts, s.overtimeDecisions)[0]!;
    expect(ot).toBeDefined();
    const res = await turno.call('POST', `/overtime/${encodeURIComponent(ot.key)}/decision`, { decision: 'Approvato' });
    expect(res.status).toBe(403);
    expect(s.overtimeDecisions[ot.key]).toBeUndefined();
  });

  it('guida la squadra del turno Mattino lun–ven', async () => {
    const s = await (await as('capoturno.laser')).state();
    const me = s.employees.find((e) => e.indirect && e.role === 'Capoturno')!;
    expect(s.shifts[me.id]?.Lun).toBe('M');
    const capo = s.employees.find((e) => e.indirect && e.role === 'Caporeparto')!;
    expect(s.shifts[capo.id]?.Lun).toBe('G');
  });
});

// ============================================================================
describe('capi come indiretti produttivi', () => {
  const leadOf = (s: Snapshot, role: string) => s.employees.find((e) => e.indirect && e.role === role && e.department === 'PRESSE HF+TAGLIO')!;

  it('caporeparto e capoturno hanno un codice dipendente e timbrano solo al tornello', async () => {
    const hr = await as('hr.admin');
    const s = await hr.state();
    const capo = leadOf(s, 'Caporeparto');
    const turno = leadOf(s, 'Capoturno');
    expect(capo.code).toMatch(/^EMP-\d+$/);
    expect(turno.code).toMatch(/^EMP-\d+$/);
    expect(capo.station).toBe('');
    const tornello = await hr.call('POST', '/scans', { employeeId: turno.id, target: 'TORNELLO', token: 'ABCDEF123456' });
    expect(tornello.status).toBe(201);
    const totem = await hr.call('POST', '/scans', { employeeId: turno.id, target: 'TOTEM', token: 'ABCDEF123457', station: 'PRESSA-HF-04' });
    expect(totem.status).toBe(400);
    // la soglia del 10% conta solo gli operatori produttivi
    const snap = s.stats.absenteeism['PRESSE HF+TAGLIO']!;
    expect(snap.total).toBe(s.employees.filter((e) => e.department === 'PRESSE HF+TAGLIO' && !e.indirect).length);
  });

  it('le richieste del capoturno le decide il caporeparto, quelle del caporeparto HR', async () => {
    const turnoC = await as('capoturno.presse');
    const capoC = await as('capo.presse');
    const hr = await as('hr.admin');
    const s = await hr.state();
    const turno = leadOf(s, 'Capoturno');
    const capo = leadOf(s, 'Caporeparto');

    const own = await turnoC.call<MutationResponse & { result?: { id: string } }>('POST', '/leave-requests', leave(turno.id));
    expect(own.status).toBe(201);
    const ok = await capoC.call('POST', `/leave-requests/${own.body.result!.id}/decision`, { decision: 'Approvato' });
    expect(ok.status).toBe(200);

    const mine = await capoC.call<MutationResponse & { result?: { id: string } }>('POST', '/leave-requests', leave(capo.id, { startDate: addDays(TODAY, 15), endDate: addDays(TODAY, 15) }));
    expect(mine.status).toBe(201);
    const self = await capoC.call('POST', `/leave-requests/${mine.body.result!.id}/decision`, { decision: 'Approvato' });
    expect(self.status).toBe(403);
    expect(self.body.notice?.message ?? self.body.notice?.title).toMatch(/HR/);
    expect((await hr.call('POST', `/leave-requests/${mine.body.result!.id}/decision`, { decision: 'Approvato' })).status).toBe(200);
  });
});

// ============================================================================
describe('ruolo HR', () => {
  it('vede tutti i reparti e i lavoratori', async () => {
    const s = await (await as('hr.admin')).state();
    expect(s.departments).toHaveLength(6);
    expect(s.employees.length).toBeGreaterThan(20);
  });

  it('gestisce le timbrature QR (doppio check)', async () => {
    const hr = await as('hr.admin');
    await hr.call('POST', '/scans', { employeeId: 'emp-89421', target: 'TORNELLO', token: 'ABCDEF123456' });
    const { status, body } = await hr.call('POST', '/scans', { employeeId: 'emp-89421', target: 'TOTEM', token: 'ABCDEF123456', station: 'PRESSA-HF-04' });
    expect(status).toBe(201);
    expect(body.state.attendance[`emp-89421|${TODAY}`]).toMatchObject({ turnstileIn: '10:00', totemIn: '10:00', totemStation: 'PRESSA-HF-04' });
    expect(employee(body.state, 'emp-89421').status).toBe('In Turno');
    // il QR del totem assegna la macchina: cambiando totem cambia la postazione nel listone
    const moved = await hr.call('POST', '/scans', { employeeId: 'emp-89421', target: 'TOTEM', token: 'ABCDEF123457', station: 'TAGLIO-02' });
    expect(employee(moved.body.state, 'emp-89421').station).toBe('TAGLIO-02');
    expect(moved.body.state.attendance[`emp-89421|${TODAY}`]?.totemStation).toBe('TAGLIO-02');
    // il dipendente vede le proprie timbrature
    const s = await (await as('emp-89421')).state();
    expect(s.scans).toHaveLength(3);
  });

  it('modifica i dati paga ed esporta le buste paga', async () => {
    const hr = await as('hr.admin');
    const e = employee(await hr.state(), 'emp-89421');
    const res = await hr.call('PUT', '/employees/emp-89421', { ...e, overtimeHours: 12.5 });
    expect(employee(res.body.state, 'emp-89421').overtimeHours).toBe(12.5);
    const csv = await fetch(`${base}/hr/export.csv?department=OFFICE`, { headers: { Cookie: hr.cookie! } });
    expect(csv.headers.get('content-disposition')).toContain('buste_paga_kpi_hr.csv');
    const text = await csv.text();
    expect(text).toContain('EMP-89471');
    expect(text).not.toContain('EMP-89421');
    const audit = await db.get<{ n: unknown }>("SELECT COUNT(*) AS n FROM audit_log WHERE action = 'payroll.export' AND user_id = 'u-hr-admin'");
    expect(Number(audit?.n)).toBe(1);
  });

  it('crea, disattiva e riattiva gli accessi', async () => {
    const hr = await as('hr.admin');
    const created = await hr.call<MutationResponse<UserAccount>>('POST', '/users', {
      username: 'Capo.Turno2',
      firstName: 'secondo',
      lastName: 'capo',
      password: 'PasswordSicura1',
      phone: '0039 333 123.4567',
      email: 'Capo.Turno2@Azienda.it',
      role: 'CAPOREPARTO',
      department: 'PRESSE HF+TAGLIO',
    });
    expect(created.status).toBe(201);
    const user = created.body.result as UserAccount;
    expect(user).toMatchObject({ username: 'capo.turno2', displayName: 'Secondo Capo', role: 'CAPOREPARTO', active: true, phone: '+393331234567', email: 'capo.turno2@azienda.it', onboarded: true });
    expect(JSON.stringify(created.body)).not.toMatch(/scrypt/);
    const capo2 = await as('capo.turno2', 'PasswordSicura1');
    expect((await capo2.state()).departments.map((d) => d.id)).toEqual(['PRESSE HF+TAGLIO']);

    expect((await hr.call('PATCH', `/users/${user.id}`, { active: false })).status).toBe(200);
    expect((await capo2.call('GET', '/state')).status).toBe(401); // sessioni chiuse
    expect((await anon().call('POST', '/auth/login', { username: 'capo.turno2', password: 'PasswordSicura1' })).status).toBe(401);
    expect((await hr.call('PATCH', '/users/u-hr-admin', { active: false })).status).toBe(409);

    // validazioni: telefono ed e-mail obbligatori alla creazione
    const contacts = { phone: '+39 333 1234567', email: 'nuovo@azienda.it', firstName: 'Nuovo', lastName: 'Utente' };
    expect((await hr.call('POST', '/users', { username: 'senza.contatti', password: 'PasswordSicura1', role: 'HR', firstName: 'A', lastName: 'B' })).status).toBe(400);
    expect((await hr.call('POST', '/users', { username: 'senza.mail', password: 'PasswordSicura1', role: 'HR', firstName: 'A', lastName: 'B', phone: contacts.phone })).status).toBe(400);
    expect((await hr.call('POST', '/users', { username: 'senza.nome', password: 'PasswordSicura1', role: 'HR', phone: contacts.phone, email: contacts.email })).status).toBe(400);
    const badPhone = await hr.call('POST', '/users', { username: 'tel.errato', password: 'PasswordSicura1', role: 'HR', ...contacts, phone: '12ab' });
    expect(badPhone.status).toBe(400);
    expect(badPhone.body.notice?.message).toMatch(/telefono/);
    expect((await hr.call('POST', '/users', { username: 'mail.errata', password: 'PasswordSicura1', role: 'HR', ...contacts, email: 'nome@' })).status).toBe(400);
    expect((await hr.call('POST', '/users', { username: 'x1', password: 'PasswordSicura1', role: 'HR', ...contacts })).status).toBe(400);
    expect((await hr.call('POST', '/users', { username: 'dip.senza', password: 'PasswordSicura1', role: 'DIPENDENTE', ...contacts })).status).toBe(400); // senza reparto
    expect((await hr.call('POST', '/users', { username: 'capo.senza', password: 'PasswordSicura1', role: 'CAPOREPARTO', ...contacts })).status).toBe(400);
    const presse = { department: 'PRESSE HF+TAGLIO', jobRole: 'Operatore Pressa Taglio' };
    expect((await hr.call('POST', '/users', { password: 'PasswordSicura1', role: 'DIPENDENTE', employeeId: 'emp-89421', ...contacts, ...presse })).status).toBe(409);
    // account univoci: il telefono è già di capo.turno2
    const dup = await hr.call('POST', '/users', { password: 'PasswordSicura1', role: 'DIPENDENTE', ...contacts, ...presse });
    expect(dup.status).toBe(409);
    expect(dup.body.notice?.title).toMatch(/Telefono già registrato/);
    expect((await hr.call('POST', '/users', { username: 'altro.capo', password: 'PasswordSicura1', role: 'CAPOREPARTO', department: 'OFFICE', ...contacts, phone: '+39 333 1111111', email: 'CAPO.TURNO2@azienda.it' })).status).toBe(409);
    // l'HR affida anche mansioni fuori elenco
    const free = await hr.call<MutationResponse<UserAccount>>('POST', '/users', { password: 'PasswordSicura1', role: 'DIPENDENTE', ...contacts, phone: '+39 333 7777777', ...presse, jobRole: 'Capo reparto presse HF+taglio' });
    expect(free.status, JSON.stringify(free.body)).toBe(201);
    expect(employee(free.body.state, free.body.result!.employeeId!).role).toBe('Capo reparto presse HF+taglio');
    const list = (await hr.call<UserAccount[]>('GET', '/users')).body;
    expect(list.length).toBeGreaterThan(25);
  });

  it("creare l'accesso di un dipendente aggiorna il listone del reparto scelto", async () => {
    const hr = await as('hr.admin');
    const before = (await hr.state()).employees;
    const created = await hr.call<MutationResponse<UserAccount>>('POST', '/users', {
      role: 'DIPENDENTE',
      firstName: 'giulia',
      lastName: 'verdi',
      phone: '+39 347 111 2233',
      email: 'giulia.verdi@example.com',
      department: 'MANUTENZIONE',
      jobRole: 'Manutentore Meccanico',
      password: 'PasswordSicura1',
    });
    const dept = (await hr.call<{ id: string; roles: string[]; stations: string[] }[]>('GET', '/departments')).body.find((d) => d.id === 'MANUTENZIONE');
    expect(dept?.roles).toContain('Manutentore Meccanico');
    expect(created.status).toBe(201);
    const account = created.body.result as UserAccount;
    const worker = created.body.state.employees.find((e) => e.id === account.employeeId);
    expect(worker).toMatchObject({ name: 'Giulia Verdi', department: 'MANUTENZIONE', role: 'Manutentore Meccanico', station: '', phone: '+393471112233', email: 'giulia.verdi@example.com', status: 'In Servizio' });
    expect(account.username).toBe(worker?.code.toLowerCase()); // nome utente = matricola
    expect(created.body.state.employees.length).toBe(before.length + 1);
    expect(created.body.notice?.message).toMatch(/Aggiunto al listone MANUTENZIONE con matricola EMP-\d+/);
    expect(created.body.state.stats.absenteeism.MANUTENZIONE?.total).toBe(before.filter((e) => e.department === 'MANUTENZIONE' && !e.indirect).length + 1);
    // il nuovo dipendente entra e trova il questionario
    const giulia = await as(account.username, 'PasswordSicura1');
    expect((await giulia.call<MeResponse>('GET', '/auth/me')).body.user).toMatchObject({ onboarded: true, employeeId: worker?.id });
    expect((await (await as('capo.manutenzione')).state()).employees.some((e) => e.id === worker?.id)).toBe(true);
  });

  it('caporeparto e HR modificano i dati personali dalla scheda del lavoratore', async () => {
    const capo = await as('capo.presse');
    const rossi = (await capo.state()).employees.find((e) => e.id === 'emp-89421');
    const res = await capo.call<MutationResponse<{ phone?: string }>>('PUT', '/employees/emp-89421', { ...rossi, name: 'Alessandro Rossi Bianchi', phone: '+39 320 555 6666', email: 'ale@example.com' });
    expect(res.status).toBe(200);
    expect(res.body.state.employees.find((e) => e.id === 'emp-89421')).toMatchObject({ name: 'Alessandro Rossi Bianchi', phone: '+393205556666', email: 'ale@example.com' });
    // l'account del lavoratore segue nome e contatti
    const users = (await (await as('hr.admin')).call<UserAccount[]>('GET', '/users')).body;
    expect(users.find((u) => u.employeeId === 'emp-89421')).toMatchObject({ displayName: 'Alessandro Rossi Bianchi', phone: '+393205556666', email: 'ale@example.com' });
    expect((await capo.call('PUT', '/employees/emp-89421', { ...rossi, phone: '12' })).status).toBe(400);
    // fuori perimetro
    const laser = await as('capo.laser');
    expect((await laser.call('PUT', '/employees/emp-89421', { ...rossi, phone: '+39 320 555 6666' })).status).toBe(403);
  });

  it('il reset demo ricrea i dati e mantiene collegato chi lo ha chiesto', async () => {
    const hr = await as('hr.admin');
    await hr.call('POST', '/leave-requests', leave('emp-89421'));
    const res = await hr.call('POST', '/admin/reset', {});
    expect(res.status).toBe(200);
    const cookie = res.headers.get('set-cookie')?.split(';')[0];
    const again = client(cookie);
    expect((await again.state()).requests.some((r) => r.notes === 'test')).toBe(false);
  });
});

// ============================================================================
describe('gestione account HR', () => {
  it('un account creato dall\'HR è già salvato: al login niente questionario', async () => {
    const hr = await as('hr.admin');
    const res = await hr.call<MutationResponse<UserAccount>>('POST', '/users', {
      role: 'DIPENDENTE', firstName: 'Nuovo', lastName: 'Assunto', phone: '+39 333 111 2222', email: 'nuovo@azienda.it',
      department: 'OFFICE', jobRole: 'Buyer', password: 'PasswordSicura1',
    });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const emp = await as(res.body.result!.username, 'PasswordSicura1');
    const me = (await emp.call<MeResponse>('GET', '/auth/me')).body.user;
    expect(me.onboarded).toBe(true);
    // il questionario non si ripropone: i dati li cambia l'HR
    expect((await emp.call('POST', '/onboarding', { firstName: 'A', lastName: 'B', phone: '+39 333 111 2222', email: 'a@b.it', profile: { department: 'OFFICE', role: 'Buyer', certs: [] } })).status).toBe(409);
    // codice dipendente creato in automatico
    const st = await emp.state();
    expect(employee(st, me.employeeId!).code).toMatch(/^EMP-\d+$/);
    // anche gli account demo sono già completi
    expect((await (await as('capo.presse')).call<MeResponse>('GET', '/auth/me')).body.user.onboarded).toBe(true);
  });

  it('modifica dati, ruolo e reparto di qualsiasi account', async () => {
    const hr = await as('hr.admin');
    const users = (await hr.call<UserAccount[]>('GET', '/users')).body;
    const capo = users.find((u) => u.username === 'capo.presse')!;
    const r = await hr.call<MutationResponse<UserAccount>>('PATCH', `/users/${capo.id}`, { firstName: 'Paola', lastName: 'Neri', phone: '+39 340 000 1111', role: 'CAPOTURNO', department: 'OFFICE' });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body.result).toMatchObject({ displayName: 'Paola Neri', role: 'CAPOTURNO', department: 'OFFICE', phone: '+393400001111' });
    // dipendente: cambio reparto sposta il listone
    const rossi = users.find((u) => u.username === 'emp-89421')!;
    const moved = await hr.call('PATCH', `/users/${rossi.id}`, { department: 'OFFICE', jobRole: 'Buyer' });
    expect(moved.status, JSON.stringify(moved.body)).toBe(200);
    expect(employee(moved.body.state, 'emp-89421')).toMatchObject({ department: 'OFFICE', role: 'Buyer', station: '' });
    // cambiando di nuovo reparto la mansione resta; l'HR può affidarne una fuori elenco
    const back = await hr.call('PATCH', `/users/${rossi.id}`, { department: 'PRESSE HF+TAGLIO' });
    expect(employee(back.body.state, 'emp-89421')).toMatchObject({ department: 'PRESSE HF+TAGLIO', role: 'Buyer' });
    const lead = await hr.call('PATCH', `/users/${rossi.id}`, { jobRole: 'Capo reparto presse HF+taglio' });
    expect(employee(lead.body.state, 'emp-89421').role).toBe('Capo reparto presse HF+taglio');
    // email di un altro account: rifiutata
    expect((await hr.call('PATCH', `/users/${rossi.id}`, { email: users.find((u) => u.username === 'capo.laser')!.email })).status).toBe(409);
    // il dipendente resta dipendente; nessuno cambia il proprio ruolo
    expect((await hr.call('PATCH', `/users/${rossi.id}`, { role: 'HR' })).status).toBe(409);
    const me = users.find((u) => u.username === 'hr.admin')!;
    expect((await hr.call('PATCH', `/users/${me.id}`, { role: 'CAPOREPARTO', department: 'OFFICE' })).status).toBe(409);
    // solo l'HR
    const capoLaser = await as('capo.laser');
    expect((await capoLaser.call('PATCH', `/users/${rossi.id}`, { firstName: 'X', lastName: 'Y' })).status).toBe(403);
  });

  it('elimina un dimissionario: account e, a scelta, listone', async () => {
    const hr = await as('hr.admin');
    const users = (await hr.call<UserAccount[]>('GET', '/users')).body;
    const target = users.find((u) => u.username === 'emp-89422')!;
    expect((await (await as('capo.presse')).call('DELETE', `/users/${target.id}`, {})).status).toBe(403);
    const del = await hr.call('DELETE', `/users/${target.id}`, { removeFromRoster: true });
    expect(del.status, JSON.stringify(del.body)).toBe(200);
    expect(del.body.notice?.message).toMatch(/tolto dal listone/);
    expect(del.body.state.employees.some((e) => e.id === 'emp-89422')).toBe(false);
    expect(del.body.state.requests.some((r) => r.employeeId === 'emp-89422')).toBe(false);
    expect((await anon().call('POST', '/auth/login', { username: 'emp-89422', password: DEMO_PASSWORD })).status).toBe(401);
    // senza listone: il lavoratore resta, senza accesso
    const capo = users.find((u) => u.username === 'capoturno.office')!;
    expect((await hr.call('DELETE', `/users/${capo.id}`, {})).status).toBe(200);
    const me = users.find((u) => u.username === 'hr.admin')!;
    expect((await hr.call('DELETE', `/users/${me.id}`, {})).status).toBe(409);
  });
});

// ============================================================================
describe('accesso biometrico (Face ID / impronta)', () => {
  /** Autenticatore software: come la passkey di un telefono, con verifica utente */
  const device = () => {
    const priv = p256.utils.randomPrivateKey();
    const point = p256.getPublicKey(priv, false);
    // SPKI P-256: intestazione fissa + punto non compresso
    const spki = new Uint8Array([...fromHex('3059301306072a8648ce3d020106082a8648ce3d030107034200'), ...point]);
    let counter = 0;
    const host = new URL(base).host;
    const authData = (bump = true) => {
      if (bump) counter++;
      const rp = sha256(new TextEncoder().encode(new URL(base).hostname));
      return new Uint8Array([...rp, 0x05, (counter >>> 24) & 255, (counter >>> 16) & 255, (counter >>> 8) & 255, counter & 255]);
    };
    const client = (type: string, challenge: string, origin = `http://${host}`) => new TextEncoder().encode(JSON.stringify({ type, challenge, origin }));
    return {
      id: toB64url(sha256(point)),
      register: (challenge: string) => ({ publicKey: toB64url(spki), clientDataJSON: toB64url(client('webauthn.create', challenge)), authenticatorData: toB64url(authData(false)), label: 'iPhone' }),
      sign: (challenge: string, opts: { origin?: string; counter?: number } = {}) => {
        if (opts.counter !== undefined) counter = opts.counter - 1;
        const ad = authData();
        const cd = client('webauthn.get', challenge, opts.origin);
        const sig = p256.sign(sha256(new Uint8Array([...ad, ...sha256(cd)])), priv).toDERRawBytes();
        return { clientDataJSON: toB64url(cd), authenticatorData: toB64url(ad), signature: toB64url(sig) };
      },
    };
  };

  it('attiva la passkey e accede senza password', async () => {
    const emp = await as('emp-89421');
    const phone = device();
    const opts = (await emp.call<{ challenge: string; excludeCredentials: string[] }>('POST', '/auth/biometric/register-options', {})).body;
    const reg = await emp.call('POST', '/auth/biometric/register', { id: phone.id, ...phone.register(opts.challenge) });
    expect(reg.status, JSON.stringify(reg.body)).toBe(201);
    expect((await emp.call<unknown[]>('GET', '/auth/biometric')).body).toHaveLength(1);

    const { challenge } = (await anon().call<{ challenge: string }>('POST', '/auth/biometric/login-options', {})).body;
    const login = await anon().call<MeResponse>('POST', '/auth/biometric/login', { id: phone.id, ...phone.sign(challenge) });
    expect(login.status, JSON.stringify(login.body)).toBe(200);
    expect(login.body.user).toMatchObject({ username: 'emp-89421', onboarded: true });
    const cookie = login.headers.get('set-cookie')?.split(';')[0];
    expect((await client(cookie).call<MeResponse>('GET', '/auth/me')).body.user.username).toBe('emp-89421');

    // la stessa sfida non si riusa
    expect((await anon().call('POST', '/auth/biometric/login', { id: phone.id, ...phone.sign(challenge) })).status).toBe(401);
    // origine diversa, firma alterata, contatore che torna indietro: rifiutati
    const c2 = (await anon().call<{ challenge: string }>('POST', '/auth/biometric/login-options', {})).body.challenge;
    expect((await anon().call('POST', '/auth/biometric/login', { id: phone.id, ...phone.sign(c2, { origin: 'https://evil.example' }) })).status).toBe(401);
    const c3 = (await anon().call<{ challenge: string }>('POST', '/auth/biometric/login-options', {})).body.challenge;
    const forged = { ...phone.sign(c3), signature: phone.sign(c3).signature.replace(/^.{4}/, 'AAAA') };
    expect((await anon().call('POST', '/auth/biometric/login', { id: phone.id, ...forged })).status).toBe(401);
    const c4 = (await anon().call<{ challenge: string }>('POST', '/auth/biometric/login-options', {})).body.challenge;
    expect((await anon().call('POST', '/auth/biometric/login', { id: phone.id, ...phone.sign(c4, { counter: 1 }) })).status).toBe(401);
  });

  it('un account eliminato o disattivato non entra più con la biometria', async () => {
    const emp = await as('emp-89425');
    const phone = device();
    const opts = (await emp.call<{ challenge: string }>('POST', '/auth/biometric/register-options', {})).body;
    expect((await emp.call('POST', '/auth/biometric/register', { id: phone.id, ...phone.register(opts.challenge) })).status).toBe(201);
    const hr = await as('hr.admin');
    const u = (await hr.call<UserAccount[]>('GET', '/users')).body.find((x) => x.username === 'emp-89425')!;
    await hr.call('PATCH', `/users/${u.id}`, { active: false });
    const c = (await anon().call<{ challenge: string }>('POST', '/auth/biometric/login-options', {})).body.challenge;
    expect((await anon().call('POST', '/auth/biometric/login', { id: phone.id, ...phone.sign(c) })).status).toBe(401);
    await hr.call('DELETE', `/users/${u.id}`, {});
    const c2 = (await anon().call<{ challenge: string }>('POST', '/auth/biometric/login-options', {})).body.challenge;
    const r = await anon().call('POST', '/auth/biometric/login', { id: phone.id, ...phone.sign(c2) });
    expect(r.status).toBe(401);
    expect(r.body.notice?.title).toBe('Dispositivo non riconosciuto');
  });

  it('rifiuta una passkey senza verifica biometrica (flag UV)', () => {
    const challenge = 'abc';
    const host = 'app.example';
    const authData = new Uint8Array([...sha256(new TextEncoder().encode('app.example')), 0x01, 0, 0, 0, 0]);
    const cd = toB64url(new TextEncoder().encode(JSON.stringify({ type: 'webauthn.create', challenge, origin: 'https://app.example' })));
    expect(() => verifyRegistration({ publicKey: 'AA', clientDataJSON: cd, authenticatorData: toB64url(authData) }, { challenge, host })).toThrow(/Face ID o impronta/);
  });
});

// ============================================================================
describe('regole di business', () => {
  it('rifiuta automaticamente oltre il 10% senza ore in busta paga', async () => {
    const emp = await as('emp-89441'); // QUALITA': 1/10 in malattia fino a ven 4/12
    const day = addDays(TODAY, 3);
    const { status, body } = await emp.call('POST', '/leave-requests', leave('emp-89441', { startDate: day, endDate: day }));
    expect(status).toBe(201);
    expect(body.result).toMatchObject({ status: 'Rifiutato (Auto 10%)', hours: 0 });
    expect((body.result as { reason: string }).reason).toMatch(/20\.0%/);
  });

  it('applica la soglia a ogni giorno del periodo richiesto', async () => {
    const emp = await as('emp-89421'); // Presse: 8–10/12 già 2 assenti su 20
    const res = await emp.call('POST', '/leave-requests', leave('emp-89421', { startDate: '2026-12-07', endDate: '2026-12-11' }));
    expect(res.body.result).toMatchObject({ status: 'Rifiutato (Auto 10%)' });
    expect((res.body.result as { reason: string }).reason).toMatch(/08 dic/);
  });

  it('rifiuta automaticamente i permessi chiesti meno di 48 ore prima del turno', async () => {
    const emp = await as('emp-89421');
    const tomorrow = addDays(TODAY, 1);
    const res = await emp.call('POST', '/leave-requests', leave('emp-89421', { type: 'Permesso ROL', startDate: tomorrow, endDate: tomorrow }));
    expect(res.status).toBe(201);
    expect(res.body.notice?.title).toBe('Rifiutato (Auto preavviso)');
    expect(res.body.result).toMatchObject({ status: 'Rifiutato (Auto preavviso)', hours: 0 });
    expect((res.body.result as { reason: string }).reason).toMatch(/almeno 48 ore prima/);
    // giovedì 3/12 alle 06:00 (turno M): da martedì 10:00 mancano 44 ore → rifiutato anche se mancano "2 giorni"
    const thu = addDays(TODAY, 2);
    expect((await emp.call('POST', '/leave-requests', leave('emp-89421', { startDate: thu, endDate: thu }))).body.result).toMatchObject({ status: 'Rifiutato (Auto preavviso)' });
    // la richiesta respinta non occupa posti nella soglia
    expect(res.body.state.stats.calendar['PRESSE HF+TAGLIO']?.[tomorrow]).toBe(0);
    // la malattia non richiede preavviso
    const sick = await emp.call('POST', '/leave-requests', leave('emp-89421', { type: 'Malattia', startDate: tomorrow, endDate: tomorrow }));
    expect(sick.body.result).toMatchObject({ status: 'In attesa' });
  });

  it('notifica al lavoratore i rifiuti automatici e quelli del caporeparto', async () => {
    const emp = await as('emp-89422'); // Sara Esposito, PRESSE
    const tomorrow = addDays(TODAY, 1);
    const auto = await emp.call('POST', '/leave-requests', leave('emp-89422', { type: 'Permesso ROL', startDate: tomorrow, endDate: tomorrow }));
    expect(auto.body.state.notifications[0]).toMatchObject({ kind: 'rifiuto', employeeId: 'emp-89422' });
    expect(auto.body.state.notifications[0]?.message).toMatch(/48 ore/);

    const capo = await as('capo.presse');
    await capo.call('POST', '/leave-requests/req-seed-1/decision', { decision: 'Rifiutato', reason: 'Picco produttivo' });
    expect((await capo.state()).notifications).toEqual([]); // il caporeparto non riceve le notifiche dei lavoratori
    const mine = (await emp.state()).notifications;
    expect(mine).toHaveLength(2);
    expect(mine[0]).toMatchObject({ kind: 'rifiuto', title: 'Ferie rifiutato dal caporeparto' });
    expect(mine[0]?.message).toMatch(/Picco produttivo/);
    // un collega non vede le notifiche altrui
    expect((await (await as('emp-89421')).state()).notifications).toEqual([]);

    const read = await emp.call('POST', '/notifications/read', {});
    expect(read.status).toBe(200);
    expect(read.body.state.notifications.every((n) => n.readAt)).toBe(true);
    // l'HR non è un lavoratore: niente notifiche personali (i capi sì, timbrano anche loro)
    expect((await (await as('hr.admin')).call('POST', '/notifications/read', {})).status).toBe(403);
  });

  it('invia il promemoria 10 minuti prima del turno, una sola volta e solo da lunedì a venerdì', async () => {
    const at = (iso: string, hh: number, mm: number) => {
      const [y, m, d] = iso.split('-').map(Number);
      return new Date(y!, m! - 1, d!, hh, mm);
    };
    const run = (now: Date) => createServices(db, () => now).runShiftReminders();
    const rossi = async () => (await repo.notificationsFor(db, 'emp-89421')).filter((n) => n.kind === 'turno');
    expect(await run(at(TODAY, 5, 40))).toBe(0);
    expect(await run(at(TODAY, 5, 52))).toBeGreaterThan(0); // tutti i turni M delle 06:00
    expect(await rossi()).toHaveLength(1);
    expect((await rossi())[0]?.title).toBe('Il tuo turno inizia tra 10 minuti');
    expect(await run(at(TODAY, 5, 55))).toBe(0); // nessun doppione
    expect(await rossi()).toHaveLength(1);
    // sabato: nessun promemoria anche per chi ha il turno M
    expect(await run(at('2026-12-05', 5, 55))).toBe(0);
    // malattia in corso (Qualità, turno G 08:00): nessun promemoria
    await run(at(TODAY, 7, 52));
    expect(await repo.notificationsFor(db, 'emp-89443')).toEqual([]);
    expect((await repo.notificationsFor(db, 'emp-89441')).filter((n) => n.kind === 'turno')).toHaveLength(1);
  });

  it('in demo invia un promemoria di prova del prossimo turno', async () => {
    const res = await (await as('emp-89421')).call('POST', '/notifications/test-reminder', {});
    expect(res.status).toBe(200);
    expect(res.body.state.notifications[0]).toMatchObject({ kind: 'turno', title: 'Il tuo turno inizia tra 10 minuti (prova)' });
    expect(res.body.state.notifications[0]?.message).toMatch(/Mattino 06:00–14:00/);
  });

  it('accetta solo richieste che iniziano e finiscono in un giorno lavorativo', async () => {
    const emp = await as('emp-89421');
    const saturday = '2026-12-12';
    expect((await emp.call('POST', '/leave-requests', leave('emp-89421', { startDate: saturday, endDate: saturday }))).status).toBe(400);
    expect((await emp.call('POST', '/leave-requests', leave('emp-89421', { startDate: '2026-12-11', endDate: '2026-12-14' }))).status).toBe(201);
  });

  it('il rifiuto del manager libera il posto nella soglia', async () => {
    const capo = await as('capo.presse');
    expect((await capo.call('POST', '/leave-requests', leave('emp-89421'))).body.result).toMatchObject({ status: 'In attesa' });
    expect((await capo.call('POST', '/leave-requests', leave('emp-89423'))).body.result).toMatchObject({ status: 'Rifiutato (Auto 10%)' });
    await capo.call('POST', '/leave-requests/req-seed-1/decision', { decision: 'Rifiutato', reason: 'Picco produttivo' });
    expect((await capo.call('POST', '/leave-requests', leave('emp-89423'))).body.result).toMatchObject({ status: 'In attesa' });
  });

  it("l'approvazione registra ore e saldo; seconda decisione → 409; saldo insufficiente → 422", async () => {
    const emp = await as('emp-89421');
    const created = await emp.call('POST', '/leave-requests', leave('emp-89421'));
    const before = employee(created.body.state, 'emp-89421');
    const id = (created.body.result as { id: string }).id;
    const capo = await as('capo.presse');
    expect((await capo.call('POST', `/leave-requests/${id}/decision`, { decision: 'Approvato' })).status).toBe(200);
    const after = employee(await emp.state(), 'emp-89421');
    expect(after.otherAbsenceHours).toBe(before.otherAbsenceHours + 8);
    expect(after.balances.vacationHours).toBe(before.balances.vacationHours - 8);
    expect((await capo.call('POST', `/leave-requests/${id}/decision`, { decision: 'Rifiutato' })).status).toBe(409);
    expect((await emp.call('POST', '/leave-requests', leave('emp-89421', { type: 'Legge 104/92' }))).status).toBe(422);
  });

  it('valida gli input', async () => {
    const hr = await as('hr.admin');
    expect((await hr.call('POST', '/leave-requests', leave('emp-89421', { startDate: '01/12/2026' }))).status).toBe(400);
    expect((await hr.call('POST', '/leave-requests', leave('emp-89421', { type: 'Vacanza' }))).status).toBe(400);
    expect((await hr.call('POST', '/leave-requests', leave('non-esiste'))).status).toBe(404);
    expect((await hr.call('POST', '/scans', { employeeId: 'emp-89421', target: 'TORNELLO', token: 'x' })).status).toBe(400);
    expect((await hr.call('GET', '/hr/kpis?department=XYZ')).status).toBe(400);
  });

  it('giustificativa: invio dal dipendente, approvazione del caporeparto, niente duplicati', async () => {
    const emp = await as('emp-89421');
    const s = await emp.state();
    const rec = Object.values(s.attendance).find((a) => a.turnstileIn && !a.turnstileOut && a.date < TODAY)!;
    const input = { employeeId: 'emp-89421', date: rec.date, anomaly: 'Mancata Uscita', reason: 'Dimenticanza Badge / QR', actualTime: '14:05', notes: '' };
    const sent = await emp.call('POST', '/justifications', input);
    expect(sent.status).toBe(201);
    expect((await emp.call('POST', '/justifications', input)).status).toBe(409);
    const capo = await as('capo.presse');
    const { body } = await capo.call('POST', `/justifications/${(sent.body.result as { id: string }).id}/decision`, { decision: 'Approvato' });
    expect(body.state.attendance[`emp-89421|${rec.date}`]).toMatchObject({ turnstileOut: '14:05', justified: true });
  });

  it('straordinario: approvazione e storno dal caporeparto del reparto', async () => {
    const hr = await as('hr.admin');
    const s = await hr.state();
    const ot = detectOvertime(s.employees, s.attendance, s.shifts, s.overtimeDecisions).find((o) => o.department === 'PRESSE HF+TAGLIO')
      ?? detectOvertime(s.employees, s.attendance, s.shifts, s.overtimeDecisions)[0]!;
    const before = employee(s, ot.employeeId).overtimeHours;
    const key = encodeURIComponent(ot.key);
    const ok = await hr.call('POST', `/overtime/${key}/decision`, { decision: 'Approvato' });
    expect(employee(ok.body.state, ot.employeeId).overtimeHours).toBe(before + ot.extraHours);
    expect((await hr.call('POST', `/overtime/${key}/decision`, { decision: 'Approvato' })).status).toBe(409);
    const ko = await hr.call('POST', `/overtime/${key}/decision`, { decision: 'Rifiutato' });
    expect(employee(ko.body.state, ot.employeeId).overtimeHours).toBe(before);
  });
});

// ============================================================================
describe('registrazione dei nuovi lavoratori', () => {
  const nuovo = { firstName: 'giulia', lastName: 'verdi', phone: '+39 345 111 2233', email: 'Giulia.Verdi@Example.com', department: 'WELDING LINE', password: 'PasswordSicura1' };

  it('crea un lavoratore nel listone del reparto scelto ed entra subito', async () => {
    const res = await anon().call<RegisterResponse>('POST', '/auth/register', nuovo);
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const { user, notice } = res.body;
    expect(user).toMatchObject({ role: 'DIPENDENTE', displayName: 'Giulia Verdi', email: 'giulia.verdi@example.com', phone: '+393451112233', onboarded: true });
    expect(user.username).toMatch(/^emp-\d+$/);
    expect(notice.message).toMatch(/WELDING LINE/);
    // la sessione è già aperta: vede solo sé stessa, con mansione e ruoli da assegnare
    const me = client(res.headers.get('set-cookie')?.split(';')[0]);
    const s = await me.state();
    expect(s.employees).toHaveLength(1);
    expect(s.employees[0]).toMatchObject({ id: user.employeeId, department: 'WELDING LINE', role: JOB_ROLE_PENDING, certs: [], station: '' });
    expect(s.shifts[user.employeeId!]).toBeDefined();
    // accede con la matricola o con l'email
    expect((await anon().call('POST', '/auth/login', { username: user.username, password: nuovo.password })).status).toBe(200);
    expect((await anon().call('POST', '/auth/login', { username: 'GIULIA.VERDI@example.com', password: nuovo.password })).status).toBe(200);
    // il caporeparto lo trova nel listone
    expect((await (await as('capo.welding')).state()).employees.some((e) => e.id === user.employeeId)).toBe(true);
  });

  it('un account per persona: email e telefono non si riusano', async () => {
    expect((await anon().call('POST', '/auth/register', nuovo)).status).toBe(201);
    const sameMail = await anon().call<RegisterResponse>('POST', '/auth/register', { ...nuovo, phone: '+39 345 999 0000' });
    expect(sameMail.status).toBe(409);
    expect(sameMail.body.notice.title).toMatch(/Email già registrata/);
    const samePhone = await anon().call<RegisterResponse>('POST', '/auth/register', { ...nuovo, email: 'altra@example.com' });
    expect(samePhone.status).toBe(409);
    expect(samePhone.body.notice.title).toMatch(/Telefono già registrato/);
    // anche le email degli account già esistenti
    expect((await anon().call('POST', '/auth/register', { ...nuovo, phone: '+39 345 999 0001', email: 'paolo.ferri@workshift.example' })).status).toBe(409);
  });

  it('si sceglie solo il reparto: profilo e mansione inviati vengono ignorati', async () => {
    const res = await anon().call<RegisterResponse>('POST', '/auth/register', { ...nuovo, role: 'HR', jobRole: 'Capo reparto', certs: ['RLS'] });
    expect(res.status).toBe(201);
    expect(res.body.user.role).toBe('DIPENDENTE');
    const me = client(res.headers.get('set-cookie')?.split(';')[0]);
    expect((await me.state()).employees[0]).toMatchObject({ role: JOB_ROLE_PENDING, certs: [] });
    // e non può affidarsi una mansione da solo
    expect((await me.call('POST', '/safety-roles', { name: 'Capo' })).status).toBe(403);
  });

  it('valida i dati e si può chiudere', async () => {
    expect((await anon().call('POST', '/auth/register', { ...nuovo, department: undefined })).status).toBe(400);
    expect((await anon().call('POST', '/auth/register', { ...nuovo, department: 'CUCINA' })).status).toBe(400);
    expect((await anon().call('POST', '/auth/register', { ...nuovo, password: 'corta' })).status).toBe(400);
    expect((await anon().call('POST', '/auth/register', { ...nuovo, email: 'nome@' })).status).toBe(400);
    await stop();
    await start({ demo: false, registration: false });
    expect((await anon().call<AuthConfig>('GET', '/auth/config')).body).toEqual({ demo: false, registration: false });
    expect((await anon().call('POST', '/auth/register', nuovo)).status).toBe(403);
  });
});

// ============================================================================
describe('mansioni e ruoli di sicurezza (solo HR)', () => {
  it("l'HR affida mansione e ruoli a un lavoratore", async () => {
    const hr = await as('hr.admin');
    const e = employee(await hr.state(), 'emp-89421');
    const res = await hr.call('PUT', '/employees/emp-89421', { ...e, role: 'Capo reparto presse HF+taglio', certs: ['Primo Soccorso', 'Antincendio'] });
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(employee(res.body.state, 'emp-89421')).toMatchObject({ role: 'Capo reparto presse HF+taglio', certs: ['Primo Soccorso', 'Antincendio'] });
    // solo ruoli del catalogo
    expect((await hr.call('PUT', '/employees/emp-89421', { ...e, certs: ['Astronauta'] })).status).toBe(400);
  });

  it("l'HR gestisce il catalogo dei ruoli e le mansioni del reparto", async () => {
    const hr = await as('hr.admin');
    expect((await hr.state()).safetyRoles).toContain('Antincendio');
    const added = await hr.call('POST', '/safety-roles', { name: 'Addetto evacuazione' });
    expect(added.status).toBe(201);
    expect(added.body.state.safetyRoles).toContain('Addetto evacuazione');
    expect((await hr.call('POST', '/safety-roles', { name: 'addetto EVACUAZIONE' })).status).toBe(409);
    const e = employee(added.body.state, 'emp-89421');
    expect((await hr.call('PUT', '/employees/emp-89421', { ...e, certs: [...e.certs, 'Addetto evacuazione'] })).status).toBe(200);
    // eliminare un ruolo lo toglie anche ai lavoratori
    const removed = await hr.call('DELETE', `/safety-roles/${encodeURIComponent('Addetto evacuazione')}`, {});
    expect(removed.status).toBe(200);
    expect(removed.body.notice?.message).toMatch(/1 lavoratori/);
    expect(employee(removed.body.state, 'emp-89421').certs).not.toContain('Addetto evacuazione');
    expect((await hr.call('DELETE', `/safety-roles/${encodeURIComponent('Inesistente')}`, {})).status).toBe(404);

    const dept = encodeURIComponent('PRESSE HF+TAGLIO');
    const roles = await hr.call('PUT', `/departments/${dept}/roles`, { roles: ['Operatore Pressa HF', 'Capo reparto presse HF+taglio', 'Operatore Pressa HF'] });
    expect(roles.status).toBe(200);
    expect(roles.body.state.departments.find((d) => d.id === 'PRESSE HF+TAGLIO')?.roles).toEqual(['Operatore Pressa HF', 'Capo reparto presse HF+taglio']);
    // i lavoratori vedono il catalogo ma non lo modificano
    const emp = await as('emp-89421');
    expect((await emp.state()).safetyRoles.length).toBeGreaterThan(5);
    expect((await emp.call('DELETE', `/safety-roles/${encodeURIComponent('RLS')}`, {})).status).toBe(403);
  });

  it('la mansione affidata a un capo resta anche quando cambia il suo account', async () => {
    const hr = await as('hr.admin');
    const users = (await hr.call<UserAccount[]>('GET', '/users')).body;
    const capo = users.find((u) => u.username === 'capo.presse')!;
    const lead = employee(await hr.state(), capo.employeeId!);
    expect((await hr.call('PUT', `/employees/${lead.id}`, { ...lead, role: 'Capo reparto presse HF+taglio' })).status).toBe(200);
    const r = await hr.call('PATCH', `/users/${capo.id}`, { firstName: 'Paola', lastName: 'Neri' });
    expect(r.status).toBe(200);
    expect(employee(r.body.state, lead.id)).toMatchObject({ name: 'Paola Neri', role: 'Capo reparto presse HF+taglio' });
  });
});

// ============================================================================
describe('manager in sola lettura (tranne gli impiegati d’ufficio)', () => {
  const MANAGERS = ['plant.manager', 'quality.manager', 'production.manager', 'logistics.manager', 'project.manager'];

  it('i cinque manager accedono e vedono tutto come l’HR', async () => {
    const all = await (await as('hr.admin')).state();
    for (const username of MANAGERS) {
      const m = await as(username);
      const me = await m.call<MeResponse>('GET', '/auth/me');
      expect(me.body.user.role).toBe('MANAGER');
      const s = await m.state();
      expect(s.employees).toHaveLength(all.employees.length);
      expect(s.departments).toHaveLength(all.departments.length);
      expect(s.requests).toHaveLength(all.requests.length);
    }
  });

  it('non possono intervenire sui reparti produttivi: listone, turni, permessi, account, mansioni', async () => {
    const hr = await as('hr.admin');
    const s = await hr.state();
    const worker = s.employees.find((e) => e.department === 'PRESSE HF+TAGLIO' && !e.indirect)!;
    const created = await hr.call<MutationResponse<{ id: string }>>('POST', '/leave-requests', leave(worker.id));
    expect(created.status, JSON.stringify(created.body)).toBe(201);

    const m = await as('plant.manager');
    expect((await m.call('POST', `/leave-requests/${created.body.result!.id}/decision`, { decision: 'Approvato' })).status).toBe(403);
    expect((await m.call('POST', '/leave-requests', leave(worker.id))).status).toBe(403);
    expect((await m.call('PUT', '/shifts', { employeeId: worker.id, day: 'Ven', code: 'M' })).status).toBe(403);
    expect((await m.call('PUT', `/employees/${worker.id}`, { ...worker, monthlyHours: 100 })).status).toBe(403);
    expect((await m.call('GET', '/users')).status).toBe(403);
    expect((await m.call('POST', '/job-roles', { name: 'Prova' })).status).toBe(403);
    expect((await m.call('POST', '/safety-roles', { name: 'Prova' })).status).toBe(403);
    // niente è cambiato
    expect((await hr.state()).requests.find((r) => r.id === created.body.result!.id)?.status).toBe('In attesa');
  });

  it('decidono permessi e giustificative degli impiegati d’ufficio', async () => {
    const hr = await as('hr.admin');
    const s = await hr.state();
    const office = s.employees.find((e) => e.department === 'OFFICE')!;
    expect(office).toBeDefined();
    const created = await hr.call<MutationResponse<{ id: string }>>('POST', '/leave-requests', leave(office.id));
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    const m = await as('quality.manager');
    const ok = await m.call('POST', `/leave-requests/${created.body.result!.id}/decision`, { decision: 'Approvato' });
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);

    // giustificativa di un ritardo inviata dal manager per l'impiegato, poi decisa da un altro manager
    const j = await m.call<MutationResponse<{ id: string }>>('POST', '/justifications', { employeeId: office.id, date: addDays(TODAY, -1), anomaly: 'Ritardo', reason: 'Ritardo trasporti / traffico', actualTime: '08:20', notes: '' });
    expect(j.status, JSON.stringify(j.body)).toBe(201);
    expect((await (await as('logistics.manager')).call('POST', `/justifications/${j.body.result!.id}/decision`, { decision: 'Approvato' })).status).toBe(200);
  });

  it("l'HR crea un altro account manager senza reparto", async () => {
    const hr = await as('hr.admin');
    const res = await hr.call('POST', '/users', { role: 'MANAGER', firstName: 'Anna', lastName: 'Conti', phone: '+393491112233', email: 'anna.conti@workshift.example', username: 'hse.manager', password: 'Password-1234' });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect((await (await as('hse.manager', 'Password-1234')).call<MeResponse>('GET', '/auth/me')).body.user.role).toBe('MANAGER');
  });
});

// ============================================================================
describe('versione ufficiale vergine: account IT e dispositivi', () => {
  const IT = { firstName: 'Ivo', lastName: 'Tecnico', phone: '+393331112233', email: 'it@azienda.it', username: 'it.admin', password: 'password-it-1' };
  const setupIt = async (): Promise<Client> => {
    await stop();
    await start({ demo: false, virgin: true });
    const res = await anon().call<RegisterResponse>('POST', '/auth/setup', IT);
    expect(res.status).toBe(201);
    expect(res.body.user.role).toBe('IT');
    return client(res.headers.get('set-cookie')?.split(';')[0]);
  };

  it('azzeramento: nessun account né dato del personale, restano reparti e cataloghi', async () => {
    await stop();
    await start({ demo: false, virgin: true });
    expect(await repo.userCount(db)).toBe(0);
    const data = await (await import('./db')).loadState(db);
    expect(data.employees).toHaveLength(0);
    expect(data.requests).toHaveLength(0);
    expect(Object.keys(data.attendance)).toHaveLength(0);
    expect(data.devices).toHaveLength(0);
    expect(data.departments).toHaveLength(6);
    expect(data.departments.every((d) => d.stations.length === 0 && d.lead === 'Da nominare')).toBe(true);
    expect(data.jobRoles.length).toBeGreaterThan(0);
    expect(data.safetyRoles.length).toBeGreaterThan(0);
    // la schermata di accesso chiede la configurazione iniziale, senza account di prova
    const cfg = (await anon().call<AuthConfig>('GET', '/auth/config')).body;
    expect(cfg.setup).toBe(true);
    expect(cfg.demoAccounts).toBeUndefined();
  });

  it("primo avvio: si crea l'account IT una sola volta, poi la configurazione è chiusa", async () => {
    const it = await setupIt();
    expect((await anon().call<AuthConfig>('GET', '/auth/config')).body.setup).toBeUndefined();
    expect((await anon().call('POST', '/auth/setup', { ...IT, username: 'altro.it', email: 'altro@azienda.it', phone: '+393331112244' })).status).toBe(409);
    // l'IT non vede il personale
    const s = await it.state();
    expect(s.employees).toHaveLength(0);
    expect(s.departments).toHaveLength(6);
    // in demo la configurazione iniziale non esiste
    await stop();
    await start();
    expect((await anon().call<AuthConfig>('GET', '/auth/config')).body.setup).toBeUndefined();
    expect((await anon().call('POST', '/auth/setup', IT)).status).toBe(409);
  });

  it("l'IT codifica macchine con totem e tornelli; le macchine attive sono le postazioni del reparto", async () => {
    const it = await setupIt();
    const m = await it.call('POST', '/devices', { kind: 'MACCHINA', code: 'pressa hf 01', name: 'Pressa 400 t', department: 'PRESSE HF+TAGLIO', totem: 'totem-pressa-01' });
    expect(m.status).toBe(201);
    let s = m.body.state;
    const dev = s.devices.find((d) => d.code === 'PRESSA-HF-01')!;
    expect(dev.totem).toBe('TOTEM-PRESSA-01');
    expect(s.departments.find((d) => d.id === 'PRESSE HF+TAGLIO')!.stations).toEqual(['PRESSA-HF-01']);
    // codici unici tra macchine e totem, totem obbligatorio, verso del tornello obbligatorio
    expect((await it.call('POST', '/devices', { kind: 'MACCHINA', code: 'TOTEM-PRESSA-01', department: 'WELDING LINE', totem: 'TOTEM-X' })).status).toBe(409);
    expect((await it.call('POST', '/devices', { kind: 'MACCHINA', code: 'ROBOT-1', department: 'WELDING LINE' })).status).toBe(400);
    expect((await it.call('POST', '/devices', { kind: 'TORNELLO', code: 'TORNELLO-NORD' })).status).toBe(400);
    expect((await it.call('POST', '/devices', { kind: 'TORNELLO', code: 'TORNELLO-NORD', direction: 'INGRESSO_USCITA' })).status).toBe(201);
    // fuori servizio: la macchina esce dalle postazioni; spostata di reparto, segue il reparto
    s = (await it.call('PATCH', `/devices/${dev.id}`, { active: false })).body.state;
    expect(s.departments.find((d) => d.id === 'PRESSE HF+TAGLIO')!.stations).toEqual([]);
    s = (await it.call('PATCH', `/devices/${dev.id}`, { active: true, department: 'WELDING LINE' })).body.state;
    expect(s.departments.find((d) => d.id === 'WELDING LINE')!.stations).toEqual(['PRESSA-HF-01']);
    s = (await it.call('DELETE', `/devices/${dev.id}`, {})).body.state;
    expect(s.devices.map((d) => d.code)).toEqual(['TORNELLO-NORD']);
    expect(s.departments.find((d) => d.id === 'WELDING LINE')!.stations).toEqual([]);
  });

  it("l'IT crea il primo HR e gestisce solo account HR e IT; i dispositivi sono solo dell'IT", async () => {
    const it = await setupIt();
    const hrInput = { username: 'hr.rossi', firstName: 'Anna', lastName: 'Rossi', password: 'password-hr-1', role: 'HR', phone: '+393331112255', email: 'hr@azienda.it' };
    expect((await it.call('POST', '/users', hrInput)).status).toBe(201);
    expect((await it.call('POST', '/users', { ...hrInput, username: 'capo.x', role: 'CAPOREPARTO', department: 'WELDING LINE', phone: '+393331112266', email: 'c@azienda.it' })).status).toBe(403);
    const hr = await as('hr.rossi', 'password-hr-1');
    expect((await hr.call('POST', '/devices', { kind: 'TORNELLO', code: 'T-1', direction: 'INGRESSO' })).status).toBe(403);
    const users = (await it.call<UserAccount[]>('GET', '/users')).body;
    expect(users.map((u) => u.role).sort()).toEqual(['HR', 'IT']);
    // l'HR vede tutti gli account e può creare anche altri IT
    expect((await hr.call<UserAccount[]>('GET', '/users')).body).toHaveLength(2);
    // l'IT non può togliere o declassare l'HR in un ruolo che non gestisce
    const hrId = users.find((u) => u.role === 'HR')!.id;
    expect((await it.call('PATCH', `/users/${hrId}`, { role: 'CAPOTURNO', department: 'WELDING LINE' })).status).toBe(403);
  });

  it('ogni account registrato è scritto nel database: configurazione IT, IT → HR, registrazione del lavoratore, HR → caporeparto', async () => {
    const it = await setupIt();
    const p = (n: number) => `+3933300009${n}`;
    expect((await it.call('POST', '/users', { role: 'HR', firstName: 'Anna', lastName: 'Rossi', phone: p(2), email: 'hr@prova.test', username: 'prova.hr', password: 'prova-hr-1' })).status).toBe(201);
    const hr = await as('prova.hr', 'prova-hr-1');
    const code = (await hr.state()).companyCode!;
    const worker = { firstName: 'Ugo', lastName: 'Operaio', phone: p(3), email: 'op@prova.test', department: 'WELDING LINE', password: 'prova-op-1' };
    // registrazione del lavoratore: la richiesta viene salvata e aspetta l'HR
    const reg = await anon().call<PendingRegistrationResponse>('POST', '/auth/register', { ...worker, companyCode: code.toLowerCase().replace('-', ' ') });
    expect(reg.status).toBe(202);
    expect(await db.get('SELECT email, department FROM registration_requests')).toEqual({ email: 'op@prova.test', department: 'WELDING LINE' });
    const request = (await hr.state()).registrationRequests![0]!;
    expect((await hr.call('POST', `/registrations/${request.id}/approve`, {})).status).toBe(200);
    expect((await hr.call('POST', '/users', { role: 'CAPOREPARTO', department: 'WELDING LINE', firstName: 'Carlo', lastName: 'Capo', phone: p(4), email: 'capo@prova.test', username: 'prova.capo', password: 'prova-capo-1' })).status).toBe(201);
    // lettura diretta della tabella, come la vede Supabase
    const rows = await db.all<{ username: string; role: string; email: string; employee_id: string | null }>('SELECT username, role, email, employee_id FROM users ORDER BY username');
    const op = rows.find((r) => r.role === 'DIPENDENTE')!;
    expect(rows.map((r) => `${r.username}:${r.role}`)).toEqual(['it.admin:IT', op.username + ':DIPENDENTE', 'prova.capo:CAPOREPARTO', 'prova.hr:HR'].sort());
    expect(op.email).toBe('op@prova.test');
    expect(await db.get<{ department: string }>('SELECT department FROM employees WHERE id = ?', op.employee_id)).toEqual({ department: 'WELDING LINE' });
    expect(await db.get('SELECT COUNT(*) AS n FROM registration_requests')).toEqual({ n: 0 });
    // con gli account appena creati si entra davvero (il lavoratore con la sua email)
    await as('prova.capo', 'prova-capo-1');
    await as('op@prova.test', 'prova-op-1');
  });

  it('app sugli store: senza il codice aziendale non ci si registra, e si entra solo dopo l’approvazione HR', async () => {
    const it = await setupIt();
    const cfg = (await anon().call<AuthConfig>('GET', '/auth/config')).body;
    expect(cfg.approval).toBe(true);
    const code = (await it.state()).companyCode!;
    expect(code).toMatch(/^[A-Z2-9]{4}-[A-Z2-9]{4}$/);
    const worker = { firstName: 'Lia', lastName: 'Nuova', phone: '+393330001111', email: 'lia@prova.test', department: 'QUALITA\'', password: 'password-lia-1' };
    expect((await anon().call('POST', '/auth/register', worker)).status).toBe(403);
    expect((await anon().call('POST', '/auth/register', { ...worker, companyCode: 'AAAA-BBBB' })).status).toBe(403);
    expect((await anon().call('POST', '/auth/register', { ...worker, companyCode: code })).status).toBe(202);
    // stessa email due volte: fermata
    expect((await anon().call('POST', '/auth/register', { ...worker, phone: '+393330002222', companyCode: code })).status).toBe(409);
    // prima dell'approvazione: messaggio chiaro solo con la password giusta
    const early = await anon().call<ErrorResponse>('POST', '/auth/login', { username: 'lia@prova.test', password: 'password-lia-1' });
    expect(early.status).toBe(403);
    expect(early.body.notice.title).toBe('Registrazione in attesa');
    expect((await anon().call('POST', '/auth/login', { username: 'lia@prova.test', password: 'sbagliata-123' })).status).toBe(401);
    // l'IT vede il codice ma non le richieste e non può approvarle
    const fromIt = await it.state();
    expect(fromIt.registrationRequests).toBeUndefined();
    const id = (await db.get<{ id: string }>('SELECT id FROM registration_requests'))!.id;
    expect((await it.call('POST', `/registrations/${id}/approve`, {})).status).toBe(403);
    // HR: rifiuta → la richiesta sparisce e la persona non entra
    expect((await it.call('POST', '/users', { role: 'HR', firstName: 'Anna', lastName: 'Rossi', phone: '+393330003333', email: 'hr@prova.test', username: 'prova.hr', password: 'prova-hr-1' })).status).toBe(201);
    const hr = await as('prova.hr', 'prova-hr-1');
    expect((await hr.state()).registrationRequests).toHaveLength(1);
    expect((await hr.call('DELETE', `/registrations/${id}`, {})).status).toBe(200);
    expect((await hr.state()).registrationRequests).toHaveLength(0);
    expect((await anon().call('POST', '/auth/login', { username: 'lia@prova.test', password: 'password-lia-1' })).status).toBe(401);
    // nuovo codice: il vecchio non vale più
    const renewed = await hr.call<MutationResponse<string>>('POST', '/company-code', {});
    expect(renewed.body.result).not.toBe(code);
    expect((await anon().call('POST', '/auth/register', { ...worker, companyCode: code })).status).toBe(403);
    expect((await anon().call('POST', '/auth/register', { ...worker, companyCode: renewed.body.result })).status).toBe(202);
  });

  it('un impianto configurato prima del codice aziendale lo riceve al riavvio del server', async () => {
    const it = await setupIt();
    await db.run('DELETE FROM settings');
    expect((await it.state()).companyCode).toBeUndefined();
    const { createServices } = await import('./services');
    const code = await createServices(db, () => NOW).ensureCompanyCode();
    expect(code).toMatch(/^[A-Z2-9]{4}-[A-Z2-9]{4}$/);
    expect((await it.state()).companyCode).toBe(code);
    // la seconda volta resta lo stesso
    expect(await createServices(db, () => NOW).ensureCompanyCode()).toBe(code);
  });

  it('ognuno può eliminare il proprio account; la scheda di lavoro resta all’HR', async () => {
    const it = await setupIt();
    // l'unico account IT non può eliminarsi (nessuno configurerebbe più l'impianto)
    expect((await it.call('POST', '/auth/delete-account', { password: IT.password })).status).toBe(409);
    expect((await it.call('POST', '/users', { role: 'HR', firstName: 'Anna', lastName: 'Rossi', phone: '+393330003333', email: 'hr@prova.test', username: 'prova.hr', password: 'prova-hr-1' })).status).toBe(201);
    const hr = await as('prova.hr', 'prova-hr-1');
    const code = (await hr.state()).companyCode!;
    await anon().call('POST', '/auth/register', { firstName: 'Ugo', lastName: 'Operaio', phone: '+393330004444', email: 'op@prova.test', department: 'WELDING LINE', password: 'prova-op-1', companyCode: code });
    await hr.call('POST', `/registrations/${(await hr.state()).registrationRequests![0]!.id}/approve`, {});
    const op = await as('op@prova.test', 'prova-op-1');
    const employeeId = (await db.get<{ employee_id: string }>("SELECT employee_id FROM users WHERE email = 'op@prova.test'"))!.employee_id;
    expect((await op.call('POST', '/auth/delete-account', { password: 'sbagliata-1' })).status).toBe(403);
    const del = await op.call('POST', '/auth/delete-account', { password: 'prova-op-1' });
    expect(del.status).toBe(200);
    expect(await db.get("SELECT id FROM users WHERE email = 'op@prova.test'")).toBeUndefined();
    expect(await db.get('SELECT id FROM employees WHERE id = ?', employeeId)).toEqual({ id: employeeId });
    // la sessione non vale più e non si rientra
    expect((await op.call('GET', '/state')).status).toBe(401);
    expect((await anon().call('POST', '/auth/login', { username: 'op@prova.test', password: 'prova-op-1' })).status).toBe(401);
  });

  it('pagine pubbliche per gli store: informativa privacy ed eliminazione dell’account', async () => {
    const privacy = await fetch(`${base.replace(/\/api$/, "")}/privacy`);
    expect(privacy.status).toBe(200);
    expect(privacy.headers.get('content-type')).toContain('text/html');
    const html = await privacy.text();
    expect(html).toContain('Informativa privacy');
    expect(html).toContain('Eliminare l’account');
    const del = await (await fetch(`${base.replace(/\/api$/, "")}/elimina-account`)).text();
    expect(del).toContain('Elimina account');
  });

  it('demo: account IT e impianto di esempio (una macchina con totem per postazione, due tornelli)', async () => {
    const { ensureDemoDevices } = await import('./auth');
    await db.transaction(() => ensureDemoDevices(db, NOW));
    const it = await as('it.admin');
    const s = await it.state();
    const machines = s.devices.filter((d) => d.kind === 'MACCHINA');
    expect(machines.length).toBe(s.departments.reduce((n, d) => n + d.stations.length, 0));
    expect(s.devices.filter((d) => d.kind === 'TORNELLO').map((d) => d.direction).sort()).toEqual(['INGRESSO', 'USCITA']);
    expect((await anon().call<AuthConfig>('GET', '/auth/config')).body.demoAccounts!.some((a) => a.username === 'it.admin')).toBe(true);
  });
});

describe('gerarchia delle mansioni', () => {
  /** HR affida le mansioni: emp-89421 Responsabile Manutenzione, emp-89422 Manutentore, emp-89423 Manager di Plant */
  const assign = async () => {
    const hr = await as('hr.admin');
    const s = await hr.state();
    for (const [id, role] of [['emp-89421', 'Responsabile Manutenzione'], ['emp-89422', 'Manutentore'], ['emp-89423', 'Manager di Plant']] as const)
      expect((await hr.call('PUT', `/employees/${id}`, { ...employee(s, id), role })).status).toBe(200);
    return hr;
  };

  it("il catalogo contiene l'elenco delle mansioni con chi le gestisce", async () => {
    const s = await (await as('emp-89421')).state();
    expect(s.jobRoles).toHaveLength(18);
    expect(s.jobRoles.find((r) => r.name === 'Manutentore')?.manager).toBe('Responsabile Manutenzione');
    expect(s.jobRoles.find((r) => r.name === 'Responsabile Manutenzione')?.manager).toBe('Manager di Plant');
    expect(s.jobRoles.find((r) => r.name === 'Manager di Plant')?.manager).toBeUndefined();
  });

  it('il responsabile decide i permessi di chi gestisce, e chi sta sopra di lui anche', async () => {
    await assign();
    const sub = await as('emp-89422');
    const created = await sub.call<MutationResponse<{ id: string }>>('POST', '/leave-requests', leave('emp-89422'));
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    const reqId = created.body.result!.id;

    // il responsabile vede il manutentore e la sua richiesta; non vede gli altri colleghi
    const boss = await as('emp-89421');
    const st = await boss.state();
    expect(st.employees.map((e) => e.id).sort()).toEqual(['emp-89421', 'emp-89422']);
    expect(st.requests.some((r) => r.id === reqId)).toBe(true);
    // il manutentore non può decidere per il suo responsabile, né per sé
    expect((await sub.call('POST', `/leave-requests/${reqId}/decision`, { decision: 'Approvato' })).status).toBe(403);
    const ok = await boss.call('POST', `/leave-requests/${reqId}/decision`, { decision: 'Approvato' });
    expect(ok.status, JSON.stringify(ok.body)).toBe(200);

    // il Manager di Plant sta sopra a entrambi
    const plant = await as('emp-89423');
    expect((await plant.state()).employees.map((e) => e.id).sort()).toEqual(['emp-89421', 'emp-89422', 'emp-89423']);
    const second = await sub.call<MutationResponse<{ id: string }>>('POST', '/leave-requests', leave('emp-89422', { startDate: addDays(TODAY, 13), endDate: addDays(TODAY, 13) }));
    expect(second.status, JSON.stringify(second.body)).toBe(201);
    expect((await plant.call('POST', `/leave-requests/${second.body.result!.id}/decision`, { decision: 'Rifiutato' })).status).toBe(200);
  });

  it("l'HR cambia la gerarchia, senza giri", async () => {
    const hr = await assign();
    const enc = encodeURIComponent;
    // giro: il Manager di Plant non può dipendere dal Manutentore
    expect((await hr.call('PATCH', `/job-roles/${enc('Manager di Plant')}`, { manager: 'Manutentore' })).status).toBe(409);
    expect((await hr.call('PATCH', `/job-roles/${enc('Manutentore')}`, { manager: 'Inesistente' })).status).toBe(404);
    // il manutentore passa sotto al Manager di Plant: il Responsabile Manutenzione non lo gestisce più
    expect((await hr.call('PATCH', `/job-roles/${enc('Manutentore')}`, { manager: 'Manager di Plant' })).status).toBe(200);
    expect((await (await as('emp-89421')).state()).employees.map((e) => e.id)).toEqual(['emp-89421']);
    // nuova mansione e cancellazione: chi dipendeva passa al responsabile della mansione eliminata
    expect((await hr.call('POST', '/job-roles', { name: 'Caporeparto Verniciatura', manager: 'Responsabile Produzione' })).status).toBe(201);
    expect((await hr.call('POST', '/job-roles', { name: 'caporeparto verniciatura' })).status).toBe(409);
    const del = await hr.call('DELETE', `/job-roles/${enc('Responsabile Produzione')}`, {});
    expect(del.status).toBe(200);
    expect(del.body.state.jobRoles.find((r) => r.name === 'Caporeparto Verniciatura')?.manager).toBe('Manager di Plant');
    // solo l'HR
    const emp = await as('emp-89421');
    expect((await emp.call('POST', '/job-roles', { name: 'Capo di me stesso' })).status).toBe(403);
    expect((await emp.call('PATCH', `/job-roles/${enc('Manutentore')}`, { manager: null })).status).toBe(403);
  });
});

// ============================================================================
describe('questionario iniziale', () => {
  // account di versioni precedenti, senza dati: il questionario serve solo a loro
  beforeEach(async () => {
    await db.exec('UPDATE users SET onboarded_at = NULL; UPDATE employees SET onboarded_at = NULL');
  });

  const contacts = { firstName: 'Alessandro', lastName: 'Rossi', phone: '+39 333 765 4321', email: 'a.rossi@example.com' };
  const profile = { department: 'PRESSE HF+TAGLIO', role: 'Operatore Pressa Taglio', certs: ['Carrellista'] };

  it('al primo accesso il dipendente conferma i dati e aggiorna il listone', async () => {
    const emp = await as('emp-89421');
    expect((await emp.call<MeResponse>('GET', '/auth/me')).body.user.onboarded).toBe(false);
    expect((await emp.call('GET', '/departments')).body).toHaveLength(6);

    expect((await emp.call('POST', '/onboarding', contacts)).status).toBe(400); // dati del listone mancanti
    expect((await emp.call('POST', '/onboarding', { ...contacts, phone: '333', profile })).status).toBe(400);
    // email di un altro account: rifiutata (un account per persona)
    expect((await emp.call('POST', '/onboarding', { ...contacts, email: 'paolo.ferri@workshift.example', profile })).status).toBe(409);
    // mansione, ruoli e postazione non si dichiarano: anche se inviati vengono ignorati (li affida l'HR, la postazione il totem)

    const ok = await emp.call<MutationResponse<MeResponse['user']>>('POST', '/onboarding', { ...contacts, profile });
    expect(ok.status).toBe(200);
    expect(ok.body.result).toMatchObject({ onboarded: true, phone: '+393337654321', email: 'a.rossi@example.com' });
    expect(ok.body.notice?.message).not.toMatch(/mansione|postazione/);
    const me = ok.body.state.employees.find((e) => e.id === 'emp-89421');
    expect(me).toMatchObject({ role: 'Operatore Pressa HF', station: 'PRESSA-HF-04', certs: ['Antincendio', 'Carrellista'], phone: '+393337654321', email: 'a.rossi@example.com' });
    expect(me?.onboardedAt).toBeTruthy();
    expect((await emp.call<MeResponse>('GET', '/auth/me')).body.user.onboarded).toBe(true);

    // il caporeparto vede contatti e listone aggiornati
    const capo = await as('capo.presse');
    expect((await capo.state()).employees.find((e) => e.id === 'emp-89421')).toMatchObject({ role: 'Operatore Pressa HF', phone: '+393337654321' });
    // le modifiche successive del caporeparto non cancellano i contatti
    const edited = await capo.call<MutationResponse<{ phone?: string }>>('PUT', '/employees/emp-89421', { ...me, status: 'In Servizio' });
    expect(edited.status).toBe(200);
    expect(edited.body.result?.phone).toBe('+393337654321');
  });

  it('il cambio reparto dichiarato nel questionario sposta il lavoratore e le sue richieste', async () => {
    const emp = await as('emp-89421');
    const laser = { ...profile, department: 'LASER CUTTING+ SHOT BLASTING', role: 'Operatore Laser' };
    const dept = (await emp.call<{ id: string; roles: string[]; stations: string[] }[]>('GET', '/departments')).body.find((d) => d.id === laser.department);
    laser.role = dept?.roles[0] ?? '';
    expect((await emp.call('POST', '/onboarding', { ...contacts, profile: laser })).status).toBe(200);
    const capoLaser = await as('capo.laser');
    const s = await capoLaser.state();
    expect(s.employees.some((e) => e.id === 'emp-89421')).toBe(true);
    expect(s.requests.filter((r) => r.employeeId === 'emp-89421').every((r) => r.department === laser.department)).toBe(true);
    expect((await (await as('capo.presse')).state()).employees.some((e) => e.id === 'emp-89421')).toBe(false);
  });

  it('caporeparto e capoturno indicano il reparto a cui sono assegnati', async () => {
    const capo = await as('capo.presse');
    expect((await capo.call('POST', '/onboarding', contacts)).status).toBe(400); // reparto mancante
    expect((await capo.call<MeResponse>('GET', '/auth/me')).body.user.onboarded).toBe(false);
    const ok = await capo.call<MutationResponse<MeResponse['user']>>('POST', '/onboarding', { ...contacts, department: 'PRESSE HF+TAGLIO' });
    expect(ok.status).toBe(200);
    expect(ok.body.result).toMatchObject({ onboarded: true, department: 'PRESSE HF+TAGLIO', displayName: 'Alessandro Rossi' });
    // il listone del reparto mostra il caporeparto scelto
    expect(ok.body.state.departments.find((d) => d.id === 'PRESSE HF+TAGLIO')?.lead).toBe('Alessandro Rossi');

    // il capoturno sceglie un altro reparto: perimetro e listone seguono la scelta
    const turno = await as('capoturno.laser');
    const moved = await turno.call<MutationResponse<MeResponse['user']>>('POST', '/onboarding', { ...contacts, firstName: 'Sara', lastName: 'Fontana', phone: '+39 333 765 4322', email: 's.fontana@example.com', department: 'WELDING LINE' });
    expect(moved.status).toBe(200);
    expect(moved.body.result).toMatchObject({ role: 'CAPOTURNO', department: 'WELDING LINE' });
    expect(moved.body.notice?.message).toMatch(/LASER CUTTING\+ SHOT BLASTING → WELDING LINE/);
    const st = moved.body.state;
    expect(st.employees.length).toBeGreaterThan(0);
    expect(st.employees.every((e) => e.department === 'WELDING LINE')).toBe(true);
    // il capoturno non cambia il caporeparto mostrato sul reparto
    expect(st.departments.find((d) => d.id === 'WELDING LINE')?.lead).not.toBe('Sara Fontana');
  });

  it("l'HR inserisce solo i contatti", async () => {
    const hr = await as('hr.admin');
    const ok = await hr.call<MutationResponse<MeResponse['user']>>('POST', '/onboarding', { firstName: 'Ufficio', lastName: 'Personale', phone: '+41 79 123 45 67', email: 'hr@example.com', });
    expect(ok.status).toBe(200);
    expect(ok.body.result).toMatchObject({ onboarded: true, phone: '+41791234567', displayName: 'Ufficio Personale' });
    const users = (await hr.call<UserAccount[]>('GET', '/users')).body;
    expect(users.find((u) => u.username === 'hr.admin')?.onboarded).toBe(true);
    expect(users.find((u) => u.username === 'capo.laser')?.onboarded).toBe(false);
  });
});

describe('simulatore turni della demo', () => {
  it('genera le timbrature turno per turno senza toccare quelle reali', async () => {
    const demoMissedExit = Object.values(await repo.attendance(db)).find((r) => r.employeeId === 'emp-89421' && r.turnstileIn && !r.turnstileOut)!;
    expect(demoMissedExit).toBeDefined();
    expect(await simulateShifts(db, NOW)).toBeGreaterThan(0);
    expect(await simulateShifts(db, NOW)).toBe(0); // idempotente nello stesso minuto
    const later = new Date(2026, 11, 1, 15, 30);
    expect(await simulateShifts(db, later)).toBeGreaterThan(0); // fine turno M: uscite, inizio turno P: ingressi
    const att = await repo.attendance(db);
    expect(att[`emp-89421|${TODAY}`]).toBeUndefined(); // il lavoratore demo timbra dall'app
    expect(att[`${demoMissedExit.employeeId}|${demoMissedExit.date}`]?.turnstileOut).toBeUndefined(); // anomalia di prova intatta
    // i capi (indiretti) non passano mai dal totem
    const leads = (await repo.employees(db)).filter((e) => e.indirect).map((e) => att[`${e.id}|${TODAY}`]).filter(Boolean);
    expect(leads.length).toBeGreaterThan(0);
    expect(leads.every((r) => !r!.totemIn)).toBe(true);
  });
});

describe('infrastruttura', () => {
  it('notifica le modifiche via SSE solo ai client autenticati', async () => {
    expect((await anon().call('GET', '/events')).status).toBe(401);
    const hr = await as('hr.admin');
    const ctrl = new AbortController();
    const res = await fetch(`${base}/events`, { signal: ctrl.signal, headers: { Cookie: hr.cookie! } });
    const reader = res.body!.getReader();
    const dec = new TextDecoder();
    let buf = '';
    const waitFor = async (needle: string) => {
      while (!buf.includes(needle)) {
        const { value, done } = await reader.read();
        if (done) throw new Error('stream chiuso');
        buf += dec.decode(value);
      }
    };
    await waitFor('"version":1');
    await hr.call('PUT', '/shifts', { employeeId: 'emp-89421', day: 'Sab', code: 'M' });
    await waitFor('"version":2');
    ctrl.abort();
  });

  it.skipIf(PG)('persiste dati, utenti e schema tra un riavvio e l’altro', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'wsp-'));
    try {
      const path = join(dir, 'test.db');
      const first = openDatabase(path);
      await seedDatabase(first, buildSeed(TODAY));
      await seedDemoUsers(first, NOW);
      await first.close();
      const second = openDatabase(path);
      expect((second.raw.prepare('SELECT COUNT(*) AS n FROM users').get() as { n: number }).n).toBeGreaterThan(25);
      expect((second.raw.prepare('PRAGMA user_version').get() as { user_version: number }).user_version).toBe(MIGRATIONS.length);
      await second.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it.skipIf(PG)('migra un database della versione precedente senza perdere le richieste', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'wsp-'));
    try {
      const path = join(dir, 'v2.db');
      const { DatabaseSync } = createRequire(import.meta.url)('node:sqlite') as typeof import('node:sqlite');
      const old = new DatabaseSync(path);
      old.exec(`${MIGRATIONS[0]}${MIGRATIONS[1]} PRAGMA user_version = 2;`);
      old.exec(`INSERT INTO departments VALUES ('OFFICE', 'Lead', 12, '["Addetto Taglio","Altro"]', '[]', 0);
        INSERT INTO employees (id, code, name, department, role, station, status) VALUES ('e1', 'EMP-1', 'Uno', 'OFFICE', 'Addetto Taglio', 's', 'In Servizio');
        INSERT INTO leave_requests (id, employee_id, department, type, start_date, end_date, status, created_at) VALUES ('r1', 'e1', 'OFFICE', 'Ferie', '2026-12-07', '2026-12-07', 'Rifiutato (Auto 10%)', '2026-12-01');
        INSERT INTO users (id, username, display_name, password_hash, role, department, created_at) VALUES ('u1', 'capo.office', 'Lead', 'x', 'CAPOREPARTO', 'OFFICE', '2026-12-01');
        INSERT INTO sessions (token_hash, user_id, created_at, expires_at) VALUES ('t1', 'u1', '2026-12-01', '2099-01-01');`);
      old.close();
      const migrated = openDatabase(path);
      expect((migrated.raw.prepare('PRAGMA user_version').get() as { user_version: number }).user_version).toBe(MIGRATIONS.length);
      expect((await repo.requests(migrated)).map((r) => [r.id, r.status])).toEqual([['r1', 'Rifiutato (Auto 10%)']]);
      // v6: mansione rinominata in reparti e listone
      expect((await repo.departments(migrated))[0]).toEqual({ id: 'OFFICE', lead: 'Lead', roles: ['Operatore Pressa Taglio', 'Altro'], stations: [] });
      expect((await repo.employee(migrated, 'e1'))?.role).toBe('Operatore Pressa Taglio');
      // v7: utenti e sessioni conservati, nuovo ruolo capoturno ammesso (solo con reparto)
      expect(await repo.user(migrated, 'u1')).toMatchObject({ role: 'CAPOREPARTO', department: 'OFFICE' });
      expect((await repo.sessionUser(migrated, 't1', '2026-12-02'))?.id).toBe('u1');
      migrated.raw.prepare("INSERT INTO users (id, username, display_name, password_hash, role, department, created_at) VALUES ('u2', 'turno.office', 'Turno', 'x', 'CAPOTURNO', 'OFFICE', '2026-12-01')").run();
      expect(() => migrated.raw.prepare("INSERT INTO users (id, username, display_name, password_hash, role, created_at) VALUES ('u3', 'turno.x', 'X', 'x', 'CAPOTURNO', '2026-12-01')").run()).toThrow();
      migrated.raw.prepare("UPDATE leave_requests SET status = 'Rifiutato (Auto preavviso)' WHERE id = 'r1'").run();
      await migrated.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('salva le password solo come hash scrypt', async () => {
    const rows = await db.all<{ password_hash: string }>('SELECT password_hash FROM users');
    expect(rows.every((r) => r.password_hash.startsWith('scrypt$') && !r.password_hash.includes(DEMO_PASSWORD))).toBe(true);
  });
});
