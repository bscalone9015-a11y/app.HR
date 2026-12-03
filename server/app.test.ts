import { mkdtempSync, rmSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Server } from 'node:http';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { MutationResponse, Snapshot } from '../src/domain/api';
import { buildSeed } from '../src/domain/seed';
import { detectOvertime } from '../src/domain/rules';
import { toISODate, addDays } from '../src/lib/dates';
import { createApp } from './app';
import { openDatabase, seedDatabase, type Db } from './db';

// martedì 1 dicembre 2026, 10:00 ora locale
const NOW = new Date(2026, 11, 1, 10, 0, 0);
const TODAY = toISODate(NOW);
const clock = () => NOW;

let db: Db;
let server: Server;
let base: string;

const start = async (opts: { allowReset?: boolean; database?: Db } = {}) => {
  db = opts.database ?? openDatabase(':memory:');
  if (!opts.database) seedDatabase(db, buildSeed(TODAY));
  const app = createApp({ db, clock, allowReset: opts.allowReset ?? true });
  server = await new Promise<Server>((resolve) => {
    const s = app.listen(0, () => resolve(s));
  });
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/api`;
};

const call = async <T = MutationResponse>(method: string, path: string, body?: unknown) => {
  const res = await fetch(base + path, {
    method,
    headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, body: (await res.json()) as T & { notice?: { kind: string; title: string; message?: string } } };
};

const leave = (employeeId: string, extra: Record<string, unknown> = {}) => ({
  employeeId,
  type: 'Ferie',
  startDate: addDays(TODAY, 7),
  endDate: addDays(TODAY, 7),
  notes: 'test',
  ...extra,
});

const employee = (s: Snapshot, id: string) => s.employees.find((e) => e.id === id)!;

beforeEach(() => start());
afterEach(async () => {
  server.closeAllConnections();
  await new Promise((r) => server.close(r));
  db.close();
});

describe('API stato', () => {
  it('restituisce lo snapshot con i 6 reparti', async () => {
    const { status, body } = await call<Snapshot>('GET', '/state');
    expect(status).toBe(200);
    expect(body.departments).toHaveLength(6);
    expect(body.employees.length).toBeGreaterThan(20);
    expect(body.version).toBe(1);
  });

  it('risponde 404 sugli endpoint sconosciuti', async () => {
    const { status, body } = await call('GET', '/nope');
    expect(status).toBe(404);
    expect(body.notice?.title).toMatch(/non trovato/);
  });
});

describe('richieste di assenza e regola del 10%', () => {
  it('accetta una richiesta che porta il reparto al 10%', async () => {
    const { status, body } = await call('POST', '/leave-requests', leave('emp-89421'));
    expect(status).toBe(201);
    expect(body.result).toMatchObject({ status: 'In attesa', hours: 0 });
    expect(body.state.version).toBe(2);
  });

  it('rifiuta automaticamente oltre il 10% senza ore in busta paga', async () => {
    const before = employee((await call<Snapshot>('GET', '/state')).body, 'emp-89441');
    const { status, body } = await call('POST', '/leave-requests', leave('emp-89441'));
    expect(status).toBe(201);
    expect(body.result).toMatchObject({ status: 'Rifiutato (Auto 10%)', hours: 0 });
    expect(body.notice?.kind).toBe('warning');
    expect((body.result as { reason: string }).reason).toMatch(/20\.0%/);
    expect(employee(body.state, 'emp-89441').otherAbsenceHours).toBe(before.otherAbsenceHours);
    const audit = db.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE action = 'leave.auto_rejected'").get() as { n: number };
    expect(audit.n).toBe(1);
  });

  it('valida gli input', async () => {
    const r1 = await call('POST', '/leave-requests', leave('emp-89421', { startDate: '01/12/2026' }));
    expect(r1.status).toBe(400);
    expect(r1.body.notice?.message).toMatch(/startDate/);
    const r2 = await call('POST', '/leave-requests', leave('emp-89421', { endDate: addDays(TODAY, 1), startDate: addDays(TODAY, 3) }));
    expect(r2.status).toBe(400);
    const r3 = await call('POST', '/leave-requests', leave('emp-89421', { type: 'Vacanza' }));
    expect(r3.status).toBe(400);
    const r4 = await call('POST', '/leave-requests', leave('non-esiste'));
    expect(r4.status).toBe(404);
  });

  it('blocca richieste oltre il saldo disponibile', async () => {
    const { status, body } = await call('POST', '/leave-requests', leave('emp-89421', { type: 'Legge 104/92' }));
    expect(status).toBe(422);
    expect(body.notice?.title).toBe('Saldo insufficiente');
  });

  it("l'approvazione registra le ore e scala il saldo; una seconda decisione è rifiutata", async () => {
    const created = await call('POST', '/leave-requests', leave('emp-89421'));
    const before = employee(created.body.state, 'emp-89421');
    const id = (created.body.result as { id: string }).id;
    const { status, body } = await call('POST', `/leave-requests/${id}/decision`, { decision: 'Approvato' });
    expect(status).toBe(200);
    const after = employee(body.state, 'emp-89421');
    expect(after.otherAbsenceHours).toBe(before.otherAbsenceHours + 8);
    expect(after.balances.vacationHours).toBe(before.balances.vacationHours - 8);
    expect(body.result).toMatchObject({ status: 'Approvato', hours: 8 });
    const again = await call('POST', `/leave-requests/${id}/decision`, { decision: 'Rifiutato' });
    expect(again.status).toBe(409);
  });

  it('il rifiuto del manager libera il posto nella soglia', async () => {
    // Presse: 1 richiesta seed in attesa su 20. La seconda porta al 10% (ok), la terza al 15% (bloccata)
    expect((await call('POST', '/leave-requests', leave('emp-89421'))).body.result).toMatchObject({ status: 'In attesa' });
    expect((await call('POST', '/leave-requests', leave('emp-89423'))).body.result).toMatchObject({ status: 'Rifiutato (Auto 10%)' });
    // il manager rifiuta la richiesta seed in attesa → il reparto torna al 5%
    expect((await call('POST', '/leave-requests/req-seed-1/decision', { decision: 'Rifiutato', reason: 'Picco produttivo' })).status).toBe(200);
    const retry = await call('POST', '/leave-requests', leave('emp-89423'));
    expect(retry.body.result).toMatchObject({ status: 'In attesa' });
    expect(retry.body.state.requests.find((r) => r.id === 'req-seed-1')).toMatchObject({ status: 'Rifiutato', reason: 'Picco produttivo' });
  });
});

describe('presenze, giustificative e straordinari', () => {
  it('registra il doppio check tornello + totem', async () => {
    await call('POST', '/scans', { employeeId: 'emp-89421', target: 'TORNELLO', token: 'ABCDEF123456' });
    const { status, body } = await call('POST', '/scans', { employeeId: 'emp-89421', target: 'TOTEM', token: 'ABCDEF123456', station: 'PRESSA-HF-04' });
    expect(status).toBe(201);
    expect(body.state.attendance[`emp-89421|${TODAY}`]).toMatchObject({ turnstileIn: '10:00', totemIn: '10:00', totemStation: 'PRESSA-HF-04' });
    expect(employee(body.state, 'emp-89421').status).toBe('In Turno');
    expect(body.state.scans).toHaveLength(2);
  });

  it('rifiuta token QR malformati', async () => {
    const { status } = await call('POST', '/scans', { employeeId: 'emp-89421', target: 'TORNELLO', token: 'x' });
    expect(status).toBe(400);
  });

  it('la giustificativa approvata sana la timbratura e non è duplicabile', async () => {
    const state = (await call<Snapshot>('GET', '/state')).body;
    const rec = Object.values(state.attendance).find((a) => a.employeeId === 'emp-89421' && a.turnstileIn && !a.turnstileOut && a.date < TODAY)!;
    const input = { employeeId: 'emp-89421', date: rec.date, anomaly: 'Mancata Uscita', reason: 'Dimenticanza Badge / QR', actualTime: '14:05', notes: '' };
    const sent = await call('POST', '/justifications', input);
    expect(sent.status).toBe(201);
    expect((await call('POST', '/justifications', input)).status).toBe(409);
    const id = (sent.body.result as { id: string }).id;
    const { body } = await call('POST', `/justifications/${id}/decision`, { decision: 'Approvato' });
    expect(body.state.attendance[`emp-89421|${rec.date}`]).toMatchObject({ turnstileOut: '14:05', justified: true });
  });

  it('approva e poi storna uno straordinario', async () => {
    const state = (await call<Snapshot>('GET', '/state')).body;
    const ot = detectOvertime(state.employees, state.attendance, state.shifts, state.overtimeDecisions)[0]!;
    const before = employee(state, ot.employeeId).overtimeHours;
    const key = encodeURIComponent(ot.key);
    const ok = await call('POST', `/overtime/${key}/decision`, { decision: 'Approvato' });
    expect(employee(ok.body.state, ot.employeeId).overtimeHours).toBe(before + ot.extraHours);
    expect((await call('POST', `/overtime/${key}/decision`, { decision: 'Approvato' })).status).toBe(409);
    const ko = await call('POST', `/overtime/${key}/decision`, { decision: 'Rifiutato' });
    expect(employee(ko.body.state, ot.employeeId).overtimeHours).toBe(before);
    expect(ko.body.state.overtimeDecisions[ot.key]).toBe('Rifiutato');
  });
});

describe('listone, turni ed export', () => {
  const newWorker = {
    code: 'emp-90001',
    name: 'Mario Verdi',
    department: 'MANUTENZIONE',
    role: 'Tecnico PLC',
    station: 'OFFICINA-MANUT',
    certs: ['PES/PAV', 'PES/PAV'],
    status: 'In Servizio',
    monthlyHours: 168,
    sicknessHours: 0,
    otherAbsenceHours: 0,
    overtimeHours: 0,
    balances: { vacationHours: 160, rolHours: 72, law104Hours: 0 },
  };

  it('crea un lavoratore con turni di default e matricola normalizzata', async () => {
    const { status, body } = await call('POST', '/employees', newWorker);
    expect(status).toBe(201);
    const e = employee(body.state, 'emp-90001');
    expect(e).toMatchObject({ code: 'EMP-90001', certs: ['PES/PAV'] });
    expect(body.state.shifts['emp-90001']).toMatchObject({ Lun: 'G', Dom: 'R' });
    expect((await call('POST', '/employees', newWorker)).status).toBe(409);
  });

  it('sposta il lavoratore di reparto insieme alle sue richieste', async () => {
    const created = await call('POST', '/leave-requests', leave('emp-89421'));
    const e = employee(created.body.state, 'emp-89421');
    const { status, body } = await call('PUT', '/employees/emp-89421', { ...e, department: 'OFFICE' });
    expect(status).toBe(200);
    expect(body.state.requests.filter((r) => r.employeeId === 'emp-89421').every((r) => r.department === 'OFFICE')).toBe(true);
  });

  it('aggiorna un turno', async () => {
    const { body } = await call('PUT', '/shifts', { employeeId: 'emp-89421', day: 'Sab', code: 'M' });
    expect(body.state.shifts['emp-89421']?.Sab).toBe('M');
    expect((await call('PUT', '/shifts', { employeeId: 'emp-89421', day: 'Sab', code: 'X' })).status).toBe(400);
  });

  it('esporta CSV e JSON paghe filtrati', async () => {
    const csv = await fetch(`${base}/hr/export.csv?department=OFFICE`);
    expect(csv.headers.get('content-disposition')).toContain('buste_paga_kpi_hr.csv');
    const text = await csv.text();
    expect(text).toContain('EMP-89471');
    expect(text).not.toContain('EMP-89421');
    const json = (await (await fetch(`${base}/hr/export.json`)).json()) as { scope: string; lavoratori: unknown[] };
    expect(json.scope).toBe('Tutti i Reparti (Azienda)');
    expect((await fetch(`${base}/hr/kpis?department=XYZ`)).status).toBe(400);
  });
});

describe('infrastruttura', () => {
  it('notifica le modifiche via SSE', async () => {
    const ctrl = new AbortController();
    const res = await fetch(`${base}/events`, { signal: ctrl.signal });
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
    await call('PUT', '/shifts', { employeeId: 'emp-89421', day: 'Sab', code: 'M' });
    await waitFor('"version":2');
    ctrl.abort();
  });

  it('blocca il reset quando disabilitato', async () => {
    server.closeAllConnections();
    await new Promise((r) => server.close(r));
    db.close();
    await start({ allowReset: false });
    expect((await call('POST', '/admin/reset', {})).status).toBe(403);
  });

  it('persiste i dati su file tra un riavvio e l’altro', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'wsp-'));
    try {
      const path = join(dir, 'test.db');
      const first = openDatabase(path);
      seedDatabase(first, buildSeed(TODAY));
      first.prepare("UPDATE employees SET name = 'Persistito' WHERE id = 'emp-89421'").run();
      first.close();
      const second = openDatabase(path);
      const row = second.prepare("SELECT name FROM employees WHERE id = 'emp-89421'").get() as { name: string };
      expect(row.name).toBe('Persistito');
      expect((second.prepare('PRAGMA user_version').get() as { user_version: number }).user_version).toBe(1);
      second.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('esegue rollback se un’operazione fallisce a metà', async () => {
    const before = (await call<Snapshot>('GET', '/state')).body.requests.length;
    // giustificativa per un dipendente inesistente: nessuna riga scritta
    expect((await call('POST', '/justifications', { employeeId: 'ghost', date: TODAY, anomaly: 'Mancata Uscita', reason: 'Dimenticanza Badge / QR', actualTime: '14:00', notes: '' })).status).toBe(404);
    expect((await call<Snapshot>('GET', '/state')).body.requests.length).toBe(before);
  });
});
