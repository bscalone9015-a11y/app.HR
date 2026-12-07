import { useMemo, useRef, useState, type TouchEvent } from 'react';
import { Badge, Button, Card, cx, Modal, StatusBadge } from '../../components/ui/primitives';
import { SHIFT_STYLE } from '../../domain/constants';
import { absentOnDay, ACTIVE_STATUSES, isAbsentStatus, isWeekday, maxAbsentFor, shiftBreakdown, weekdaysBetween, type ShiftGroup } from '../../domain/rules';
import type { DepartmentId, Employee, LeaveRequest } from '../../domain/types';
import { addDays, addMonths, formatDate, parseISO, todayISO, weekDayOf } from '../../lib/dates';
import { useApp } from '../../store/appStore';

const WEEKDAYS = ['Lun', 'Mar', 'Mer', 'Gio', 'Ven'] as const;
/** Mesi consultabili prima e dopo quello corrente */
const MONTHS_RANGE = 6;
const SWIPE_PX = 50;

const monthLabel = (iso: string) => parseISO(iso).toLocaleDateString('it-IT', { month: 'long', year: 'numeric' });
const longDay = (iso: string) => parseISO(iso).toLocaleDateString('it-IT', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });

/** Giorno lavorativo successivo (step 1) o precedente (step -1) */
const stepWeekday = (day: string, step: 1 | -1) => {
  let d = addDays(day, step);
  while (!isWeekday(d)) d = addDays(d, step);
  return d;
};
const firstWeekdayFrom = (day: string) => (isWeekday(day) ? day : stepWeekday(day, 1));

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

interface Absentee {
  employee: Employee;
  /** Richiesta che copre il giorno (assente se è solo lo stato di oggi) */
  request?: LeaveRequest;
}

/** Swipe orizzontale: sinistra = avanti, destra = indietro */
function useSwipe(onStep: (step: 1 | -1) => void) {
  const start = useRef<{ x: number; y: number } | null>(null);
  return {
    onTouchStart: (e: TouchEvent) => {
      const t = e.touches[0];
      start.current = t ? { x: t.clientX, y: t.clientY } : null;
    },
    onTouchEnd: (e: TouchEvent) => {
      const t = e.changedTouches[0];
      const s = start.current;
      start.current = null;
      if (!t || !s) return;
      const dx = t.clientX - s.x;
      if (Math.abs(dx) > SWIPE_PX && Math.abs(dx) > Math.abs(t.clientY - s.y) * 1.5) onStep(dx < 0 ? 1 : -1);
    },
  };
}

/**
 * Caporeparto / capoturno / HR: calendario lun–ven del reparto, da scorrere giorno per giorno.
 * Il dettaglio del giorno divide il reparto per turno (M/P/N/G) con i nomi degli assenti di ogni turno;
 * sul telefono si apre subito toccando un giorno.
 */
export function AbsenceCalendar({ deptId }: { deptId: DepartmentId }) {
  const employees = useApp((s) => s.employees);
  const requests = useApp((s) => s.requests);
  const shifts = useApp((s) => s.shifts);
  const today = todayISO();
  const currentMonth = `${today.slice(0, 8)}01`;
  const [selected, setSelected] = useState(() => firstWeekdayFrom(today));
  const [month, setMonth] = useState(`${firstWeekdayFrom(today).slice(0, 8)}01`);

  // soglia e turni sugli operatori; capireparto e capiturno (indiretti) sono elencati a parte
  const roster = useMemo(() => employees.filter((e) => e.department === deptId && !e.indirect), [employees, deptId]);
  const leads = useMemo(() => employees.filter((e) => e.department === deptId && e.indirect), [employees, deptId]);
  const max = maxAbsentFor(roster.length);
  const firstMonth = addMonths(currentMonth, -MONTHS_RANGE);
  const lastMonth = addMonths(currentMonth, MONTHS_RANGE);
  const minDay = firstWeekdayFrom(firstMonth);
  const maxDay = stepWeekday(addMonths(lastMonth, 1), -1);

  const weeks = useMemo(() => monthWeeks(month), [month]);
  const counts = useMemo(() => {
    const end = addDays(addMonths(month, 1), -1);
    return Object.fromEntries(weekdaysBetween(month, end).map((d) => [d, absentOnDay(deptId, employees, requests, d, today).size]));
  }, [month, deptId, employees, requests, today]);

  const absentIds = useMemo(() => absentOnDay(deptId, employees, requests, selected, today), [deptId, employees, requests, selected, today]);
  const groups = useMemo(() => shiftBreakdown(roster, shifts, absentIds, selected), [roster, shifts, absentIds, selected]);
  const absentees = useMemo((): Absentee[] => {
    const ids = absentIds;
    return roster
      .filter((e) => ids.has(e.id))
      .map((employee) => ({
        employee,
        request: requests.find((r) => r.employeeId === employee.id && ACTIVE_STATUSES.includes(r.status) && r.startDate <= selected && r.endDate >= selected),
      }))
      .sort((a, b) => a.employee.name.localeCompare(b.employee.name));
  }, [absentIds, requests, roster, selected]);

  const leadsAway = useMemo(() => {
    const ids = absentOnDay(deptId, employees, requests, selected, today, true);
    return leads.filter((e) => ids.has(e.id));
  }, [deptId, employees, requests, selected, today, leads]);

  const go = (day: string) => {
    const d = day < minDay ? minDay : day > maxDay ? maxDay : day;
    setSelected(d);
    setMonth(`${d.slice(0, 8)}01`);
  };
  const stepDay = (step: 1 | -1) => go(stepWeekday(selected, step));
  const stepMonth = (step: 1 | -1) => {
    const m = addMonths(month, step);
    if (m < firstMonth || m > lastMonth) return;
    setMonth(m);
    setSelected(firstWeekdayFrom(m === currentMonth ? (isWeekday(today) ? today : m) : m));
  };
  const daySwipe = useSwipe(stepDay);
  /** Sul telefono toccando un giorno si apre subito il foglio con la divisione per turni */
  const [sheet, setSheet] = useState(false);
  const pick = (day: string) => {
    setSelected(day);
    if (window.matchMedia('(max-width: 1023px)').matches) setSheet(true);
  };
  const monthSwipe = useSwipe(stepMonth);

  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-5" data-testid="absence-calendar">
      <Card className="lg:col-span-3" title="Calendario assenze" subtitle={`${roster.length} operatori · max ${max} assenti al giorno · scorri i giorni per vedere chi è assente`}>
        <div className="mb-3 flex items-center justify-between gap-2">
          <Button size="sm" variant="secondary" aria-label="Mese precedente" data-testid="abs-month-prev" disabled={month <= firstMonth} onClick={() => stepMonth(-1)}>‹</Button>
          <p className="text-base font-semibold capitalize" aria-live="polite" data-testid="abs-month">{monthLabel(month)}</p>
          <Button size="sm" variant="secondary" aria-label="Mese successivo" data-testid="abs-month-next" disabled={month >= lastMonth} onClick={() => stepMonth(1)}>›</Button>
        </div>
        <div className="grid touch-pan-y grid-cols-5 gap-1.5" role="grid" aria-label={`Assenti del reparto a ${monthLabel(month)}`} {...monthSwipe}>
          {WEEKDAYS.map((d) => <p key={d} className="pb-1 text-center text-xs font-medium text-slate-500" role="columnheader">{d}</p>)}
          {weeks.flat().map((day, i) => {
            if (!day) return <div key={`x${i}`} aria-hidden />;
            const c = counts[day] ?? 0;
            const tone = c > max ? 'bg-rose-500' : c > 0 && c >= max ? 'bg-amber-500' : c > 0 ? 'bg-sky-500' : 'bg-slate-300 dark:bg-slate-600';
            return (
              <button
                key={day}
                type="button"
                role="gridcell"
                data-testid={`abs-day-${day}`}
                aria-pressed={selected === day}
                aria-label={`${longDay(day)}: ${c} assenti su massimo ${max}`}
                onClick={() => pick(day)}
                className={cx(
                  'flex min-h-[3.5rem] flex-col items-start rounded-xl border p-1.5 text-left transition',
                  day < today ? 'border-slate-100 bg-slate-50 text-slate-500 dark:border-slate-800 dark:bg-slate-900/60' : 'border-slate-200 bg-white hover:border-brand-400 dark:border-slate-700 dark:bg-slate-900',
                  selected === day && 'border-brand-600 ring-2 ring-brand-500',
                )}
              >
                <span className={cx('text-sm font-semibold tabular-nums', day === today && 'rounded-full bg-brand-600 px-1.5 text-white')}>{Number(day.slice(8))}</span>
                <span className="mt-auto flex items-center gap-1 text-[11px] tabular-nums text-slate-600 dark:text-slate-300">
                  <span aria-hidden className={cx('h-1.5 w-1.5 rounded-full', tone)} />
                  {c}/{max}
                </span>
              </button>
            );
          })}
        </div>
        <ul className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-slate-500">
          <li className="flex items-center gap-1"><span aria-hidden className="h-1.5 w-1.5 rounded-full bg-sky-500" />Assenti sotto il massimo</li>
          <li className="flex items-center gap-1"><span aria-hidden className="h-1.5 w-1.5 rounded-full bg-amber-500" />Al limite</li>
          <li className="flex items-center gap-1"><span aria-hidden className="h-1.5 w-1.5 rounded-full bg-rose-500" />Oltre soglia</li>
          <li>Sul telefono: scorri a sinistra / destra per cambiare mese o giorno</li>
        </ul>
      </Card>

      <section
        className="order-first touch-pan-y rounded-2xl border border-slate-200 bg-white p-4 shadow-sm outline-none focus-visible:ring-2 focus-visible:ring-brand-500 dark:border-slate-800 dark:bg-slate-900 lg:order-none lg:col-span-2"
        aria-label="Assenti del giorno per turno"
        data-testid="abs-day-panel"
        tabIndex={0}
        onKeyDown={(e) => {
          if (e.key === 'ArrowRight') stepDay(1);
          if (e.key === 'ArrowLeft') stepDay(-1);
        }}
        {...daySwipe}
      >
        <DayDetail day={selected} today={today} roster={roster} groups={groups} absentees={absentees} max={max} canPrev={selected > minDay} canNext={selected < maxDay} onStep={stepDay} />
        {leadsAway.length > 0 && (
          <p className="mt-3 rounded-xl bg-slate-50 px-3 py-2 text-sm text-slate-600 dark:bg-slate-800/60 dark:text-slate-300" data-testid="leads-away">
            Responsabili assenti (fuori soglia): {leadsAway.map((e) => `${e.name} · ${e.role}`).join(', ')}
          </p>
        )}
      </section>

      <Modal open={sheet} title="Assenti per turno" onClose={() => setSheet(false)}>
        <div className="touch-pan-y" data-testid="abs-day-sheet" {...daySwipe}>
          <DayDetail day={selected} today={today} roster={roster} groups={groups} absentees={absentees} max={max} canPrev={selected > minDay} canNext={selected < maxDay} onStep={stepDay} testPrefix="sheet-" />
        </div>
      </Modal>
    </div>
  );
}

/** Intestazione del giorno, riepilogo e divisione per turno con i nomi degli assenti */
function DayDetail({ day, today, roster, groups, absentees, max, canPrev, canNext, onStep, testPrefix = '' }: {
  day: string;
  today: string;
  roster: Employee[];
  groups: ShiftGroup[];
  absentees: Absentee[];
  max: number;
  canPrev: boolean;
  canNext: boolean;
  onStep: (step: 1 | -1) => void;
  testPrefix?: string;
}) {
  const n = absentees.length;
  const level = n > max ? 'over' : n > 0 && n >= max ? 'full' : 'free';
  const pending = absentees.filter((a) => a.request?.status === 'In attesa').length;
  const info = new Map(absentees.map((a) => [a.employee.id, a]));
  const t = (id: string) => `${testPrefix}${id}`;

  return (
    <>
      <div className="flex items-center justify-between gap-2">
        <Button size="sm" variant="secondary" aria-label="Giorno precedente" data-testid={t('abs-prev-day')} disabled={!canPrev} onClick={() => onStep(-1)}>‹</Button>
        <div className="min-w-0 text-center">
          <p className="font-semibold capitalize" data-testid={t('abs-selected')} aria-live="polite">{longDay(day)}</p>
          {day === today ? <p className="text-xs text-brand-600">Oggi</p> : day < today ? <p className="text-xs text-slate-500">Giorno passato</p> : null}
        </div>
        <Button size="sm" variant="secondary" aria-label="Giorno successivo" data-testid={t('abs-next-day')} disabled={!canNext} onClick={() => onStep(1)}>›</Button>
      </div>

      <div className={cx('mt-3 rounded-xl px-3 py-2 text-sm', level === 'over' ? 'bg-rose-50 text-rose-800 dark:bg-rose-950/40 dark:text-rose-200' : level === 'full' ? 'bg-amber-50 text-amber-900 dark:bg-amber-950/40 dark:text-amber-200' : 'bg-slate-50 text-slate-700 dark:bg-slate-800/60 dark:text-slate-200')} data-testid={t('abs-summary')}>
        <strong className="tabular-nums">{n}</strong> assenti su <strong className="tabular-nums">{roster.length}</strong> operatori · in servizio {roster.length - n} · massimo {max}
        {level === 'over' ? ' — oltre soglia' : level === 'full' ? ' — reparto al limite' : ''}
        {pending > 0 && <span className="block text-xs">{pending} {pending === 1 ? 'richiesta' : 'richieste'} ancora da approvare</span>}
      </div>

      <div className="mt-3 space-y-2.5" data-testid={t('abs-shifts')}>
        {groups.map((g) => (
          <section key={g.code} className="rounded-xl border border-slate-200 p-3 dark:border-slate-700" data-testid={t(`abs-shift-${g.code}`)}>
            <header className="flex items-center justify-between gap-2">
              <span className="flex min-w-0 items-center gap-2">
                {g.code !== 'OFF' ? <span className={cx('rounded-md px-1.5 py-0.5 text-xs font-semibold ring-1 ring-inset', SHIFT_STYLE[g.code])}>{g.code}</span> : null}
                <span className="truncate text-sm font-semibold">{g.label}</span>
                {g.hours && <span className="text-xs tabular-nums text-slate-500">{g.hours}</span>}
              </span>
              <span className="shrink-0 text-xs tabular-nums text-slate-600 dark:text-slate-300">
                {g.code === 'OFF' ? `${g.absent.length} assenti` : <>in servizio <strong>{g.planned.length - g.absent.length}</strong>/{g.planned.length}</>}
              </span>
            </header>
            {g.absent.length === 0 ? (
              <p className="mt-1.5 text-xs text-emerald-700 dark:text-emerald-400">Nessun assente nel turno.</p>
            ) : (
              <ul className="mt-2 divide-y divide-slate-100 dark:divide-slate-800" data-testid={t('abs-list')}>
                {g.absent.map((e) => {
                  const r = info.get(e.id)?.request;
                  return (
                    <li key={e.id} className="flex items-start justify-between gap-3 py-2" data-testid="abs-name">
                      <div className="min-w-0">
                        <p className="truncate text-sm font-medium">{e.name}</p>
                        <p className="truncate text-xs text-slate-500"><span className="font-mono">{e.code}</span> · {e.role}</p>
                        {r && <p className="text-xs text-slate-500">{r.startDate === r.endDate ? formatDate(r.startDate) : `dal ${formatDate(r.startDate)} al ${formatDate(r.endDate)}`}</p>}
                      </div>
                      <div className="flex shrink-0 flex-col items-end gap-1">
                        <Badge tone={r?.type === 'Malattia' || (!r && e.status === 'Malattia') ? 'red' : 'violet'}>{r?.type ?? (isAbsentStatus(e) ? e.status : 'Assente')}</Badge>
                        {r && <StatusBadge status={r.status} />}
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        ))}
        {groups.length === 0 && <p className="text-center text-sm text-slate-500">Nessun operatore nel reparto.</p>}
      </div>
    </>
  );
}
