import { useState } from 'react';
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
  const [employeeId, setEmployeeId] = useState('emp-89421');
  const current = employees.some((e) => e.id === employeeId) ? employeeId : employees[0]?.id ?? '';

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
            <Button variant="ghost" size="sm" onClick={() => window.confirm('Ripristinare i dati demo? Le modifiche locali andranno perse.') && resetDemo()}>Reset demo</Button>
          </div>
        </div>
      </header>
      <main className="mx-auto max-w-7xl px-4 py-5">{view === 'employee' ? <EmployeeView employeeId={current} /> : <ManagerView />}</main>
      <Toaster />
    </div>
  );
}
