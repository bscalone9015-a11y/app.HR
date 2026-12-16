// ---------------------------------------------------------------------------
// "Server" della demo nel browser: stesse rotte, validazione, permessi e servizi
// di server/app.ts, ma chiamati da un fetch intercettato invece che via HTTP.
// Il database è salvato nel browser e condiviso tra le schede aperte.
// ---------------------------------------------------------------------------
import type { z } from 'zod';
import type { AuthConfig, MeResponse, MutationResponse, RegisterResponse, Snapshot } from '../src/domain/api';
import { buildPayrollCsv, buildPayrollJson } from '../src/domain/export';
import { can, type Capability, type SessionUser } from '../src/domain/permissions';
import { computeHrKpis } from '../src/domain/rules';
import { buildSeed } from '../src/domain/seed';
import { toISODate } from '../src/lib/dates';
import {
  burnPasswordCheck,
  createSession,
  DEMO_PASSWORD,
  demoAccountList,
  destroySession,
  LoginLimiter,
  scopeSnapshot,
  seedDemoUsers,
  completeDemoAccounts,
  ensureManagerAccounts,
  ensureDemoDevices,
  sessionUser,
  toSessionUser,
  verifyPassword,
} from '../server/auth';
import { loadState, openDatabase, repo, seedDatabase, transaction } from '../server/db';
import { simulateShifts } from '../server/simulator';
import {
  changePasswordSchema,
  createUserSchema,
  decisionSchema,
  employeeSchema,
  firstIssue,
  hrFilterSchema,
  justificationSchema,
  leaveDecisionSchema,
  leaveSchema,
  loginSchema,
  onboardingSchema,
  biometricLoginSchema,
  biometricRegisterSchema,
  deleteUserSchema,
  scanSchema,
  shiftSchema,
  updateUserSchema,
  registerSchema,
  safetyRoleSchema,
  departmentRolesSchema,
  emptySchema,
  jobRoleSchema,
  jobRoleManagerSchema,
  deviceSchema,
  deviceUpdateSchema,
} from '../server/schemas';
import { linkAllLeads } from '../server/leads';
import { AppError, createServices, type ServiceResult } from '../server/services';
import { DatabaseSync, loadSqlite } from './sqlite';

/** Versione dei dati demo: se cambia, i dati salvati nel browser vengono rigenerati */
const DATA_VERSION = 'v8';
const DB_KEY = `workshift-demo-db-${DATA_VERSION}`;
const VERSION_KEY = `workshift-demo-version-${DATA_VERSION}`;
const TOKEN_KEY = `workshift-demo-session-${DATA_VERSION}`;
/** Numero di salvataggi: ogni scheda si riallinea se un'altra ha salvato dopo di lei */
const REV_KEY = `workshift-demo-rev-${DATA_VERSION}`;
const OLD_KEYS = ['workshift-demo-db', 'workshift-demo-version', 'workshift-demo-rev', ...['v3', 'v4', 'v5', 'v6', 'v7'].flatMap((v) => ['db', 'version', 'rev', 'session'].map((k) => `workshift-demo-${k}-${v}`))];

const store = {
  get: (s: Storage | undefined, k: string) => {
    try {
      return s?.getItem(k) ?? null;
    } catch {
      return null;
    }
  },
  set: (s: Storage | undefined, k: string, v: string | null) => {
    try {
      if (v === null) s?.removeItem(k);
      else s?.setItem(k, v);
    } catch {
      /* archiviazione non disponibile: la demo resta in memoria */
    }
  },
};
const local = (() => {
  try {
    return window.localStorage;
  } catch {
    return undefined;
  }
})();
// la sessione è per scheda: in due schede si possono usare due ruoli diversi
const session = (() => {
  try {
    return window.sessionStorage;
  } catch {
    return undefined;
  }
})();

const toB64 = (b: Uint8Array) => {
  let s = '';
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return btoa(s);
};
const fromB64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

interface Out {
  status: number;
  body: unknown;
  type?: string;
}

export async function startDemoServer() {
  await loadSqlite();
  for (const k of OLD_KEYS) store.set(local, k, null);
  const saved = store.get(local, DB_KEY);
  DatabaseSync.initialBytes = saved ? fromB64(saved) : undefined;
  const db = openDatabase(':memory:');
  const raw = db.raw as unknown as DatabaseSync;
  const clock = () => new Date();
  const now = clock();
  if (await repo.isEmpty(db)) await seedDatabase(db, buildSeed(toISODate(now)));
  if (await repo.userCount(db) === 0) await seedDemoUsers(db, now);
  // dati demo salvati prima dei manager: aggiunge i loro account
  await ensureManagerAccounts(db, now);
  await ensureDemoDevices(db, now);
  // account demo salvati: il questionario non si ripropone (anche per i dati delle versioni precedenti)
  await transaction(db, async () => {
    await completeDemoAccounts(db, now);
    await linkAllLeads(db, now.toISOString());
  });

  const services = createServices(db, clock);
  const limiter = new LoginLimiter();
  let version = Number(store.get(local, VERSION_KEY)) || 1;
  const listeners = new Set<(v: number) => void>();
  const channel = typeof BroadcastChannel === 'undefined' ? undefined : new BroadcastChannel('workshift-demo');

  let rev = Number(store.get(local, REV_KEY)) || 0;
  /** Carica il database salvato da un'altra scheda, se più recente */
  const sync = () => {
    const stored = Number(store.get(local, REV_KEY)) || 0;
    const bytes = stored > rev ? store.get(local, DB_KEY) : null;
    if (!bytes) return false;
    raw.replace(fromB64(bytes));
    rev = stored;
    version = Math.max(version, Number(store.get(local, VERSION_KEY)) || 0);
    return true;
  };
  const persist = () => {
    rev = Math.max(rev, Number(store.get(local, REV_KEY)) || 0) + 1;
    store.set(local, DB_KEY, toB64(raw.export()));
    store.set(local, VERSION_KEY, String(version));
    store.set(local, REV_KEY, String(rev));
  };
  const changed = () => {
    version++;
    persist();
    channel?.postMessage({ version });
    for (const l of listeners) l(version);
  };
  // modifica fatta in un'altra scheda: si ricarica il database salvato
  channel?.addEventListener('message', () => {
    if (sync()) for (const l of listeners) l(version);
  });
  persist();

  const today = () => toISODate(clock());
  /** L'utente come è ora nel database (es. reparto scelto nel questionario) */
  const freshUser = async (user: SessionUser): Promise<SessionUser> => {
    const u = await repo.user(db, user.id);
    return u ? toSessionUser(u) : user;
  };
  const snapshotFor = async (user: SessionUser): Promise<Snapshot> =>
    scopeSnapshot(await loadState(db), version, user, today(), user.employeeId ? await repo.notificationsFor(db, user.employeeId) : []);

  // promemoria turno (10 minuti prima, lun–ven): controllati ogni 30 secondi
  const runReminders = async () => {
    try {
      sync();
      // turno per turno: timbrature simulate del reparto, poi promemoria
      const sims = await simulateShifts(db, clock());
      if (await services.runShiftReminders() + sims > 0) changed();
    } catch (err) {
      console.error(err);
    }
  };
  setInterval(() => void runReminders(), 30_000);
  setTimeout(() => void runReminders(), 300);
  const json = (body: unknown, status = 200): Out => ({ status, body });
  const parse = <S extends z.ZodTypeAny>(schema: S, body: unknown): z.infer<S> => {
    const p = schema.safeParse(body ?? {});
    if (!p.success) throw new AppError(400, 'Dati non validi', firstIssue(p.error));
    return p.data;
  };
  const need = (actor: SessionUser, cap: Capability) => {
    if (!can(actor, cap)) throw new AppError(403, 'Operazione non consentita', 'Il tuo profilo non è abilitato a questa funzione.');
  };
  const mutation = async (actor: SessionUser, out: ServiceResult, status = 200): Promise<Out> => {
    changed();
    const body: MutationResponse = { ok: true, notice: out.notice, result: out.result, state: await snapshotFor(await freshUser(actor)) };
    return json(body, status);
  };
  const hrKpis = async (query: Record<string, string>) => {
    const p = hrFilterSchema.safeParse(query);
    if (!p.success) throw new AppError(400, 'Filtro non valido', firstIssue(p.error));
    return { filter: p.data.department, kpis: computeHrKpis((await loadState(db)).employees, p.data.department) };
  };

  async function route(method: string, path: string, query: Record<string, string>, body: unknown): Promise<Out> {
    const token = store.get(session, TOKEN_KEY) ?? undefined;
    // ------------------------------------------------ pubbliche
    if (method === 'GET' && path === '/api/health') return json({ ok: true, version, time: clock().toISOString() });
    if (method === 'GET' && path === '/api/auth/config') {
      const cfg: AuthConfig = {
        demo: true,
        demoPassword: DEMO_PASSWORD,
        demoAccounts: await demoAccountList(db),
        registration: true,
        departments: (await repo.departments(db)).map((d) => d.id),
      };
      return json(cfg);
    }
    if (method === 'POST' && path === '/api/auth/register') {
      const out = await services.registerWorker(parse(registerSchema, body));
      const user = out.result as NonNullable<Awaited<ReturnType<typeof repo.user>>>;
      const s = await transaction(db, async () => await createSession(db, user.id, clock()));
      store.set(session, TOKEN_KEY, s.token);
      changed();
      return json({ user: toSessionUser(user), notice: out.notice } satisfies RegisterResponse, 201);
    }
    if (method === 'POST' && path === '/api/auth/login') {
      const { username, password } = parse(loginSchema, body);
      const t = clock();
      const key = `browser|${username}`;
      const wait = limiter.retryAfter(key, t.getTime());
      if (wait > 0) throw new AppError(429, 'Troppi tentativi', `Account temporaneamente bloccato: riprova tra ${Math.ceil(wait / 60)} minuti.`);
      const user = await repo.userByLogin(db, username);
      const ok = user ? verifyPassword(password, user.passwordHash) : burnPasswordCheck(password);
      if (!user || !ok || !user.active) {
        limiter.fail(key, t.getTime());
        throw new AppError(401, 'Credenziali non valide', 'Nome utente o password errati.');
      }
      limiter.reset(key);
      const s = await transaction(db, async () => {
        await repo.audit(db, 'auth.login', { username }, t.toISOString(), user.id);
        return await createSession(db, user.id, t);
      });
      store.set(session, TOKEN_KEY, s.token);
      persist();
      const me: MeResponse = { user: toSessionUser(user) };
      return json(me);
    }
    if (method === 'POST' && path === '/api/auth/biometric/login-options') return json(await services.biometricLoginOptions());
    if (method === 'POST' && path === '/api/auth/biometric/login') {
      const input = parse(biometricLoginSchema, body);
      const t = clock();
      const key = `browser|bio|${input.id}`;
      const wait = limiter.retryAfter(key, t.getTime());
      if (wait > 0) throw new AppError(429, 'Troppi tentativi', `Riprova tra ${Math.ceil(wait / 60)} minuti.`);
      let user;
      try {
        user = await services.loginBiometric(input, location.host);
      } catch (e) {
        limiter.fail(key, t.getTime());
        throw e;
      }
      limiter.reset(key);
      const s = await transaction(db, async () => await createSession(db, user.id, t));
      store.set(session, TOKEN_KEY, s.token);
      persist();
      return json({ user: toSessionUser(user) } satisfies MeResponse);
    }
    if (method === 'POST' && path === '/api/auth/logout') {
      if (token) await destroySession(db, token);
      store.set(session, TOKEN_KEY, null);
      persist();
      return json({ ok: true });
    }

    // ------------------------------------------------ sessione richiesta
    const record = await sessionUser(db, token, clock());
    if (!record) {
      store.set(session, TOKEN_KEY, null);
      throw new AppError(401, 'Sessione scaduta', 'Accedi di nuovo per continuare.');
    }
    const a = toSessionUser(record);
    const m = (re: RegExp) => path.match(re)?.[1];
    const id = (re: RegExp) => decodeURIComponent(m(re) ?? '');

    if (method === 'GET') {
      if (path === '/api/auth/me') return json({ user: a } satisfies MeResponse);
      if (path === '/api/state') return json(await snapshotFor(a));
      if (path === '/api/users') return json(await services.listUsers(a));
      if (path === '/api/auth/biometric') return json(await services.biometricDevices(a));
      if (path === '/api/departments') return json(await repo.departments(db));
      if (path === '/api/hr/kpis') {
        need(a, 'payroll.view');
        const { filter, kpis } = await hrKpis(query);
        return json({ scope: filter, ...kpis });
      }
      if (path === '/api/hr/export.csv') {
        need(a, 'payroll.view');
        return { status: 200, body: buildPayrollCsv((await hrKpis(query)).kpis), type: 'text/csv; charset=utf-8' };
      }
      if (path === '/api/hr/export.json') {
        need(a, 'payroll.view');
        const { filter, kpis } = await hrKpis(query);
        return { status: 200, body: buildPayrollJson(kpis, filter, clock().toISOString()), type: 'application/json; charset=utf-8' };
      }
    }
    if (method === 'POST') {
      if (path === '/api/auth/biometric/register-options') return json(await services.biometricRegisterOptions(a));
      if (path === '/api/auth/biometric/register') return await mutation(a, await services.registerBiometric(a, parse(biometricRegisterSchema, body), location.host), 201);
      if (path === '/api/onboarding') return await mutation(a, await services.completeOnboarding(a, parse(onboardingSchema, body)));
      if (path === '/api/auth/password') return await mutation(a, await services.changeOwnPassword(a, parse(changePasswordSchema, body)));
      if (path === '/api/leave-requests') return await mutation(a, await services.submitLeave(a, parse(leaveSchema, body)), 201);
      if (m(/^\/api\/leave-requests\/([^/]+)\/decision$/))
        return await mutation(a, await services.decideLeave(a, id(/^\/api\/leave-requests\/([^/]+)\/decision$/), parse(leaveDecisionSchema, body)));
      if (path === '/api/justifications') return await mutation(a, await services.submitJustification(a, parse(justificationSchema, body)), 201);
      if (m(/^\/api\/justifications\/([^/]+)\/decision$/))
        return await mutation(a, await services.decideJustification(a, id(/^\/api\/justifications\/([^/]+)\/decision$/), parse(decisionSchema, body).decision));
      if (path === '/api/scans') return await mutation(a, await services.registerScan(a, parse(scanSchema, body)), 201);
      if (path === '/api/employees') return await mutation(a, await services.upsertEmployee(a, { ...parse(employeeSchema, body), id: undefined }), 201);
      if (m(/^\/api\/overtime\/([^/]+)\/decision$/))
        return await mutation(a, await services.decideOvertime(a, id(/^\/api\/overtime\/([^/]+)\/decision$/), parse(decisionSchema, body).decision));
      if (path === '/api/users') return await mutation(a, await services.createUser(a, parse(createUserSchema, body)), 201);
      if (path === '/api/safety-roles') return await mutation(a, await services.addSafetyRole(a, parse(safetyRoleSchema, body)), 201);
      if (path === '/api/job-roles') return await mutation(a, await services.addJobRole(a, parse(jobRoleSchema, body)), 201);
      if (path === '/api/devices') return await mutation(a, await services.addDevice(a, parse(deviceSchema, body)), 201);
      if (path === '/api/notifications/read') return await mutation(a, await services.markNotificationsRead(a));
      if (path === '/api/notifications/test-reminder') return await mutation(a, await services.sendTestReminder(a));
      if (path === '/api/admin/reset') {
        need(a, 'demo.reset');
        const t = clock();
        const again = await transaction(db, async () => {
          await seedDatabase(db, buildSeed(toISODate(t)));
          await seedDemoUsers(db, t);
          await ensureDemoDevices(db, t);
          const u = await repo.userByUsername(db, a.username);
          if (u) store.set(session, TOKEN_KEY, (await createSession(db, u.id, t)).token);
          return u;
        });
        changed();
        if (!again) {
          store.set(session, TOKEN_KEY, null);
          throw new AppError(401, 'Dati demo ripristinati', 'Il tuo account non esiste più: accedi con un account demo.');
        }
        const res: MutationResponse = { ok: true, notice: { kind: 'info', title: 'Dati demo ripristinati' }, state: await snapshotFor(toSessionUser(again)) };
        return json(res);
      }
    }
    if (method === 'PUT') {
      if (m(/^\/api\/employees\/([^/]+)$/)) return await mutation(a, await services.upsertEmployee(a, { ...parse(employeeSchema, body), id: id(/^\/api\/employees\/([^/]+)$/) }));
      if (path === '/api/shifts') return await mutation(a, await services.setShift(a, parse(shiftSchema, body)));
      if (m(/^\/api\/departments\/([^/]+)\/roles$/))
        return await mutation(a, await services.setDepartmentRoles(a, id(/^\/api\/departments\/([^/]+)\/roles$/), parse(departmentRolesSchema, body)));
    }
    if (method === 'DELETE') {
      if (path === '/api/auth/biometric') return await mutation(a, await services.removeBiometric(a));
      if (m(/^\/api\/devices\/([^/]+)$/)) {
        parse(emptySchema, body ?? {});
        return await mutation(a, await services.removeDevice(a, id(/^\/api\/devices\/([^/]+)$/)));
      }
      if (m(/^\/api\/job-roles\/([^/]+)$/)) {
        parse(emptySchema, body ?? {});
        return await mutation(a, await services.removeJobRole(a, id(/^\/api\/job-roles\/([^/]+)$/)));
      }
      if (m(/^\/api\/safety-roles\/([^/]+)$/)) {
        parse(emptySchema, body ?? {});
        return await mutation(a, await services.removeSafetyRole(a, id(/^\/api\/safety-roles\/([^/]+)$/)));
      }
      if (m(/^\/api\/users\/([^/]+)$/)) return await mutation(a, await services.deleteUser(a, id(/^\/api\/users\/([^/]+)$/), parse(deleteUserSchema, body ?? {})));
    }
    if (method === 'PATCH' && m(/^\/api\/devices\/([^/]+)$/))
      return await mutation(a, await services.updateDevice(a, id(/^\/api\/devices\/([^/]+)$/), parse(deviceUpdateSchema, body)));
    if (method === 'PATCH' && m(/^\/api\/job-roles\/([^/]+)$/))
      return await mutation(a, await services.setJobRoleManager(a, id(/^\/api\/job-roles\/([^/]+)$/), parse(jobRoleManagerSchema, body)));
    if (method === 'PATCH' && m(/^\/api\/users\/([^/]+)$/))
      return await mutation(a, await services.updateUser(a, id(/^\/api\/users\/([^/]+)$/), parse(updateUserSchema, body)));
    throw new AppError(404, 'Endpoint non trovato');
  }

  /** Esegue una richiesta /api e restituisce una Response come farebbe il server */
  async function handle(url: URL, init: RequestInit = {}): Promise<Response> {
    const method = (init.method ?? 'GET').toUpperCase();
    sync();
    let out: Out;
    try {
      const body = typeof init.body === 'string' ? (JSON.parse(init.body) as unknown) : undefined;
      out = await route(method, url.pathname, Object.fromEntries(url.searchParams), body);
    } catch (err) {
      if (err instanceof AppError) out = { status: err.status, body: { ok: false, notice: { kind: 'error', title: err.title, message: err.detail } } };
      else {
        console.error(err);
        out = { status: 500, body: { ok: false, notice: { kind: 'error', title: 'Errore interno', message: String(err) } } };
      }
    }
    const text = typeof out.body === 'string' ? out.body : JSON.stringify(out.body);
    return new Response(text, { status: out.status, headers: { 'Content-Type': out.type ?? 'application/json' } });
  }

  return {
    handle,
    subscribe(fn: (v: number) => void) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    version: () => version,
  };
}
