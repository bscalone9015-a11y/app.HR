import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { BALANCE_FOR_LEAVE, HOURLY_LEAVES, NOTICE_HOURS, SHIFT_STYLE, SHIFTS } from '../../domain/constants';
import { absenceStart, ACTIVE_STATUSES, checkNotice, leaveHours, partialLabel, partialLeaveWindow, weekdaysBetween } from '../../domain/rules';
import { LEAVE_TYPES, type Employee, type LeaveRequest, type LeaveType, type PartialMode } from '../../domain/types';
import { useApp } from '../../store/appStore';
import { Button, Card, cx, Field, inputCls, StatusBadge } from '../../components/ui/primitives';
import { addDays, addMonths, formatDate, formatDateTime, parseISO, todayISO, weekDayOf } from '../../lib/dates';

const WEEKDAYS = ['Lun', 'Mar', 'Mer', 'Gio', 'Ven'] as const;
/** Mesi consultabili oltre quello corrente */
const MONTHS_AHEAD = 2;

const monthLabel = (iso: string) => parseISO(iso).toLocaleDateString('it-IT', { month: 'long', year: 'numeric' });
const longDay = (iso: string) => parseISO(iso).toLocaleDateString('it-IT', { weekday: 'long', day: 'numeric', month: 'long' });
const shortDay = (iso: string) => parseISO(iso).toLocaleDateString('it-IT', { weekday: 'short', day: 'numeric', month: 'short' });

/** Settimane (lun–ven) che coprono il mese: null per i giorni fuori mese */
function monthWeeks(monthStart: string): (string | null)[][] {
  const month = monthStart.slice(0, 7);
  let d = monthStart;
  while (weekDayOf(d) !== 'Lun') d = addDays(d, -1);
  const weeks: (string | null)[][] = [];
  while (d.slice(0, 7) <= month) {
    const week = WEEKDAYS.map((_, i) => {
      const day = addDays(d, i);
      return day.slice(0, 7) === month ? day : null;
    });
    if (week.some(Boolean)) weeks.push(week);
    d = addDays(d, 7);
  }
  return weeks;
}

type Load = 'free' | 'full' | 'over';
const LOAD_STYLE: Record<Load, { dot: string; text: string; label: string }> = {
  free: { dot: 'bg-emerald-500', text: 'text-emerald-700 dark:text-emerald-400', label: 'Posti liberi' },
  full: { dot: 'bg-amber-500', text: 'text-amber-700 dark:text-amber-400', label: 'Reparto al limite' },
  over: { dot: 'bg-rose-500', text: 'text-rose-700 dark:text-rose-400', label: 'Oltre soglia' },
};

/**
 * Calendario giorno per giorno (lun–ven). Si seleziona un giorno per vederne il dettaglio
 * e solo allora si può inviare la richiesta di ferie / permesso a partire da quel giorno.
 */
export function LeaveCalendar({ employee }: { employee: Employee }) {
  const requests = useApp((s) => s.requests);
  const plan = useApp((s) => s.shifts[employee.id]);
  const counts = useApp((s) => s.stats.calendar[employee.department]);
  const snap = useApp((s) => s.stats.absenteeism[employee.department]);
  const today = todayISO();
  const firstMonth = `${today.slice(0, 8)}01`;
  const [month, setMonth] = useState(firstMonth);
  const [selected, setSelected] = useState<string | null>(null);

  const mine = useMemo(() => requests.filter((r) => r.employeeId === employee.id), [requests, employee.id]);
  const max = snap?.max ?? 0;
  // il preavviso si misura in ore: l'ora corrente si aggiorna ogni minuto
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 60_000);
    return () => clearInterval(t);
  }, []);
  /** Meno di 48 ore all'inizio del turno di quel giorno */
  const tooSoonFor = (day: string) => absenceStart(day, plan?.[weekDayOf(day)]).getTime() - now.getTime() < NOTICE_HOURS * 3_600_000;

  /** Richieste attive del lavoratore che coprono il giorno */
  const ownOn = (day: string) => mine.filter((r) => r.startDate <= day && r.endDate >= day);
  const ownActiveOn = (day: string) => ownOn(day).some((r) => ACTIVE_STATUSES.includes(r.status));
  const absentOn = (day: string) => counts?.[day] ?? 0;
  const loadOf = (day: string): Load => {
    const n = absentOn(day);
    return n > max ? 'over' : n >= max ? 'full' : 'free';
  };

  const weeks = useMemo(() => monthWeeks(month), [month]);
  const lastMonth = addMonths(firstMonth, MONTHS_AHEAD);

  return (
    <Card
      title="Calendario ferie e permessi"
      subtitle={`Tocca un giorno per richiedere un'assenza · preavviso minimo ${NOTICE_HOURS} ore dall'inizio del turno · max ${max} assenti al giorno nel reparto`}
    >
      <div data-testid="leave-calendar">
        <div className="mb-3 flex items-center justify-between gap-2">
          <Button size="sm" variant="secondary" aria-label="Mese precedente" data-testid="cal-prev" disabled={month <= firstMonth} onClick={() => setMonth(addMonths(month, -1))}>‹</Button>
          <p className="text-base font-semibold capitalize" aria-live="polite">{monthLabel(month)}</p>
          <Button size="sm" variant="secondary" aria-label="Mese successivo" data-testid="cal-next" disabled={month >= lastMonth} onClick={() => setMonth(addMonths(month, 1))}>›</Button>
        </div>

        <div className="grid grid-cols-5 gap-1.5" role="grid" aria-label={`Giorni lavorativi di ${monthLabel(month)}`}>
          {WEEKDAYS.map((d) => (
            <p key={d} className="pb-1 text-center text-xs font-medium text-slate-500" role="columnheader">{d}</p>
          ))}
          {weeks.flat().map((day, i) => {
            if (!day) return <div key={`x${i}`} aria-hidden />;
            const past = day < today;
            const load = loadOf(day);
            const own = ownOn(day)[0];
            const tooSoon = !past && tooSoonFor(day);
            return (
              <button
                key={day}
                type="button"
                role="gridcell"
                data-testid={`cal-day-${day}`}
                disabled={past}
                aria-pressed={selected === day}
                aria-label={`${longDay(day)}: ${absentOn(day)} assenti su massimo ${max}${own ? `, tua richiesta ${own.type} ${own.status}` : ''}${tooSoon ? ', preavviso insufficiente' : ''}`}
                onClick={() => setSelected(day)}
                className={cx(
                  'relative flex min-h-[3.75rem] flex-col items-start rounded-xl border p-1.5 text-left transition',
                  past
                    ? 'cursor-default border-transparent bg-slate-50 text-slate-300 dark:bg-slate-900 dark:text-slate-600'
                    : 'border-slate-200 bg-white hover:border-brand-400 dark:border-slate-700 dark:bg-slate-900',
                  tooSoon && 'bg-[repeating-linear-gradient(135deg,transparent_0_6px,rgb(148_163_184/0.15)_6px_8px)]',
                  selected === day && 'border-brand-600 ring-2 ring-brand-500',
                )}
              >
                <span className={cx('text-sm font-semibold tabular-nums', day === today && 'rounded-full bg-brand-600 px-1.5 text-white')}>{Number(day.slice(8))}</span>
                {!past && (
                  <span className={cx('mt-auto flex items-center gap-1 text-[11px] tabular-nums', LOAD_STYLE[load].text)}>
                    <span aria-hidden className={cx('h-1.5 w-1.5 rounded-full', LOAD_STYLE[load].dot)} />
                    {absentOn(day)}/{max}
                  </span>
                )}
                {own && (
                  <span
                    aria-hidden
                    className={cx(
                      'absolute right-1 top-1 h-2.5 w-2.5 rounded-full ring-2 ring-white dark:ring-slate-900',
                      own.status === 'Approvato' ? 'bg-emerald-500' : own.status === 'In attesa' ? 'bg-amber-400' : 'bg-violet-500',
                    )}
                  />
                )}
              </button>
            );
          })}
        </div>

        <ul className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-slate-500">
          {(Object.keys(LOAD_STYLE) as Load[]).map((l) => (
            <li key={l} className="flex items-center gap-1"><span aria-hidden className={cx('h-1.5 w-1.5 rounded-full', LOAD_STYLE[l].dot)} />{LOAD_STYLE[l].label}</li>
          ))}
          <li className="flex items-center gap-1"><span aria-hidden className="h-2.5 w-2.5 rounded-full bg-amber-400" />/<span aria-hidden className="h-2.5 w-2.5 rounded-full bg-emerald-500" /> tua richiesta</li>
          <li className="flex items-center gap-1"><span aria-hidden className="h-2.5 w-3 rounded-sm bg-[repeating-linear-gradient(135deg,transparent_0_3px,rgb(148_163_184/0.5)_3px_4px)] ring-1 ring-slate-300" /> meno di {NOTICE_HOURS} ore al turno</li>
        </ul>

        {selected ? (
          <DayPanel
            key={selected}
            employee={employee}
            day={selected}
            planCode={plan?.[weekDayOf(selected)]}
            own={ownOn(selected)}
            max={max}
            total={snap?.total ?? 0}
            absentOn={absentOn}
            ownActiveOn={ownActiveOn}
            now={now}
            onClose={() => setSelected(null)}
          />
        ) : (
          <p className="mt-4 rounded-xl bg-slate-50 p-3 text-sm text-slate-600 dark:bg-slate-800/60 dark:text-slate-300" data-testid="day-hint">
            Seleziona un giorno del calendario per vedere turno e disponibilità del reparto e inviare la richiesta.
          </p>
        )}
      </div>
    </Card>
  );
}

function DayPanel({
  employee,
  day,
  planCode,
  own,
  max,
  total,
  absentOn,
  ownActiveOn,
  now,
  onClose,
}: {
  employee: Employee;
  day: string;
  planCode?: keyof typeof SHIFTS;
  own: LeaveRequest[];
  max: number;
  total: number;
  absentOn: (d: string) => number;
  ownActiveOn: (d: string) => boolean;
  now: Date;
  onClose: () => void;
}) {
  const submitLeave = useApp((s) => s.submitLeave);
  const [type, setType] = useState<LeaveType>('Ferie');
  const [endDate, setEnd] = useState(day);
  const [notes, setNotes] = useState('');
  const [busy, setBusy] = useState(false);
  // permesso a ore: uscita anticipata o entrata posticipata nel turno del giorno
  const [duration, setDuration] = useState<'giorni' | 'ore'>('giorni');
  const [mode, setMode] = useState<PartialMode>('uscita');
  const [partHours, setPartHours] = useState(2);

  const endOptions = useMemo(() => weekdaysBetween(day, addDays(day, 27)), [day]);
  const shift = planCode ? SHIFTS[planCode] : undefined;
  const hourlyAllowed = HOURLY_LEAVES.includes(type) && !!shift?.working;
  const isPartial = duration === 'ore' && hourlyAllowed;
  const maxHours = partialLeaveWindow(day, planCode, mode, 1)?.maxHours ?? 0;
  const partHoursOk = Math.min(Math.max(1, partHours), Math.max(1, maxHours));
  const win = isPartial ? partialLeaveWindow(day, planCode, mode, partHoursOk) : undefined;
  const days = isPartial ? [day] : weekdaysBetween(day, endDate);
  const hours = isPartial ? partHoursOk : leaveHours(day, endDate);
  const balanceKey = BALANCE_FOR_LEAVE[type];

  // anteprima delle regole automatiche (il server decide comunque)
  const start = win?.start ?? absenceStart(day, planCode);
  const notice = checkNotice(type, start, now);
  const noticeKo = !notice.allowed;
  // il permesso a ore non pesa sulla soglia di assenti del reparto
  const fullDays = isPartial ? [] : days.filter((d) => absentOn(d) - (ownActiveOn(d) ? 1 : 0) + 1 > max);
  const balanceKo = balanceKey !== undefined && employee.balances[balanceKey] < hours;

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    const ok = await submitLeave({
      employeeId: employee.id,
      type,
      startDate: day,
      endDate: isPartial ? day : endDate,
      notes,
      partial: isPartial ? { mode, hours: partHoursOk } : undefined,
    });
    setBusy(false);
    if (ok) setNotes('');
  };

  return (
    <section className="mt-4 rounded-2xl border border-slate-200 p-3 dark:border-slate-700 sm:p-4" data-testid="day-panel" aria-label={`Dettaglio ${longDay(day)}`}>
      <div className="flex items-start justify-between gap-2">
        <h3 className="text-base font-semibold capitalize">{longDay(day)}</h3>
        <button type="button" onClick={onClose} className="rounded-lg px-2 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200" aria-label="Chiudi dettaglio">✕</button>
      </div>

      <dl className="mt-2 grid grid-cols-2 gap-2 text-sm">
        <div className="rounded-xl bg-slate-50 p-2 dark:bg-slate-800/60">
          <dt className="text-xs text-slate-500">Turno pianificato</dt>
          <dd className="mt-1 flex items-center gap-1.5">
            {planCode && <span className={cx('rounded-md px-1.5 text-xs font-bold ring-1 ring-inset', SHIFT_STYLE[planCode])}>{planCode}</span>}
            <span>{shift ? (shift.start ? `${shift.label} ${shift.start}–${shift.end}` : shift.label) : '—'}</span>
          </dd>
        </div>
        <div className="rounded-xl bg-slate-50 p-2 dark:bg-slate-800/60">
          <dt className="text-xs text-slate-500">Assenti nel reparto</dt>
          <dd className="mt-1 tabular-nums" data-testid="day-load"><strong>{absentOn(day)}</strong> su max {max} <span className="text-xs text-slate-500">({total} operatori)</span></dd>
        </div>
      </dl>

      {own.length > 0 && (
        <ul className="mt-3 space-y-1.5" aria-label="Le tue richieste in questo giorno">
          {own.map((r) => (
            <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-slate-50 px-3 py-2 text-sm dark:bg-slate-800/60">
              <span><strong>{r.type}</strong> · {formatDate(r.startDate)}{r.endDate !== r.startDate && ` → ${formatDate(r.endDate)}`}{r.partial && ` · ${partialLabel(r.partial)}`}</span>
              <StatusBadge status={r.status} />
              {r.reason && <span className="w-full text-xs text-slate-500">{r.reason}</span>}
            </li>
          ))}
        </ul>
      )}

      <form onSubmit={onSubmit} className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2" data-testid="leave-form">
        <Field label="Causale" hint={HOURLY_LEAVES.includes(type) ? undefined : `A ore: ${HOURLY_LEAVES.join(', ')}`}>
          {(id) => (
            <select id={id} name="type" className={inputCls} value={type} onChange={(e) => setType(e.target.value as LeaveType)}>
              {LEAVE_TYPES.map((t) => <option key={t}>{t}</option>)}
            </select>
          )}
        </Field>
        {hourlyAllowed ? (
          <div>
            <p className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-400" id="leave-duration-label">Durata</p>
            <div className="grid grid-cols-2 gap-1 rounded-xl bg-slate-100 p-1 dark:bg-slate-800" role="radiogroup" aria-labelledby="leave-duration-label">
              {(['giorni', 'ore'] as const).map((d) => (
                <button
                  key={d}
                  type="button"
                  role="radio"
                  aria-checked={duration === d}
                  data-testid={`leave-duration-${d}`}
                  onClick={() => setDuration(d)}
                  className={cx(
                    'rounded-lg px-3 py-2 text-sm font-medium transition',
                    duration === d ? 'bg-white text-slate-900 shadow-sm dark:bg-slate-900 dark:text-white' : 'text-slate-600 dark:text-slate-300',
                  )}
                >
                  {d === 'giorni' ? 'Giornata intera' : 'A ore'}
                </button>
              ))}
            </div>
          </div>
        ) : null}
        {isPartial ? (
          <>
            <Field label="Tipo di permesso">
              {(id) => (
                <select id={id} name="partialMode" data-testid="leave-partial-mode" className={inputCls} value={mode} onChange={(e) => setMode(e.target.value as PartialMode)}>
                  <option value="uscita">Uscita anticipata</option>
                  <option value="entrata">Entrata posticipata</option>
                </select>
              )}
            </Field>
            <Field label="Ore di permesso">
              {(id) => (
                <select id={id} name="partialHours" data-testid="leave-partial-hours" className={inputCls} value={partHoursOk} onChange={(e) => setPartHours(Number(e.target.value))}>
                  {Array.from({ length: maxHours }, (_, i) => i + 1).map((h) => <option key={h} value={h}>{h} {h === 1 ? 'ora' : 'ore'}</option>)}
                </select>
              )}
            </Field>
            {win && shift && (
              <p className="rounded-xl bg-brand-50 px-3 py-2 text-sm text-brand-900 sm:col-span-2 dark:bg-sky-900/30 dark:text-sky-100" data-testid="leave-partial-summary">
                Turno {shift.label} {shift.start}–{shift.end}: <strong>{mode === 'uscita' ? `esci alle ${win.time}` : `entri alle ${win.time}`}</strong> ({partHoursOk} {partHoursOk === 1 ? 'ora' : 'ore'} di permesso).
              </p>
            )}
          </>
        ) : (
          <Field label="Fino a (compreso)">
            {(id) => (
              <select id={id} name="endDate" className={inputCls} value={endDate} onChange={(e) => setEnd(e.target.value)}>
                {endOptions.map((d) => <option key={d} value={d}>{d === day ? 'Solo questo giorno' : shortDay(d)}</option>)}
              </select>
            )}
          </Field>
        )}
        <div className="sm:col-span-2">
          <Field label="Note / Protocollo">
            {(id) => <input id={id} name="notes" className={inputCls} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Es. protocollo certificato INPS, n. pratica" />}
          </Field>
        </div>

        {(noticeKo || fullDays.length > 0 || balanceKo) && (
          <div className="space-y-1.5 sm:col-span-2" data-testid="rule-warning" role="status">
            {noticeKo && (
              <p className="rounded-xl bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:bg-amber-900/30 dark:text-amber-200">
                <strong>Preavviso insufficiente.</strong> {type} va chiesto almeno {NOTICE_HOURS} ore prima dell'inizio del turno ({formatDateTime(start.toISOString())}):
                mancano {Math.max(0, Math.floor(notice.hoursLeft))} ore, il termine era {formatDateTime(notice.deadline.toISOString())}. La richiesta verrà rifiutata in automatico.
              </p>
            )}
            {!noticeKo && fullDays.length > 0 && (
              <p className="rounded-xl bg-rose-50 px-3 py-2 text-sm text-rose-900 dark:bg-rose-900/30 dark:text-rose-200">
                <strong>Reparto al completo</strong> il {fullDays.map(shortDay).join(', ')}: con te si supererebbe il massimo di {max} {max === 1 ? 'assente' : 'assenti'} al giorno. La richiesta verrà rifiutata in automatico.
              </p>
            )}
            {balanceKo && balanceKey && (
              <p className="rounded-xl bg-rose-50 px-3 py-2 text-sm text-rose-900 dark:bg-rose-900/30 dark:text-rose-200">
                <strong>Saldo insufficiente:</strong> richieste {hours}h, disponibili {employee.balances[balanceKey]}h.
              </p>
            )}
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2 sm:col-span-2">
          <p className="text-xs text-slate-500">
            {!noticeKo && <>Richiedibile fino al {formatDateTime(notice.deadline.toISOString())} · </>}
            {isPartial && win ? partialLabel({ mode, hours, time: win.time }) : <>{days.length} {days.length === 1 ? 'giorno' : 'giorni'} · {hours}h</>}
            {balanceKey && <> · saldo {employee.balances[balanceKey]}h</>}
          </p>
          <Button type="submit" data-testid="submit-leave" disabled={busy}>{busy ? 'Invio…' : 'Invia richiesta'}</Button>
        </div>
      </form>
    </section>
  );
}
