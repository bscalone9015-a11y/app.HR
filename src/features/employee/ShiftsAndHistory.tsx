import { SHIFT_STYLE, SHIFTS } from '../../domain/constants';
import { partialLabel } from '../../domain/rules';
import { WEEK_DAYS, type Employee } from '../../domain/types';
import { useApp } from '../../store/appStore';
import { Card, cx, EmptyState, StatusBadge } from '../../components/ui/primitives';
import { formatDate, todayISO, weekDayOf } from '../../lib/dates';

export function ShiftsAndHistory({ employee }: { employee: Employee }) {
  const plan = useApp((s) => s.shifts[employee.id]);
  const requests = useApp((s) => s.requests);
  const mine = requests.filter((r) => r.employeeId === employee.id);
  const todayWd = weekDayOf(todayISO());

  return (
    <>
      <Card title="I miei turni" subtitle="Programmazione settimana corrente">
        <div className="grid grid-cols-7 gap-1.5">
          {WEEK_DAYS.map((d) => {
            const code = plan?.[d];
            const def = code ? SHIFTS[code] : undefined;
            return (
              <div key={d} className={cx('rounded-xl p-1.5 text-center', d === todayWd && 'ring-2 ring-brand-500')}>
                <p className="text-[11px] font-medium text-slate-500">{d}</p>
                <div className={cx('mt-1 rounded-lg py-2 text-sm font-bold ring-1 ring-inset', code ? SHIFT_STYLE[code] : 'bg-slate-50 text-slate-400 ring-slate-200')}>{code ?? '—'}</div>
                <p className="mt-1 hidden text-[10px] leading-tight text-slate-500 sm:block">{def?.start ? `${def.start}–${def.end}` : def?.label ?? ''}</p>
              </div>
            );
          })}
        </div>
        <p className="mt-3 text-xs text-slate-500">M 06–14 · P 14–22 · N 22–06 · G 08–17 · R riposo · F ferie/assenza</p>
      </Card>

      <Card title="Storico richieste" subtitle={`${mine.length} richieste`}>
        {mine.length === 0 ? (
          <EmptyState>Nessuna richiesta inviata.</EmptyState>
        ) : (
          <ul className="divide-y divide-slate-100 dark:divide-slate-800" data-testid="request-history">
            {mine.map((r) => (
              <li key={r.id} className="py-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="text-sm font-medium">{r.type}</p>
                    <p className="text-xs text-slate-500">
                      {formatDate(r.startDate)}{r.endDate !== r.startDate && ` → ${formatDate(r.endDate)}`}{r.partial && ` · ${partialLabel(r.partial)}`}
                      {r.notes && ` · ${r.notes}`}
                    </p>
                  </div>
                  <StatusBadge status={r.status} />
                </div>
                {r.reason && r.status !== 'Approvato' && <p className="mt-1 rounded-lg bg-slate-50 p-2 text-xs text-slate-600 dark:bg-slate-800 dark:text-slate-300">{r.reason}</p>}
              </li>
            ))}
          </ul>
        )}
      </Card>
    </>
  );
}
