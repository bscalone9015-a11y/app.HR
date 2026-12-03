import { useMemo, useState } from 'react';
import { SPECIAL_LEAVES } from '../../domain/constants';
import { workingDaysBetween } from '../../lib/dates';
import { DEPARTMENT_IDS, LEAVE_TYPES, type DepartmentId, type LeaveType } from '../../domain/types';
import { useApp } from '../../store/appStore';
import { Button, Card, EmptyState, TableWrap, td, th } from '../../components/ui/primitives';

// Slot categoriali fissi (definiti come CSS vars in index.css, con varianti dark)
const SERIES_VAR = ['var(--series-1)', 'var(--series-2)', 'var(--series-3)', 'var(--series-4)', 'var(--series-5)'];

interface Tip { x: number; y: number; text: string }

/** companyWide: confronto tra tutti i reparti (HR); altrimenti solo il reparto dell'utente */
export function AnalyticsPanel({ deptId, companyWide }: { deptId: DepartmentId; companyWide: boolean }) {
  const requests = useApp((s) => s.requests);
  const [scopeChoice, setScope] = useState<'DEPT' | 'ALL'>('ALL');
  const scope = companyWide ? scopeChoice : 'DEPT';
  const [tableView, setTableView] = useState(false);
  const [tip, setTip] = useState<Tip | null>(null);

  // Solo assenze effettive o richieste in attesa (le rifiutate non pesano)
  const counted = useMemo(() => requests.filter((r) => r.status === 'Approvato' || r.status === 'In attesa'), [requests]);
  const days = (r: (typeof counted)[number]) => Math.max(1, workingDaysBetween(r.startDate, r.endDate));

  const byType = useMemo(() => {
    const src = scope === 'ALL' ? counted : counted.filter((r) => r.department === deptId);
    const m = new Map<LeaveType, { n: number; d: number }>(LEAVE_TYPES.map((t) => [t, { n: 0, d: 0 }]));
    for (const r of src) {
      const v = m.get(r.type);
      if (v) { v.n += 1; v.d += days(r); }
    }
    return [...m.entries()].map(([type, v]) => ({ type, ...v })).sort((a, b) => b.d - a.d);
  }, [counted, scope, deptId]);
  const maxTypeDays = Math.max(1, ...byType.map((x) => x.d));

  const byDept = useMemo(
    () =>
      (companyWide ? DEPARTMENT_IDS : [deptId]).map((id) => {
        const rs = counted.filter((r) => r.department === id);
        const total = rs.reduce((s, r) => s + days(r), 0);
        const segs = SPECIAL_LEAVES.map((t) => rs.filter((r) => r.type === t).reduce((s, r) => s + days(r), 0));
        const special = segs.reduce((a, b) => a + b, 0);
        return { id, segs, special, total, incidence: total ? (special / total) * 100 : 0 };
      }),
    [counted, companyWide, deptId],
  );
  const maxDeptDays = Math.max(1, ...byDept.map((d) => d.special));

  const showTip = (e: React.MouseEvent | React.FocusEvent, text: string) => {
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    setTip({ x: r.left + r.width / 2, y: r.top, text });
  };

  return (
    <div className="viz-root space-y-4" onMouseLeave={() => setTip(null)}>
      <Card
        title="Ripartizione assenze per causale"
        subtitle="Giorni lavorativi di assenza (approvate + in attesa)"
        actions={
          <>
            {companyWide && <div className="inline-flex rounded-lg bg-slate-100 p-0.5 text-xs dark:bg-slate-800">
              {(['ALL', 'DEPT'] as const).map((s) => (
                <button key={s} type="button" aria-pressed={scope === s} onClick={() => setScope(s)} className={`rounded-md px-2.5 py-1 ${scope === s ? 'bg-white font-semibold shadow dark:bg-slate-900' : 'text-slate-600 dark:text-slate-400'}`}>
                  {s === 'ALL' ? 'Azienda' : deptId}
                </button>
              ))}
            </div>}
            <Button size="sm" variant="ghost" onClick={() => setTableView((v) => !v)}>{tableView ? 'Grafico' : 'Tabella'}</Button>
          </>
        }
      >
        {byType.every((x) => x.d === 0) ? (
          <EmptyState>Nessuna assenza registrata.</EmptyState>
        ) : tableView ? (
          <TableWrap>
            <thead><tr><th className={th}>Causale</th><th className={`${th} text-right`}>Richieste</th><th className={`${th} text-right`}>Giorni</th></tr></thead>
            <tbody className="divide-y divide-slate-100 tabular-nums dark:divide-slate-800">
              {byType.map((x) => <tr key={x.type}><td className={td}>{x.type}</td><td className={`${td} text-right`}>{x.n}</td><td className={`${td} text-right`}>{x.d}</td></tr>)}
            </tbody>
          </TableWrap>
        ) : (
          <ul className="space-y-1.5" data-testid="chart-causali">
            {byType.map((x) => (
              <li key={x.type} className="grid grid-cols-[minmax(0,9.5rem)_1fr] items-center gap-3 text-sm">
                <span className="truncate text-slate-600 dark:text-slate-300">{x.type}</span>
                <div
                  className="flex h-6 items-center gap-2 rounded outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
                  tabIndex={0}
                  onMouseEnter={(e) => showTip(e, `${x.type}: ${x.d} giorni · ${x.n} richieste`)}
                  onFocus={(e) => showTip(e, `${x.type}: ${x.d} giorni · ${x.n} richieste`)}
                  onBlur={() => setTip(null)}
                >
                  {x.d > 0 && <div className="h-3.5 rounded-r" style={{ width: `${(x.d / maxTypeDays) * 85}%`, background: 'var(--series-1)' }} />}
                  <span className="text-xs tabular-nums text-slate-500">{x.d}g</span>
                </div>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Card title="Incidenza permessi speciali & congedi per reparto" subtitle="Giorni per causale speciale · % sul totale giorni di assenza del reparto">
        <div className="mb-3 flex flex-wrap gap-x-4 gap-y-1 text-xs text-slate-600 dark:text-slate-300" aria-label="Legenda">
          {SPECIAL_LEAVES.map((t, i) => (
            <span key={t} className="inline-flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-sm" style={{ background: SERIES_VAR[i] }} />{t}
            </span>
          ))}
        </div>
        {tableView ? (
          <TableWrap>
            <thead><tr><th className={th}>Reparto</th>{SPECIAL_LEAVES.map((t) => <th key={t} className={`${th} text-right`}>{t}</th>)}<th className={`${th} text-right`}>Incidenza</th></tr></thead>
            <tbody className="divide-y divide-slate-100 tabular-nums dark:divide-slate-800">
              {byDept.map((d) => <tr key={d.id}><td className={td}>{d.id}</td>{d.segs.map((v, i) => <td key={i} className={`${td} text-right`}>{v}</td>)}<td className={`${td} text-right`}>{d.incidence.toFixed(0)}%</td></tr>)}
            </tbody>
          </TableWrap>
        ) : (
          <ul className="space-y-2" data-testid="chart-special">
            {byDept.map((d) => (
              <li key={d.id} className="grid grid-cols-1 gap-1 text-sm sm:grid-cols-[minmax(0,12rem)_1fr] sm:items-center sm:gap-3">
                <span className="truncate text-slate-600 dark:text-slate-300" title={d.id}>{d.id}</span>
                <div className="flex h-6 items-center gap-2">
                  <div className="flex h-3.5 gap-[2px]" style={{ width: `${(d.special / maxDeptDays) * 75}%` }}>
                    {d.segs.map((v, i) =>
                      v > 0 ? (
                        <div
                          key={i}
                          tabIndex={0}
                          className="h-full first:rounded-l-none last:rounded-r outline-none focus-visible:ring-2 focus-visible:ring-brand-500"
                          style={{ flexGrow: v, background: SERIES_VAR[i] }}
                          onMouseEnter={(e) => showTip(e, `${d.id} · ${SPECIAL_LEAVES[i]}: ${v} giorni`)}
                          onFocus={(e) => showTip(e, `${d.id} · ${SPECIAL_LEAVES[i]}: ${v} giorni`)}
                          onBlur={() => setTip(null)}
                        />
                      ) : null,
                    )}
                  </div>
                  <span className="whitespace-nowrap text-xs tabular-nums text-slate-500">{d.special}g · {d.incidence.toFixed(0)}%</span>
                </div>
              </li>
            ))}
          </ul>
        )}
      </Card>

      {tip && (
        <div role="tooltip" className="pointer-events-none fixed z-50 -translate-x-1/2 -translate-y-full rounded-lg bg-slate-900 px-2.5 py-1.5 text-xs text-white shadow-lg dark:bg-slate-100 dark:text-slate-900" style={{ left: tip.x, top: tip.y - 6 }}>
          {tip.text}
        </div>
      )}
    </div>
  );
}
