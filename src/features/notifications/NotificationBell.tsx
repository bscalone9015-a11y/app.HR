import { useEffect, useState } from 'react';
import { NOTICE_HOURS, REMINDER_MINUTES, SHIFTS } from '../../domain/constants';
import { nextShiftReminder } from '../../domain/rules';
import type { AppNotification } from '../../domain/types';
import { Button, cx } from '../../components/ui/primitives';
import { formatDateTime, todayISO } from '../../lib/dates';
import { requestSystemPermission, systemPermission, type SystemPermission } from '../../lib/systemNotify';
import { useApp } from '../../store/appStore';

const KIND = {
  rifiuto: { icon: '⛔', label: 'Rifiuto', tone: 'bg-rose-50 text-rose-700 dark:bg-rose-900/40 dark:text-rose-200' },
  turno: { icon: '⏰', label: 'Turno', tone: 'bg-sky-50 text-sky-700 dark:bg-sky-900/40 dark:text-sky-200' },
} as const;

/** Campanella con il centro notifiche del lavoratore: rifiuti e promemoria turno */
export function NotificationBell({ employeeId }: { employeeId: string }) {
  const notifications = useApp((s) => s.notifications);
  const employee = useApp((s) => s.employees.find((e) => e.id === employeeId));
  const plan = useApp((s) => s.shifts[employeeId]);
  const requests = useApp((s) => s.requests);
  const demo = useApp((s) => s.authConfig?.demo ?? false);
  const markRead = useApp((s) => s.markNotificationsRead);
  const testReminder = useApp((s) => s.testReminder);
  const [open, setOpen] = useState(false);
  const [perm, setPerm] = useState<SystemPermission>(systemPermission);
  const [now, setNow] = useState(() => new Date());

  const unread = notifications.filter((n) => !n.readAt).length;
  const next = employee ? nextShiftReminder(employee, plan, requests, now, todayISO()) : undefined;

  useEffect(() => {
    if (!open) return;
    setNow(new Date());
    // aprire il pannello segna le notifiche come lette
    if (unread > 0) void markRead();
    const close = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    window.addEventListener('keydown', close);
    return () => window.removeEventListener('keydown', close);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  return (
    <div className="relative">
      <button
        type="button"
        data-testid="notification-bell"
        aria-label={unread ? `Notifiche: ${unread} da leggere` : 'Notifiche'}
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        className="relative flex h-9 w-9 items-center justify-center rounded-lg text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"
      >
        <svg aria-hidden viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M6 8a6 6 0 1 1 12 0c0 7 3 9 3 9H3s3-2 3-9" />
          <path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" />
        </svg>
        {unread > 0 && (
          <span data-testid="notification-count" className="absolute -right-0.5 -top-0.5 min-w-[1.1rem] rounded-full bg-rose-600 px-1 text-center text-[11px] font-semibold leading-[1.1rem] text-white">
            {unread}
          </span>
        )}
      </button>

      {open && (
        <>
          <div className="fixed inset-0 z-30" aria-hidden onClick={() => setOpen(false)} />
          <section
            role="dialog"
            aria-label="Notifiche"
            data-testid="notification-panel"
            className="fixed inset-x-2 top-16 z-40 max-h-[75vh] overflow-y-auto rounded-2xl border border-slate-200 bg-white shadow-xl dark:border-slate-700 dark:bg-slate-900 sm:absolute sm:inset-x-auto sm:right-0 sm:top-11 sm:w-96"
          >
            <header className="flex items-center justify-between gap-2 border-b border-slate-100 px-4 py-3 dark:border-slate-800">
              <h2 className="font-semibold">Notifiche</h2>
              <button type="button" onClick={() => setOpen(false)} className="rounded-lg px-2 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200" aria-label="Chiudi">✕</button>
            </header>

            <div className="space-y-2 border-b border-slate-100 bg-slate-50 px-4 py-3 text-sm dark:border-slate-800 dark:bg-slate-800/50" data-testid="next-reminder">
              <p className="text-slate-600 dark:text-slate-300">
                <span aria-hidden>⏰ </span>
                {next ? (
                  <>
                    Prossimo promemoria: <strong className="capitalize">{formatDateTime(next.at.toISOString())}</strong>, {REMINDER_MINUTES} minuti prima del turno{' '}
                    {SHIFTS[next.code].label} delle {SHIFTS[next.code].start}.
                  </>
                ) : (
                  <>Nessun turno lun–ven nelle prossime due settimane.</>
                )}
              </p>
              <p className="text-xs text-slate-500">
                Ricevi un avviso {REMINDER_MINUTES} minuti prima di ogni turno da lunedì a venerdì e quando una tua richiesta viene rifiutata
                (anche in automatico per la soglia del 10% o per preavviso inferiore a {NOTICE_HOURS} ore).
              </p>
              <div className="flex flex-wrap gap-2">
                {perm === 'default' && (
                  <Button size="sm" variant="secondary" onClick={() => void requestSystemPermission().then(setPerm)} data-testid="enable-system-notifications">
                    Attiva avvisi sul dispositivo
                  </Button>
                )}
                {perm === 'granted' && <span className="text-xs text-emerald-700 dark:text-emerald-400">✓ Avvisi sul dispositivo attivi</span>}
                {demo && (
                  <Button size="sm" variant="secondary" onClick={() => void testReminder()} data-testid="test-reminder">
                    Prova promemoria turno
                  </Button>
                )}
              </div>
            </div>

            {notifications.length === 0 ? (
              <p className="px-4 py-6 text-center text-sm text-slate-500">Nessuna notifica.</p>
            ) : (
              <ul className="divide-y divide-slate-100 dark:divide-slate-800" data-testid="notification-list">
                {notifications.map((n) => <Item key={n.id} n={n} />)}
              </ul>
            )}
          </section>
        </>
      )}
    </div>
  );
}

function Item({ n }: { n: AppNotification }) {
  const k = KIND[n.kind];
  return (
    <li className={cx('flex gap-3 px-4 py-3', !n.readAt && 'bg-brand-50/60 dark:bg-sky-900/20')}>
      <span aria-hidden className={cx('flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-sm', k.tone)}>{k.icon}</span>
      <div className="min-w-0 flex-1">
        <p className="text-sm font-semibold">{n.title}</p>
        {n.message && <p className="mt-0.5 text-sm text-slate-600 dark:text-slate-300">{n.message}</p>}
        <p className="mt-1 text-xs text-slate-500">{k.label} · {formatDateTime(n.createdAt)}</p>
      </div>
      {!n.readAt && <span className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-brand-600" aria-label="Da leggere" />}
    </li>
  );
}
