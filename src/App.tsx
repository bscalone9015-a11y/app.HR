import { useEffect, useState } from 'react';
import { Toaster } from './components/ui/Toaster';
import { Button, cx } from './components/ui/primitives';
import { EmployeeView } from './features/employee/EmployeeView';
import { ManagerView } from './features/manager/ManagerView';
import { useApp } from './store/appStore';

type View = 'employee' | 'manager';

export default function App() {
  const [view, setView] = useState<View>('employee');
  const employees = useApp((s) => s.employees);
  const resetDemo = useApp((s) => s.resetDemo);
  const status = useApp((s) => s.status);
  const error = useApp((s) => s.error);
  const live = useApp((s) => s.live);
  const init = useApp((s) => s.init);
  const refresh = useApp((s) => s.refresh);
  const [employeeId, setEmployeeId] = useState('emp-89421');
  const current = employees.some((e) => e.id === employeeId) ? employeeId : employees[0]?.id ?? '';

  useEffect(() => init(), [init]);

  if (status !== 'ready')
    return (
      <div className="flex min-h-screen items-center justify-center bg-slate-50 p-6 dark:bg-slate-950 dark:text-slate-100">
        <div className="max-w-sm text-center" role={status === 'error' ? 'alert' : 'status'}>
          <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-2xl bg-brand-600 text-xl font-bold text-white">W</div>
          {status === 'loading' ? (
            <p className="text-sm text-slate-600 dark:text-slate-400">Connessione al server WorkShift Pro…</p>
          ) : (
            <>
              <p className="font-semibold">Server non raggiungibile</p>
              <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">{error}</p>
              <p className="mt-1 text-xs text-slate-500">Verifica che l'API sia avviata (npm run dev).</p>
              <Button className="mt-4" onClick={() => void refresh()}>Riprova</Button>
            </>
          )}
        </div>
      </div>
    );

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 dark:text-slate-100">
      <header className="sticky top-0 z-30 border-b border-slate-200 bg-white/90 backdrop-blur dark:border-slate-800 dark:bg-slate-900/90">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center gap-3 px-4 py-3">
          <div className="flex items-center gap-2">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-brand-600 font-bold text-white">W</div>
            <div className="leading-tight">
              <p className="font-semibold">WorkShift Pro</p>
              <p className="text-[11px] text-slate-500">Gestione personale & presenze</p>
            </div>
          </div>
          <div className="ml-auto flex flex-wrap items-center gap-2">
            <div className="inline-flex rounded-lg bg-slate-100 p-0.5 dark:bg-slate-800" role="tablist" aria-label="Vista">
              {(['employee', 'manager'] as const).map((v) => (
                <button key={v} role="tab" type="button" aria-selected={view === v} data-testid={`view-${v}`} onClick={() => setView(v)} className={cx('rounded-md px-3 py-1.5 text-sm', view === v ? 'bg-white font-semibold shadow dark:bg-slate-900' : 'text-slate-600 dark:text-slate-400')}>
                  {v === 'employee' ? 'Dipendente' : 'Manager & HR'}
                </button>
              ))}
            </div>
            {view === 'employee' && (
              <select aria-label="Accedi come" data-testid="employee-select" className="max-w-[12rem] rounded-lg border-0 bg-white py-1.5 pl-2 pr-8 text-sm ring-1 ring-inset ring-slate-300 dark:bg-slate-800 dark:ring-slate-700" value={current} onChange={(e) => setEmployeeId(e.target.value)}>
                {employees.map((e) => <option key={e.id} value={e.id}>{e.name} · {e.code}</option>)}
              </select>
            )}
            <span
              data-testid="live-status"
              title={live ? 'Aggiornamenti in tempo reale attivi' : 'Connessione live assente: riconnessione in corso'}
              className={cx('inline-flex items-center gap-1.5 rounded-full px-2 py-1 text-xs font-medium', live ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300' : 'bg-amber-50 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300')}
            >
              <span aria-hidden className={cx('h-2 w-2 rounded-full', live ? 'bg-emerald-500' : 'bg-amber-500')} />
              {live ? 'Live' : 'Offline'}
            </span>
            <Button variant="ghost" size="sm" onClick={() => window.confirm('Ripristinare i dati demo? Tutte le modifiche salvate nel database andranno perse.') && void resetDemo()}>Reset demo</Button>
          </div>
        </div>
      </header>
      <main className="mx-auto max-w-7xl px-4 py-5">{view === 'employee' ? <EmployeeView employeeId={current} /> : <ManagerView />}</main>
      <Toaster />
    </div>
  );
}
