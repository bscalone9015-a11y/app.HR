// ---------------------------------------------------------------------------
// API HTTP (Express).
// - Tutte le rotte /api (tranne health, config e login) richiedono una sessione.
// - Ogni mutazione risponde con { ok, notice, result, state } dove state è lo
//   snapshot ridotto al perimetro dell'utente, e notifica i client via SSE.
// ---------------------------------------------------------------------------
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import express, { type NextFunction, type Request, type Response } from 'express';
import { z } from 'zod';
import type { AuthConfig, MeResponse, MutationResponse, PendingRegistrationResponse, RegisterResponse, Snapshot } from '../src/domain/api';
import { companyFromEnv, deleteAccountPage, privacyPage } from './pages';
import { buildPayrollCsv, buildPayrollJson } from '../src/domain/export';
import { can, type Capability, type SessionUser } from '../src/domain/permissions';
import { computeHrKpis } from '../src/domain/rules';
import { buildSeed } from '../src/domain/seed';
import { toISODate } from '../src/lib/dates';
import {
  burnPasswordCheck,
  clearSessionCookie,
  createSession,
  DEMO_PASSWORD,
  demoAccountList,
  destroySession,
  LoginLimiter,
  readSessionToken,
  scopeSnapshot,
  seedDemoUsers,
  ensureDemoDevices,
  sessionUser,
  setSessionCookie,
  toSessionUser,
  verifyPassword,
} from './auth';
import { linkAllLeads } from './leads';
import { loadState, repo, seedDatabase, transaction, type Db, type UserRecord } from './db';
import {
  changePasswordSchema,
  createUserSchema,
  decisionSchema,
  emptySchema,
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
  jobRoleSchema,
  jobRoleManagerSchema,
  setupSchema,
  deviceSchema,
  deviceUpdateSchema,
  deleteAccountSchema,
} from './schemas';
import { AppError, createServices, type Clock, type ServiceResult } from './services';
import { simulateShifts } from './simulator';

export interface AppOptions {
  db: Db;
  /** Simulatore turni (demo): genera le timbrature del reparto turno per turno */
  simulate?: boolean;
  clock?: Clock;
  /** Ambiente demo: account di prova visibili al login e reset dei dati abilitato */
  demo?: boolean;
  /** Cartella della build del client da servire (produzione) */
  staticDir?: string;
  /** Limite tentativi di login (iniettabile nei test) */
  limiter?: LoginLimiter;
  /** Ogni quanti ms controllare i promemoria turno (0 = disattivato, es. nei test) */
  reminderIntervalMs?: number;
  /**
   * Controlla anche le timbrature scritte da altri nel database (es. la registrazione automatica
   * di Supabase con pg_cron): se cambiano, i client aperti si aggiornano.
   */
  watchDatabase?: boolean;
  /** Registrazione dei nuovi lavoratori dalla schermata di accesso (default: aperta) */
  registration?: boolean;
  /** Proxy davanti al server (es. Render: 1) per leggere l'IP vero di chi si collega */
  trustProxy?: number;
  /** Limite delle registrazioni per indirizzo (iniettabile nei test) */
  registerLimiter?: LoginLimiter;
}

const PUBLIC_API = new Set(['/api/health', '/api/auth/config', '/api/auth/login', '/api/auth/register', '/api/auth/setup', '/api/auth/biometric/login-options', '/api/auth/biometric/login']);

/** Express 4 non intercetta le promesse rifiutate: ogni handler asincrono passa l'errore a next */
function catchAsync(app: express.Express) {
  type Handler = (req: Request, res: Response, next: NextFunction) => unknown;
  const wrap = (fn: Handler): Handler => (req, res, next) => {
    try {
      const out = fn(req, res, next);
      if (out instanceof Promise) out.catch(next);
    } catch (err) {
      next(err);
    }
  };
  const target = app as unknown as Record<string, (...args: unknown[]) => unknown>;
  for (const method of ['get', 'post', 'put', 'patch', 'delete', 'all', 'use']) {
    const original = target[method]!.bind(app);
    // le funzioni con 4 parametri sono gestori di errore: restano come sono
    target[method] = (...args: unknown[]) => original(...args.map((a) => (typeof a === 'function' && a.length < 4 ? wrap(a as Handler) : a)));
  }
}

export async function createApp({ db, clock = () => new Date(), demo = false, staticDir, limiter = new LoginLimiter(), reminderIntervalMs = 0, simulate = false, watchDatabase = false, registration = true, registerLimiter = new LoginLimiter(10, 60 * 60 * 1000), trustProxy }: AppOptions) {
  const services = createServices(db, clock);
  // versione ufficiale con registrazione aperta: il codice aziendale deve esistere (anche per gli impianti già configurati)
  if (!demo && registration && (await repo.userCount(db)) > 0) await services.ensureCompanyCode();
  // capi creati con versioni precedenti: scheda lavoratore indiretta (codice dipendente, tornello)
  await transaction(db, async () => await linkAllLeads(db, clock().toISOString()));
  const app = express();
  catchAsync(app);
  let version = 1;
  const clients = new Set<Response>();

  const today = () => toISODate(clock());
  /** L'utente come è ora nel database (es. reparto scelto nel questionario) */
  const freshUser = async (user: SessionUser): Promise<SessionUser> => {
    const u = await repo.user(db, user.id);
    return u ? toSessionUser(u) : user;
  };
  const snapshotFor = async (user: SessionUser): Promise<Snapshot> =>
    scopeSnapshot(await loadState(db), version, user, today(), user.employeeId ? await repo.notificationsFor(db, user.employeeId) : []);
  const broadcast = () => {
    for (const res of clients) res.write(`event: change\ndata: ${JSON.stringify({ version })}\n\n`);
  };
  const actorOf = (res: Response) => res.locals.user as SessionUser;

  /** Impronta delle timbrature recenti: cambia quando qualcuno (anche fuori dal server) le aggiorna */
  let lastPrint: string | undefined;
  const attendancePrint = async () => {
    const row = await db.get<{ n: unknown; i: unknown; t: unknown; o: unknown }>(
      'SELECT COUNT(*) AS n, COUNT(turnstile_in) AS i, COUNT(totem_in) AS t, COUNT(turnstile_out) AS o FROM attendance WHERE date >= ?',
      toISODate(new Date(clock().getTime() - 7 * 86_400_000)),
    );
    return `${Number(row?.n)}|${Number(row?.i)}|${Number(row?.t)}|${Number(row?.o)}`;
  };

  /** Promemoria turno: se ne crea qualcuno, i client si aggiornano e lo mostrano */
  const runReminders = async () => {
    try {
      const sims = simulate ? await simulateShifts(db, clock()) : 0;
      let external = 0;
      if (watchDatabase) {
        const print = await attendancePrint();
        if (lastPrint !== undefined && print !== lastPrint) external = 1;
        lastPrint = print;
      }
      if (await services.runShiftReminders() + sims + external > 0) {
        version++;
        broadcast();
      }
    } catch (err) {
      console.error('[promemoria]', err);
    }
  };
  if (reminderIntervalMs > 0) setInterval(() => void runReminders(), reminderIntervalMs).unref();
  app.locals.runReminders = runReminders;

  app.disable('x-powered-by');
  // dietro un proxy (Render, Fly…) l'IP del visitatore arriva in X-Forwarded-For: serve ai limiti di tentativi
  app.set('trust proxy', trustProxy ? trustProxy : 'loopback');
  const company = companyFromEnv();
  app.use(express.json({ limit: '100kb' }));

  // ---------------------------------------------------------------- sicurezza di base
  app.use('/api', async (req, res, next) => {
    res.set({ 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
    // Anti-CSRF: le mutazioni accettano solo JSON (un form di un altro sito non può inviarlo
    // senza preflight CORS, che questo server non autorizza) e il cookie è SameSite=Lax.
    if (req.method !== 'GET' && req.method !== 'HEAD' && !req.is('application/json'))
      throw new AppError(415, 'Formato non supportato', 'Le richieste devono essere in JSON.');
    next();
  });

  // ---------------------------------------------------------------- autenticazione
  app.use('/api', async (req, res, next) => {
    if (PUBLIC_API.has(req.baseUrl + req.path)) return next();
    const user = await sessionUser(db, readSessionToken(req), clock());
    if (!user) {
      clearSessionCookie(req, res);
      throw new AppError(401, 'Sessione scaduta', 'Accedi di nuovo per continuare.');
    }
    res.locals.user = toSessionUser(user);
    next();
  });

  const requireCap = (cap: Capability) => (_req: Request, res: Response, next: NextFunction) => {
    if (!can(actorOf(res), cap)) throw new AppError(403, 'Operazione non consentita', 'Il tuo profilo non è abilitato a questa funzione.');
    next();
  };

  /** Valida il body, esegue il servizio come utente corrente e risponde con lo stato aggiornato */
  const mutation =
    <S extends z.ZodTypeAny>(schema: S, run: (input: z.infer<S>, actor: SessionUser, req: Request) => Promise<ServiceResult>, status = 200) =>
    async (req: Request, res: Response) => {
      const parsed = schema.safeParse(req.body ?? {});
      if (!parsed.success) throw new AppError(400, 'Dati non validi', firstIssue(parsed.error));
      const actor = actorOf(res);
      const out = await run(parsed.data, actor, req);
      version++;
      broadcast();
      const body: MutationResponse = { ok: true, notice: out.notice, result: out.result, state: await snapshotFor(await freshUser(actor)) };
      res.status(status).json(body);
    };

  const param = (req: Request, name: string) => String(req.params[name] ?? '');

  app.get('/api/health', async (_req, res) => {
    res.json({ ok: true, version, time: clock().toISOString() });
  });

  app.get('/api/auth/config', async (_req, res) => {
    const signup = registration ? { registration, departments: (await repo.departments(db)).map((d) => d.id) } : { registration };
    // versione ufficiale appena installata: nessun account, la schermata di accesso chiede di creare l'account IT
    const setup = !demo && (await repo.userCount(db)) === 0;
    const body: AuthConfig = demo
      ? { demo, demoPassword: DEMO_PASSWORD, demoAccounts: await demoAccountList(db), ...signup }
      : { demo, ...signup, ...(registration ? { approval: true } : {}), ...(setup ? { setup } : {}), ...(company ? { company } : {}) };
    res.json(body);
  });

  /** Primo avvio: crea l'account IT (solo finché non esiste nessun account), poi entra subito */
  app.post('/api/auth/setup', async (req, res) => {
    const now = clock();
    const key = `${req.ip}|setup`;
    const wait = registerLimiter.retryAfter(key, now.getTime());
    if (wait > 0) {
      res.set('Retry-After', String(wait));
      throw new AppError(429, 'Troppi tentativi', `Riprova tra ${Math.ceil(wait / 60)} minuti.`);
    }
    registerLimiter.fail(key, now.getTime());
    const parsed = setupSchema.safeParse(req.body ?? {});
    if (!parsed.success) throw new AppError(400, 'Dati non validi', firstIssue(parsed.error));
    const out = await services.setupFirstAccount(parsed.data);
    const user = out.result as UserRecord;
    const session = await transaction(db, async () => await createSession(db, user.id, now));
    version++;
    broadcast();
    setSessionCookie(req, res, session.token, session.expires);
    const body: RegisterResponse = { user: toSessionUser(user), notice: out.notice };
    res.status(201).json(body);
  });

  /**
   * Nuovo lavoratore. Demo: crea account e scheda nel listone del reparto scelto ed entra subito.
   * Versione ufficiale: serve il codice aziendale e la richiesta aspetta l'approvazione dell'ufficio HR.
   */
  app.post('/api/auth/register', async (req, res) => {
    if (!registration) throw new AppError(403, 'Registrazione chiusa', "Chiedi all'ufficio HR di crearti l'accesso.");
    if (!demo && (await repo.userCount(db)) === 0) throw new AppError(409, 'App non ancora configurata', "L'ufficio IT deve completare la configurazione iniziale.");
    const now = clock();
    const key = `${req.ip}|register`;
    const wait = registerLimiter.retryAfter(key, now.getTime());
    if (wait > 0) {
      res.set('Retry-After', String(wait));
      throw new AppError(429, 'Troppe registrazioni', `Riprova tra ${Math.ceil(wait / 60)} minuti.`);
    }
    registerLimiter.fail(key, now.getTime());
    const parsed = registerSchema.safeParse(req.body ?? {});
    if (!parsed.success) throw new AppError(400, 'Dati non validi', firstIssue(parsed.error));
    if (!demo) {
      const out = await services.requestRegistration(parsed.data);
      version++;
      broadcast();
      const body: PendingRegistrationResponse = { pending: true, notice: out.notice! };
      res.status(202).json(body);
      return;
    }
    const out = await services.registerWorker(parsed.data);
    const user = out.result as UserRecord;
    const session = await transaction(db, async () => await createSession(db, user.id, now));
    version++;
    broadcast();
    setSessionCookie(req, res, session.token, session.expires);
    const body: RegisterResponse = { user: toSessionUser(user), notice: out.notice! };
    res.status(201).json(body);
  });

  app.post('/api/auth/login', async (req, res) => {
    const parsed = loginSchema.safeParse(req.body ?? {});
    if (!parsed.success) throw new AppError(400, 'Dati non validi', firstIssue(parsed.error));
    const { username, password } = parsed.data;
    const now = clock();
    const key = `${req.ip}|${username}`;
    const wait = limiter.retryAfter(key, now.getTime());
    if (wait > 0) {
      res.set('Retry-After', String(wait));
      throw new AppError(429, 'Troppi tentativi', `Account temporaneamente bloccato: riprova tra ${Math.ceil(wait / 60)} minuti.`);
    }
    const user = await repo.userByLogin(db, username);
    const ok = user ? verifyPassword(password, user.passwordHash) : burnPasswordCheck(password);
    if (!user || !ok || !user.active) {
      limiter.fail(key, now.getTime());
      if (!user && (await services.pendingRegistration(username, password)))
        throw new AppError(403, 'Registrazione in attesa', "L'ufficio HR non ha ancora approvato la tua richiesta: riprova più tardi.");
      await repo.audit(db, 'auth.login_failed', { username }, now.toISOString(), user?.id);
      // stesso messaggio per utente inesistente, password errata o account disattivato
      throw new AppError(401, 'Credenziali non valide', 'Nome utente o password errati.');
    }
    limiter.reset(key);
    const session = await transaction(db, async () => {
      await repo.audit(db, 'auth.login', { username }, now.toISOString(), user.id);
      return await createSession(db, user.id, now);
    });
    setSessionCookie(req, res, session.token, session.expires);
    const body: MeResponse = { user: toSessionUser(user) };
    res.json(body);
  });

  // ------------------------------------------------ Face ID / impronta (passkey WebAuthn)
  app.post('/api/auth/biometric/login-options', async (_req, res) => {
    res.json(await services.biometricLoginOptions());
  });
  app.post('/api/auth/biometric/login', async (req, res) => {
    const parsed = biometricLoginSchema.safeParse(req.body ?? {});
    if (!parsed.success) throw new AppError(400, 'Dati non validi', firstIssue(parsed.error));
    const now = clock();
    const key = `${req.ip}|bio|${parsed.data.id}`;
    const wait = limiter.retryAfter(key, now.getTime());
    if (wait > 0) throw new AppError(429, 'Troppi tentativi', `Riprova tra ${Math.ceil(wait / 60)} minuti.`);
    let user;
    try {
      user = await services.loginBiometric(parsed.data, req.get('host') ?? '');
    } catch (e) {
      limiter.fail(key, now.getTime());
      throw e;
    }
    limiter.reset(key);
    const session = await transaction(db, async () => await createSession(db, user.id, now));
    setSessionCookie(req, res, session.token, session.expires);
    const body: MeResponse = { user: toSessionUser(user) };
    res.json(body);
  });
  app.get('/api/auth/biometric', async (_req, res) => {
    res.json(await services.biometricDevices(actorOf(res)));
  });
  app.post('/api/auth/biometric/register-options', async (_req, res) => {
    res.json(await services.biometricRegisterOptions(actorOf(res)));
  });
  app.post('/api/auth/biometric/register', mutation(biometricRegisterSchema, (b, a, req) => services.registerBiometric(a, b, req.get('host') ?? ''), 201));
  app.delete('/api/auth/biometric', mutation(z.object({}), (_b, a) => services.removeBiometric(a)));

  /** Elimina il proprio account (App Store e Play Store lo chiedono a ogni app con registrazione) */
  app.post('/api/auth/delete-account', async (req, res) => {
    if (demo) throw new AppError(409, 'Non disponibile nella demo', 'Nella demo gli account di prova non si eliminano: usa «Reset dati demo».');
    const parsed = deleteAccountSchema.safeParse(req.body ?? {});
    if (!parsed.success) throw new AppError(400, 'Dati non validi', firstIssue(parsed.error));
    const out = await services.deleteOwnAccount(actorOf(res), parsed.data);
    clearSessionCookie(req, res);
    version++;
    broadcast();
    res.json({ ok: true, notice: out.notice });
  });

  app.post('/api/auth/logout', async (req, res) => {
    const token = readSessionToken(req);
    if (token) await destroySession(db, token);
    clearSessionCookie(req, res);
    res.json({ ok: true });
  });

  app.get('/api/auth/me', async (_req, res) => {
    const body: MeResponse = { user: actorOf(res) };
    res.json(body);
  });

  app.post('/api/onboarding', mutation(onboardingSchema, (b, a) => services.completeOnboarding(a, b)));
  app.post('/api/auth/password', mutation(changePasswordSchema, (b, actor) => services.changeOwnPassword(actor, b)));

  // ---------------------------------------------------------------- lettura
  app.get('/api/state', async (_req, res) => {
    res.json(await snapshotFor(actorOf(res)));
  });

  /** Organigramma (reparti, mansioni, postazioni): serve al questionario iniziale */
  app.get('/api/departments', async (_req, res) => {
    res.json(await repo.departments(db));
  });

  app.get('/api/events', async (req, res) => {
    res.set({ 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
    res.flushHeaders();
    // l'evento porta solo il numero di versione: ogni client rilegge il proprio perimetro
    res.write(`retry: 3000\nevent: change\ndata: ${JSON.stringify({ version })}\n\n`);
    clients.add(res);
    const ping = setInterval(() => res.write(': ping\n\n'), 25_000);
    req.on('close', () => {
      clearInterval(ping);
      clients.delete(res);
    });
  });

  // ---------------------------------------------------------------- HR / paghe
  const hrKpis = async (req: Request) => {
    const parsed = hrFilterSchema.safeParse(req.query);
    if (!parsed.success) throw new AppError(400, 'Filtro non valido', firstIssue(parsed.error));
    return { filter: parsed.data.department, kpis: computeHrKpis((await loadState(db)).employees, parsed.data.department) };
  };

  app.get('/api/hr/kpis', requireCap('payroll.view'), async (req, res) => {
    const { filter, kpis } = await hrKpis(req);
    res.json({ scope: filter, ...kpis });
  });

  app.get('/api/hr/export.csv', requireCap('payroll.view'), async (req, res) => {
    const { kpis } = await hrKpis(req);
    await repo.audit(db, 'payroll.export', { format: 'csv', department: req.query.department ?? 'ALL' }, clock().toISOString(), actorOf(res).id);
    res.set({ 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="buste_paga_kpi_hr.csv"' });
    res.send(buildPayrollCsv(kpis));
  });

  app.get('/api/hr/export.json', requireCap('payroll.view'), async (req, res) => {
    const { filter, kpis } = await hrKpis(req);
    await repo.audit(db, 'payroll.export', { format: 'json', department: filter }, clock().toISOString(), actorOf(res).id);
    res.set({ 'Content-Type': 'application/json; charset=utf-8', 'Content-Disposition': 'attachment; filename="estrazione_dati_hr_paghe.json"' });
    res.send(buildPayrollJson(kpis, filter, clock().toISOString()));
  });

  // ---------------------------------------------------------------- mutazioni (permessi verificati nei servizi)
  app.post('/api/leave-requests', mutation(leaveSchema, (b, a) => services.submitLeave(a, b), 201));
  app.post('/api/leave-requests/:id/decision', mutation(leaveDecisionSchema, (b, a, req) => services.decideLeave(a, param(req, 'id'), b)));
  app.post('/api/justifications', mutation(justificationSchema, (b, a) => services.submitJustification(a, b), 201));
  app.post('/api/justifications/:id/decision', mutation(decisionSchema, (b, a, req) => services.decideJustification(a, param(req, 'id'), b.decision)));
  app.post('/api/scans', mutation(scanSchema, (b, a) => services.registerScan(a, b), 201));
  app.post('/api/employees', mutation(employeeSchema, (b, a) => services.upsertEmployee(a, { ...b, id: undefined }), 201));
  app.put('/api/employees/:id', mutation(employeeSchema, (b, a, req) => services.upsertEmployee(a, { ...b, id: param(req, 'id') })));
  app.put('/api/shifts', mutation(shiftSchema, (b, a) => services.setShift(a, b)));
  app.post('/api/overtime/:key/decision', mutation(decisionSchema, (b, a, req) => services.decideOvertime(a, param(req, 'key'), b.decision)));

  // ---------------------------------------------------------------- notifiche del lavoratore
  app.post('/api/notifications/read', mutation(emptySchema, (_b, a) => services.markNotificationsRead(a)));
  app.post('/api/notifications/test-reminder', async (_req, _res, next) => {
    if (!demo) throw new AppError(403, 'Funzione demo', 'Disponibile solo in modalità demo.');
    next();
  }, mutation(emptySchema, (_b, a) => services.sendTestReminder(a)));

  // ---------------------------------------------------------------- account (HR)
  app.get('/api/users', async (_req, res) => {
    res.json(await services.listUsers(actorOf(res)));
  });
  app.post('/api/users', mutation(createUserSchema, (b, a) => services.createUser(a, b), 201));
  app.post('/api/safety-roles', mutation(safetyRoleSchema, (b, a) => services.addSafetyRole(a, b), 201));
  app.delete('/api/safety-roles/:name', mutation(emptySchema, (_b, a, req) => services.removeSafetyRole(a, param(req, 'name'))));
  app.post('/api/devices', mutation(deviceSchema, (b, a) => services.addDevice(a, b), 201));
  app.patch('/api/devices/:id', mutation(deviceUpdateSchema, (b, a, req) => services.updateDevice(a, param(req, 'id'), b)));
  app.delete('/api/devices/:id', mutation(emptySchema, (_b, a, req) => services.removeDevice(a, param(req, 'id'))));
  // registrazioni da approvare (HR) e codice aziendale (HR e IT)
  app.post('/api/registrations/:id/approve', mutation(emptySchema, (_b, a, req) => services.approveRegistration(a, param(req, 'id'))));
  app.delete('/api/registrations/:id', mutation(emptySchema, (_b, a, req) => services.rejectRegistration(a, param(req, 'id'))));
  app.post('/api/company-code', mutation(emptySchema, (_b, a) => services.regenerateCompanyCode(a)));
  app.post('/api/job-roles', mutation(jobRoleSchema, (b, a) => services.addJobRole(a, b), 201));
  app.patch('/api/job-roles/:name', mutation(jobRoleManagerSchema, (b, a, req) => services.setJobRoleManager(a, param(req, 'name'), b)));
  app.delete('/api/job-roles/:name', mutation(emptySchema, (_b, a, req) => services.removeJobRole(a, param(req, 'name'))));
  app.put('/api/departments/:id/roles', mutation(departmentRolesSchema, (b, a, req) => services.setDepartmentRoles(a, param(req, 'id'), b)));
  app.patch('/api/users/:id', mutation(updateUserSchema, (b, a, req) => services.updateUser(a, param(req, 'id'), b)));
  app.delete('/api/users/:id', mutation(deleteUserSchema, (b, a, req) => services.deleteUser(a, param(req, 'id'), b)));

  // ---------------------------------------------------------------- reset demo
  app.post('/api/admin/reset', requireCap('demo.reset'), async (req, res) => {
    if (!demo) throw new AppError(403, 'Reset disabilitato', 'Disponibile solo in modalità demo (DEMO_MODE=true).');
    const actor = actorOf(res);
    const now = clock();
    // i dati demo ricreano anche gli account: chi ha chiesto il reset resta collegato
    const session = await transaction(db, async () => {
      await seedDatabase(db, buildSeed(toISODate(now)));
      await seedDemoUsers(db, now);
      await ensureDemoDevices(db, now);
      const again = await repo.userByUsername(db, actor.username);
      return again ? { session: await createSession(db, again.id, now), user: toSessionUser(again) } : undefined;
    });
    version++;
    broadcast();
    if (!session) {
      clearSessionCookie(req, res);
      throw new AppError(401, 'Dati demo ripristinati', 'Il tuo account non esiste più: accedi con un account demo.');
    }
    setSessionCookie(req, res, session.session.token, session.session.expires);
    const body: MutationResponse = { ok: true, notice: { kind: 'info', title: 'Dati demo ripristinati' }, state: await snapshotFor(session.user) };
    res.json(body);
  });

  app.all('/api/*', () => {
    throw new AppError(404, 'Endpoint non trovato');
  });

  // ---------------------------------------------------------------- client (produzione)
  // ---------------------------------------------------------------- pagine pubbliche per gli store
  app.get(['/privacy', '/privacy.html'], (_req, res) => res.type('html').send(privacyPage(company)));
  app.get(['/elimina-account', '/delete-account'], (_req, res) => res.type('html').send(deleteAccountPage(company)));

  if (staticDir && existsSync(staticDir)) {
    app.use(express.static(staticDir, { index: false, maxAge: '1h' }));
    app.get('*', (_req, res) => res.sendFile(join(staticDir, 'index.html')));
  }

  // ---------------------------------------------------------------- errori
  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof AppError) {
      res.status(err.status).json({ ok: false, notice: { kind: 'error', title: err.title, message: err.detail } });
      return;
    }
    if (err instanceof SyntaxError && 'body' in err) {
      res.status(400).json({ ok: false, notice: { kind: 'error', title: 'JSON non valido' } });
      return;
    }
    console.error(err);
    res.status(500).json({ ok: false, notice: { kind: 'error', title: 'Errore interno del server', message: 'Riprova tra qualche istante.' } });
  });

  return app;
}
