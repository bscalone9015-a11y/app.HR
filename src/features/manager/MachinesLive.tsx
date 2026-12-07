import { useEffect, useMemo, useState } from 'react';
import { Badge, Card, cx, EmptyState } from '../../components/ui/primitives';
import { SHIFTS } from '../../domain/constants';
import { machineBoard } from '../../domain/rules';
import { weekDayOf } from '../../lib/dates';
import type { Department } from '../../domain/types';
import { formatDateTime, todayISO } from '../../lib/dates';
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
export function MachinesLive({ department }: { department: Department }) {
  const employees = useApp((s) => s.employees);
  const attendance = useApp((s) => s.attendance);
  const scans = useApp((s) => s.scans);
  const shifts = useApp((s) => s.shifts);
  const live = useApp((s) => s.live);
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 30_000);
    return () => clearInterval(t);
  }, []);

  const today = todayISO();
  const roster = useMemo(() => employees.filter((e) => e.department === department.id), [employees, department.id]);
  const { machines, noTotem } = useMemo(() => machineBoard(department.stations, roster, attendance, today), [department.stations, roster, attendance, today]);
  const working = machines.reduce((n, m) => n + m.operators.length, 0);
  const ids = new Set(roster.map((e) => e.id));
  // ultimi cambi macchina di oggi (scansioni al totem)
  const moves = scans.filter((s) => s.target === 'TOTEM' && ids.has(s.employeeId) && s.at.slice(0, 10) === today).slice(0, 8);
  const nameOf = (id: string) => employees.find((e) => e.id === id)?.name ?? id;

  // verifiche live: chi oggi è in turno (o ha già timbrato) e a che punto è con tornello e totem
  const wd = weekDayOf(today);
  const checks = roster
    .map((e) => {
      const code = shifts[e.id]?.[wd];
      const rec = attendance[`${e.id}|${today}`];
      const inShift = Boolean(code && SHIFTS[code].working) && e.status !== 'Malattia' && e.status !== 'Assente / Permesso';
      return { e, code, rec, inShift };
    })
    .filter((x) => x.inShift || x.rec?.turnstileIn)
    .sort((a, b) => a.e.name.localeCompare(b.e.name));
  const verdict = (c: (typeof checks)[number]) => {
    const { e, rec } = c;
    if (rec?.turnstileOut) return <Badge>Uscito {rec.turnstileOut}</Badge>;
    if (!rec?.turnstileIn) {
      const start = c.code ? SHIFTS[c.code].start : undefined;
      const nowHm = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
      return start && nowHm < start ? <Badge>Turno dalle {start}</Badge> : <Badge tone="red">Non timbrato</Badge>;
    }
    if (e.indirect) return <Badge tone="green">Tornello OK · indiretto</Badge>;
    return rec.totemIn ? <Badge tone="green">Doppio check OK</Badge> : <Badge tone="amber">⚠ Manca totem</Badge>;
  };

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

      <Card title="Verifiche live dei lavoratori" subtitle={`${checks.filter((c) => c.rec?.turnstileIn).length}/${checks.length} hanno timbrato al tornello · operatori: tornello + totem, capi: solo tornello`}>
        {checks.length === 0 ? (
          <EmptyState>Nessun lavoratore in turno oggi.</EmptyState>
        ) : (
          <ul className="divide-y divide-slate-100 text-sm dark:divide-slate-800" data-testid="live-checks">
            {checks.map((c) => (
              <li key={c.e.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2">
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium">{c.e.name}</span>
                  <span className="block truncate text-xs text-slate-500">
                    {c.code ? `Turno ${c.code}` : 'Fuori turno'} · tornello {c.rec?.turnstileIn ?? '—'}
                    {c.e.indirect ? '' : ` · totem ${c.rec?.totemIn ? `${c.rec.totemIn} ${c.rec.totemStation ?? ''}` : '—'}`}
                  </span>
                </span>
                {verdict(c)}
              </li>
            ))}
          </ul>
        )}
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
