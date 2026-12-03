// ---------------------------------------------------------------------------
// API HTTP (Express). Ogni mutazione risponde con { ok, notice, result, state }
// e notifica i client collegati via Server-Sent Events.
// ---------------------------------------------------------------------------
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import express, { type NextFunction, type Request, type Response } from 'express';
import { z } from 'zod';
import type { MutationResponse, Snapshot } from '../src/domain/api';
import { buildPayrollCsv, buildPayrollJson } from '../src/domain/export';
import { computeHrKpis } from '../src/domain/rules';
import { buildSeed } from '../src/domain/seed';
import { toISODate } from '../src/lib/dates';
import { loadState, seedDatabase, type Db } from './db';
import {
  decisionSchema,
  employeeSchema,
  firstIssue,
  hrFilterSchema,
  justificationSchema,
  leaveDecisionSchema,
  leaveSchema,
  scanSchema,
  shiftSchema,
} from './schemas';
import { AppError, createServices, type Clock, type ServiceResult } from './services';

export interface AppOptions {
  db: Db;
  clock?: Clock;
  /** Abilita POST /api/admin/reset (dati demo) */
  allowReset?: boolean;
  /** Cartella della build del client da servire (produzione) */
  staticDir?: string;
}

export function createApp({ db, clock = () => new Date(), allowReset = true, staticDir }: AppOptions) {
  const services = createServices(db, clock);
  const app = express();
  let version = 1;
  const clients = new Set<Response>();

  const snapshot = (): Snapshot => ({ version, ...loadState(db) });
  const broadcast = () => {
    for (const res of clients) res.write(`event: change\ndata: ${JSON.stringify({ version })}\n\n`);
  };

  app.disable('x-powered-by');
  app.use(express.json({ limit: '100kb' }));

  /** Valida il body, esegue il servizio, incrementa la versione e risponde con lo stato aggiornato */
  const mutation =
    <S extends z.ZodTypeAny>(schema: S, run: (input: z.infer<S>, req: Request) => ServiceResult, status = 200) =>
    (req: Request, res: Response) => {
      const parsed = schema.safeParse(req.body ?? {});
      if (!parsed.success) throw new AppError(400, 'Dati non validi', firstIssue(parsed.error));
      const out = run(parsed.data, req);
      version++;
      broadcast();
      const body: MutationResponse = { ok: true, notice: out.notice, result: out.result, state: snapshot() };
      res.status(status).json(body);
    };

  const param = (req: Request, name: string) => String(req.params[name] ?? '');

  // ---------------------------------------------------------------- lettura
  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, version, time: clock().toISOString() });
  });

  app.get('/api/state', (_req, res) => {
    res.json(snapshot());
  });

  app.get('/api/events', (req, res) => {
    res.set({ 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
    res.flushHeaders();
    res.write(`retry: 3000\nevent: change\ndata: ${JSON.stringify({ version })}\n\n`);
    clients.add(res);
    const ping = setInterval(() => res.write(': ping\n\n'), 25_000);
    req.on('close', () => {
      clearInterval(ping);
      clients.delete(res);
    });
  });

  // ---------------------------------------------------------------- HR / paghe
  const hrKpis = (req: Request) => {
    const parsed = hrFilterSchema.safeParse(req.query);
    if (!parsed.success) throw new AppError(400, 'Filtro non valido', firstIssue(parsed.error));
    return { filter: parsed.data.department, kpis: computeHrKpis(loadState(db).employees, parsed.data.department) };
  };

  app.get('/api/hr/kpis', (req, res) => {
    const { filter, kpis } = hrKpis(req);
    res.json({ scope: filter, ...kpis });
  });

  app.get('/api/hr/export.csv', (req, res) => {
    const { kpis } = hrKpis(req);
    res.set({ 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="buste_paga_kpi_hr.csv"' });
    res.send(buildPayrollCsv(kpis));
  });

  app.get('/api/hr/export.json', (req, res) => {
    const { filter, kpis } = hrKpis(req);
    res.set({ 'Content-Type': 'application/json; charset=utf-8', 'Content-Disposition': 'attachment; filename="estrazione_dati_hr_paghe.json"' });
    res.send(buildPayrollJson(kpis, filter, clock().toISOString()));
  });

  // ---------------------------------------------------------------- mutazioni
  app.post('/api/leave-requests', mutation(leaveSchema, (b) => services.submitLeave(b), 201));
  app.post('/api/leave-requests/:id/decision', mutation(leaveDecisionSchema, (b, req) => services.decideLeave(param(req, 'id'), b)));
  app.post('/api/justifications', mutation(justificationSchema, (b) => services.submitJustification(b), 201));
  app.post('/api/justifications/:id/decision', mutation(decisionSchema, (b, req) => services.decideJustification(param(req, 'id'), b.decision)));
  app.post('/api/scans', mutation(scanSchema, (b) => services.registerScan(b), 201));
  app.post('/api/employees', mutation(employeeSchema, (b) => services.upsertEmployee({ ...b, id: undefined }), 201));
  app.put('/api/employees/:id', mutation(employeeSchema, (b, req) => services.upsertEmployee({ ...b, id: param(req, 'id') })));
  app.put('/api/shifts', mutation(shiftSchema, (b) => services.setShift(b)));
  app.post('/api/overtime/:key/decision', mutation(decisionSchema, (b, req) => services.decideOvertime(param(req, 'key'), b.decision)));

  app.post(
    '/api/admin/reset',
    mutation(z.object({}), () => {
      if (!allowReset) throw new AppError(403, 'Reset disabilitato', 'Imposta ALLOW_DEMO_RESET=true per abilitarlo.');
      seedDatabase(db, buildSeed(toISODate(clock())));
      return { notice: { kind: 'info', title: 'Dati demo ripristinati' } };
    }),
  );

  app.all('/api/*', () => {
    throw new AppError(404, 'Endpoint non trovato');
  });

  // ---------------------------------------------------------------- client (produzione)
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
