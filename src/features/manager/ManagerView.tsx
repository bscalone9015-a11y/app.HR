import { useMemo, useState } from 'react';
import { AbsenteeismMeter } from '../../components/AbsenteeismMeter';
import { Card, cx, inputCls, StatTile } from '../../components/ui/primitives';
import { departmentAbsenteeism, detectOvertime } from '../../domain/rules';
import { DEPARTMENT_IDS, type DepartmentId } from '../../domain/types';
import { useApp } from '../../store/appStore';
import { todayISO } from '../../lib/dates';
import { AnalyticsPanel } from './AnalyticsPanel';
import { ApprovalsPanel } from './ApprovalsPanel';
import { DoubleCheckPanel } from './DoubleCheckPanel';
import { HrPayrollPanel } from './HrPayrollPanel';
import { OvertimePanel } from './OvertimePanel';
import { RosterPanel } from './RosterPanel';
import { ShiftPlanner } from './ShiftPlanner';

const TABS = [
  { id: 'approvals', label: 'Permessi & Giustificative' },
  { id: 'roster', label: 'Listone Reparto' },
  { id: 'overtime', label: 'Straordinari' },
  { id: 'checks', label: 'Doppio Check' },
  { id: 'shifts', label: 'Turni' },
  { id: 'hr', label: 'HR & Paghe' },
  { id: 'analytics', label: 'Analytics' },
] as const;
type TabId = (typeof TABS)[number]['id'];

export function ManagerView() {
  const [deptId, setDeptId] = useState<DepartmentId>(DEPARTMENT_IDS[0]);
  const [tab, setTab] = useState<TabId>('approvals');
  const departments = useApp((s) => s.departments);
  const employees = useApp((s) => s.employees);
  const requests = useApp((s) => s.requests);
  const justifications = useApp((s) => s.justifications);
  const attendance = useApp((s) => s.attendance);
  const shifts = useApp((s) => s.shifts);
  const decisions = useApp((s) => s.overtimeDecisions);

  const department = departments.find((d) => d.id === deptId);
  const snap = useMemo(() => (department ? departmentAbsenteeism(department, employees, requests, todayISO()) : null), [department, employees, requests]);
  const counters = useMemo(() => {
    const pendingReq = requests.filter((r) => r.department === deptId && r.status === 'In attesa').length;
    const pendingJust = justifications.filter((j) => j.department === deptId && j.status === 'In attesa').length;
    const pendingOt = detectOvertime(employees, attendance, shifts, decisions).filter((o) => o.department === deptId && o.status === 'In attesa').length;
    const autoRejected = requests.filter((r) => r.department === deptId && r.status === 'Rifiutato (Auto 10%)').length;
    return { approvals: pendingReq + pendingJust, overtime: pendingOt, pendingReq, pendingJust, autoRejected };
  }, [requests, justifications, employees, attendance, shifts, decisions, deptId]);

  if (!department || !snap) return null;
  const roster = employees.filter((e) => e.department === deptId).length;

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <Card className="lg:col-span-1">
          <label htmlFor="dept-select" className="mb-1 block text-xs font-medium uppercase tracking-wide text-slate-500">Reparto</label>
          <select id="dept-select" data-testid="dept-select" className={inputCls} value={deptId} onChange={(e) => setDeptId(e.target.value as DepartmentId)}>
            {DEPARTMENT_IDS.map((d) => <option key={d}>{d}</option>)}
          </select>
          <p className="mt-3 text-sm text-slate-600 dark:text-slate-400">Caporeparto: <strong className="text-slate-900 dark:text-slate-100">{department.lead}</strong></p>
          <p className="text-sm text-slate-600 dark:text-slate-400">Postazioni: <span className="font-mono text-xs">{department.stations.join(', ')}</span></p>
          <div className="mt-4"><AbsenteeismMeter snap={snap} compact /></div>
          <p className="mt-1 text-xs text-slate-500">{snap.absent}/{snap.total} assenti</p>
        </Card>
        <div className="grid grid-cols-2 gap-3 lg:col-span-2">
          <StatTile label="Forza lavoro" value={department.totalEmployees} hint={`${roster} censiti nel listone`} />
          <StatTile label="Richieste in attesa" value={counters.pendingReq} hint={`${counters.pendingJust} giustificative da verificare`} tone={counters.pendingReq ? 'warning' : undefined} />
          <StatTile label="Straordinari da approvare" value={counters.overtime} />
          <StatTile label="Rifiuti automatici 10%" value={counters.autoRejected} tone={counters.autoRejected ? 'critical' : undefined} hint="Richieste bloccate dalla soglia" />
        </div>
      </div>

      <nav className="-mx-4 overflow-x-auto px-4 sm:mx-0 sm:px-0" aria-label="Sezioni manager">
        <div className="flex min-w-max gap-1 rounded-xl bg-slate-200/60 p-1 dark:bg-slate-800">
          {TABS.map((t) => {
            const badge = t.id === 'approvals' ? counters.approvals : t.id === 'overtime' ? counters.overtime : 0;
            return (
              <button key={t.id} type="button" onClick={() => setTab(t.id)} aria-current={tab === t.id ? 'page' : undefined} data-testid={`tab-${t.id}`} className={cx('flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm transition', tab === t.id ? 'bg-white font-semibold shadow-sm dark:bg-slate-900' : 'text-slate-600 hover:text-slate-900 dark:text-slate-400')}>
                {t.label}
                {badge > 0 && <span className="rounded-full bg-rose-600 px-1.5 text-[11px] font-semibold text-white">{badge}</span>}
              </button>
            );
          })}
        </div>
      </nav>

      {tab === 'approvals' && <ApprovalsPanel deptId={deptId} />}
      {tab === 'roster' && <RosterPanel department={department} />}
      {tab === 'overtime' && <OvertimePanel deptId={deptId} />}
      {tab === 'checks' && <DoubleCheckPanel deptId={deptId} />}
      {tab === 'shifts' && <ShiftPlanner deptId={deptId} />}
      {tab === 'hr' && <HrPayrollPanel deptId={deptId} />}
      {tab === 'analytics' && <AnalyticsPanel deptId={deptId} />}
    </div>
  );
}
