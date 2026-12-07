import { useMemo } from 'react';
import { Badge, Button, Card, cx, EmptyState } from '../../components/ui/primitives';
import { SHIFTS } from '../../domain/constants';
import { activeShifts, machineBoard, shiftIssues } from '../../domain/rules';
import { useNow } from '../../lib/useNow';
import type { Department } from '../../domain/types';
import { formatDateTime, toISODate } from '../../lib/dates';
import { useApp } from '../../store/appStore';

/** Minuti trascorsi da HH:mm di oggi */
const minutesSince = (hhmm: string, now: Date) => {
  const [h, m] = hhmm.split(':').map(Number);
  return Math.max(0, now.getHours() * 60 + now.getMinutes() - ((h ?? 0) * 60 + (m ?? 0)));
};
const duration = (min: number) => (min < 60 ? `${min} min` : `${Math.floor(min / 60)} h ${String(min % 60).padStart(2, '0')}`);

/**
 * Macchine del reparto in tempo reale: sotto ogni macchina gli operatori che ci stanno
 * lavorando, come registrato dal QR al totem. Cambia da solo a ogni nuova scansione.
 */
export function MachinesLive({ department, onOpenQueue }: { department: Department; onOpenQueue?: () => void }) {
  const employees = useApp((s) => s.employees);
  const attendance = useApp((s) => s.attendance);
  const scans = useApp((s) => s.scans);
  const shifts = useApp((s) => s.shifts);
  const live = useApp((s) => s.live);
  const now = useNow();

  const today = toISODate(now);
  const roster = useMemo(() => employees.filter((e) => e.department === department.id), [employees, department.id]);
  const { machines, noTotem } = useMemo(() => machineBoard(department.stations, roster, attendance, today), [department.stations, roster, attendance, today]);
  const working = machines.reduce((n, m) => n + m.operators.length, 0);
  const ids = new Set(roster.map((e) => e.id));
  // ultimi cambi macchina di oggi (scansioni al totem)
  const moves = scans.filter((s) => s.target === 'TOTEM' && ids.has(s.employeeId) && s.at.slice(0, 10) === today).slice(0, 8);
  const nameOf = (id: string) => employees.find((e) => e.id === id)?.name ?? id;

  // verifiche live del turno in corso: solo ritardi e timbrature non giustificate; si azzerano al cambio turno
  const slots = activeShifts(now, today);
  const requests = useApp((s) => s.requests);
  const justifications = useApp((s) => s.justifications);
  const issues = slots
    .flatMap((slot) => shiftIssues(slot, roster, attendance, shifts, justifications, requests, now, today))
    .filter((i) => i.status === 'Da giustificare');
  const slotLabel = slots.map((x) => `${SHIFTS[x.code].label} ${SHIFTS[x.code].start}–${SHIFTS[x.code].end}`).join(' + ') || 'nessun turno in corso';

  return (
    <div className="space-y-4" data-testid="machines-live">
      <Card
        title="Postazioni"
        subtitle={`${working} operatori in macchina su ${machines.length} postazioni · la postazione la assegna la scansione del QR al totem`}
        actions={
          <span className={cx('inline-flex items-center gap-1.5 rounded-full px-2 py-1 text-xs font-medium', live ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300' : 'bg-amber-50 text-amber-800')}>
            <span aria-hidden className={cx('h-2 w-2 rounded-full', live ? 'animate-pulse bg-emerald-500' : 'bg-amber-500')} />
            {live ? 'In tempo reale' : 'Riconnessione…'}
          </span>
        }
      >
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {machines.map((m) => (
            <section key={m.station} data-testid={`machine-${m.station}`} className={cx('rounded-xl border p-3', m.operators.length ? 'border-emerald-200 bg-emerald-50/50 dark:border-emerald-900 dark:bg-emerald-950/20' : 'border-slate-200 bg-slate-50 dark:border-slate-800 dark:bg-slate-900/60')}>
              <header className="flex items-center justify-between gap-2">
                <h3 className="font-mono text-sm font-semibold">{m.station}</h3>
                {m.operators.length ? <Badge tone="green">{m.operators.length} in macchina</Badge> : <Badge tone="slate">Ferma</Badge>}
              </header>
              {m.operators.length === 0 ? (
                <p className="mt-2 text-xs text-slate-500">Nessun operatore ha scansionato il QR su questo totem.</p>
              ) : (
                <ul className="mt-2 space-y-1.5" data-testid="machine-operators">
                  {m.operators.map(({ employee: e, since }) => (
                    <li key={e.id} className="flex items-center justify-between gap-2 rounded-lg bg-white px-2.5 py-1.5 text-sm shadow-sm dark:bg-slate-900">
                      <span className="min-w-0">
                        <span className="block truncate font-medium">{e.name}</span>
                        <span className="block truncate text-xs text-slate-500">{e.role}</span>
                      </span>
                      <span className="shrink-0 text-right text-xs tabular-nums text-slate-600 dark:text-slate-300">
                        dalle {since}
                        <span className="block text-slate-500">{duration(minutesSince(since, now))}</span>
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          ))}
        </div>
        {noTotem.length > 0 && (
          <p className="mt-3 rounded-xl bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:bg-amber-950/40 dark:text-amber-200" data-testid="no-totem">
            Entrati dal tornello ma non ancora in macchina: {noTotem.map((e) => e.name).join(', ')}.
          </p>
        )}
      </Card>

      <Card
        title={`Verifiche live · turno in corso (${issues.length})`}
        subtitle={`${slotLabel} · solo ritardi e timbrature non giustificate · si azzera a ogni cambio turno`}
        actions={onOpenQueue && <Button size="sm" variant="secondary" onClick={onOpenQueue} data-testid="open-queue">Attesa giustificativa</Button>}
      >
        {issues.length === 0 ? (
          <EmptyState>Nessun ritardo o timbratura da giustificare nel turno in corso.</EmptyState>
        ) : (
          <ul className="divide-y divide-slate-100 text-sm dark:divide-slate-800" data-testid="live-checks">
            {issues.map((i) => (
              <li key={i.key} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2">
                <span className="min-w-0 flex-1 basis-0">
                  <span className="block truncate font-medium">{i.employee.name}</span>
                  <span className="block text-xs text-slate-500">{i.detail}</span>
                </span>
                <Badge tone={i.kind === 'Ritardo' || i.kind === 'Manca totem' ? 'amber' : 'red'}>{i.kind}</Badge>
              </li>
            ))}
          </ul>
        )}
        <p className="mt-2 text-xs text-slate-500" data-testid="live-updated">Aggiornato alle {now.toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit' })}</p>
      </Card>

      <Card title="Cambi macchina di oggi" subtitle="Ultime scansioni QR ai totem del reparto">
        {moves.length === 0 ? (
          <EmptyState>Nessuna scansione al totem oggi.</EmptyState>
        ) : (
          <ul className="divide-y divide-slate-100 text-sm dark:divide-slate-800" data-testid="machine-moves">
            {moves.map((s) => (
              <li key={s.id} className="flex items-center justify-between gap-2 py-2">
                <span className="min-w-0 truncate"><span className="font-medium">{nameOf(s.employeeId)}</span> → <span className="font-mono">{s.station}</span></span>
                <span className="shrink-0 text-xs tabular-nums text-slate-500">{formatDateTime(s.at)}</span>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
