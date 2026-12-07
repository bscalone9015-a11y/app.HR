import { useMemo, useState } from 'react';
import { Badge, Card, cx, EmptyState, StatusBadge } from '../../components/ui/primitives';
import { SHIFT_STYLE, SHIFTS } from '../../domain/constants';
import { liveStationOf } from '../../domain/rules';
import { WEEK_DAYS, type DepartmentId, type WeekDay } from '../../domain/types';
import { todayISO, weekDayOf } from '../../lib/dates';
import { useApp } from '../../store/appStore';

/**
 * Capoturno › La mia squadra: i lavoratori del reparto pianificati nel suo stesso turno.
 * Sola consultazione (il listone lo gestiscono caporeparto e HR).
 */
export function TeamPanel({ deptId, leadEmployeeId }: { deptId: DepartmentId; leadEmployeeId?: string }) {
  const employees = useApp((s) => s.employees);
  const shifts = useApp((s) => s.shifts);
  const attendance = useApp((s) => s.attendance);
  const today = todayISO();
  const [day, setDay] = useState<WeekDay>(() => weekDayOf(today));
  const isToday = day === weekDayOf(today);

  const myShift = leadEmployeeId ? shifts[leadEmployeeId]?.[day] : undefined;
  const working = Boolean(myShift && SHIFTS[myShift].working);
  const team = useMemo(
    () => (working ? employees.filter((e) => e.department === deptId && !e.indirect && shifts[e.id]?.[day] === myShift).sort((a, b) => a.name.localeCompare(b.name)) : []),
    [employees, shifts, deptId, day, myShift, working],
  );
  const def = myShift ? SHIFTS[myShift] : undefined;

  return (
    <Card
      title="La mia squadra"
      subtitle={working && def ? `Turno ${def.label} ${def.start}–${def.end} · ${team.length} lavoratori` : 'Lavoratori del reparto nel tuo turno'}
    >
      <div className="mb-4 grid grid-cols-7 gap-1" role="tablist" aria-label="Giorno della settimana" data-testid="team-days">
        {WEEK_DAYS.map((d) => {
          const c = leadEmployeeId ? shifts[leadEmployeeId]?.[d] : undefined;
          return (
            <button key={d} type="button" role="tab" aria-selected={day === d} onClick={() => setDay(d)} className={cx('rounded-lg px-1 py-1.5 text-center text-xs', day === d ? 'bg-brand-600 font-semibold text-white' : 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300')}>
              {d}
              <span className="block text-[10px] opacity-80">{c ?? '—'}</span>
            </button>
          );
        })}
      </div>
      {!working ? (
        <EmptyState>{def ? `${day}: sei a ${def.label.toLowerCase()}, nessuna squadra da seguire.` : 'Nessun turno pianificato per te in questo giorno.'}</EmptyState>
      ) : team.length === 0 ? (
        <EmptyState>Nessun lavoratore del reparto è pianificato nel tuo turno.</EmptyState>
      ) : (
        <ul className="divide-y divide-slate-100 dark:divide-slate-800" data-testid="team-list">
          {team.map((e) => {
            const live = isToday ? liveStationOf(e.id, attendance, today) : undefined;
            const rec = isToday ? attendance[`${e.id}|${today}`] : undefined;
            return (
              <li key={e.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2.5" data-testid={`team-${e.id}`}>
                <span className={cx('rounded-md px-1.5 py-0.5 text-xs font-semibold ring-1', SHIFT_STYLE[myShift!])}>{myShift}</span>
                <span className="min-w-0 flex-1 basis-0">
                  <span className="block truncate font-medium">{e.name}</span>
                  <span className="block truncate text-xs text-slate-500">{e.code} · {e.role}{e.station ? ` · ${e.station}` : ''}</span>
                </span>
                <span className="flex w-full flex-wrap items-center gap-1.5 pl-8 sm:w-auto sm:pl-0">
                  {isToday && (live ? <Badge tone="green">In macchina · {live.station}</Badge> : rec?.turnstileIn && !rec.turnstileOut ? <Badge tone="amber">Entrato, non in macchina</Badge> : null)}
                  <StatusBadge status={e.status} />
                  {e.phone && <a className="text-xs text-brand-700 hover:underline dark:text-sky-300" href={`tel:${e.phone}`}>{e.phone}</a>}
                </span>
              </li>
            );
          })}
        </ul>
      )}
    </Card>
  );
}
