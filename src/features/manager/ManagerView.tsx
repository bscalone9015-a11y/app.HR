import { useEffect, useMemo, useState } from 'react';
import { AbsenteeismMeter } from '../../components/AbsenteeismMeter';
import { Card, cx, inputCls, StatTile } from '../../components/ui/primitives';
import { can, type Capability, type SessionUser } from '../../domain/permissions';
import { ABSENCE_THRESHOLD } from '../../domain/constants';
import { detectOvertime, isAutoRejected } from '../../domain/rules';
import type { DepartmentId } from '../../domain/types';
import { useApp } from '../../store/appStore';
import { AbsenceCalendar } from './AbsenceCalendar';
import { AnalyticsPanel } from './AnalyticsPanel';
import { MachinesLive } from './MachinesLive';
import { ApprovalsPanel } from './ApprovalsPanel';
import { DoubleCheckPanel } from './DoubleCheckPanel';
import { HrPayrollPanel } from './HrPayrollPanel';
import { OvertimePanel } from './OvertimePanel';
import { RosterPanel } from './RosterPanel';
import { ScanStationPanel } from './ScanStationPanel';
import { ShiftPlanner } from './ShiftPlanner';
import { UsersPanel } from './UsersPanel';

/** Sezioni della vista di gestione, ciascuna legata a un permesso */
const TABS = [
  { id: 'approvals', label: 'Permessi & Giustificative', cap: 'justification.decide' },
  { id: 'calendar', label: 'Calendario assenze', cap: 'absences.view' },
  { id: 'machines', label: 'Macchine live', cap: 'attendance.view' },
  { id: 'roster', label: 'Listone Reparto', cap: 'roster.manage' },
  { id: 'overtime', label: 'Straordinari', cap: 'overtime.decide' },
  { id: 'checks', label: 'Doppio Check', cap: 'attendance.view' },
  { id: 'shifts', label: 'Turni', cap: 'shifts.manage' },
  { id: 'scans', label: 'Timbrature QR', cap: 'scans.manage' },
  { id: 'hr', label: 'HR & Paghe', cap: 'payroll.view' },
  { id: 'analytics', label: 'Analytics', cap: 'analytics.view' },
  { id: 'users', label: 'Utenti & Accessi', cap: 'users.manage' },
] as const satisfies readonly { id: string; label: string; cap: Capability }[];
type TabId = (typeof TABS)[number]['id'];

export function ManagerView({ user }: { user: SessionUser }) {
  const departments = useApp((s) => s.departments);
  const employees = useApp((s) => s.employees);
  const requests = useApp((s) => s.requests);
  const justifications = useApp((s) => s.justifications);
  const attendance = useApp((s) => s.attendance);
  const shifts = useApp((s) => s.shifts);
  const decisions = useApp((s) => s.overtimeDecisions);
  const absenteeism = useApp((s) => s.stats.absenteeism);

  const allDepartments = can(user, 'departments.all');
  const tabs = TABS.filter((t) => can(user, t.cap));
  const [deptId, setDeptId] = useState<DepartmentId | undefined>(user.department ?? departments[0]?.id);
  const [tab, setTab] = useState<TabId>(tabs[0]?.id ?? 'approvals');

  // il caporeparto resta sempre sul proprio reparto
  useEffect(() => {
    if (!departments.some((d) => d.id === deptId)) setDeptId(user.department ?? departments[0]?.id);
  }, [departments, deptId, user.department]);

  const department = departments.find((d) => d.id === deptId);
  const snap = deptId ? absenteeism[deptId] : undefined;
  const counters = useMemo(() => {
    const pendingReq = requests.filter((r) => r.department === deptId && r.status === 'In attesa').length;
    const pendingJust = justifications.filter((j) => j.department === deptId && j.status === 'In attesa').length;
    const pendingOt = detectOvertime(employees, attendance, shifts, decisions).filter((o) => o.department === deptId && o.status === 'In attesa').length;
    const autoRejected = requests.filter((r) => r.department === deptId && isAutoRejected(r.status)).length;
    return { approvals: (can(user, 'leave.decide') ? pendingReq : 0) + pendingJust, overtime: pendingOt, pendingReq, pendingJust, autoRejected };
  }, [requests, justifications, employees, attendance, shifts, decisions, deptId, user]);

  if (!department || !deptId || !snap) return null;
  const roster = employees.filter((e) => e.department === deptId).length;
  const active = tabs.some((t) => t.id === tab) ? tab : tabs[0]?.id;

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <Card className="lg:col-span-1">
          <label htmlFor="dept-select" className="mb-1 block text-xs font-medium uppercase tracking-wide text-slate-500">Reparto</label>
          {allDepartments ? (
            <select id="dept-select" data-testid="dept-select" className={inputCls} value={deptId} onChange={(e) => setDeptId(e.target.value as DepartmentId)}>
              {departments.map((d) => <option key={d.id}>{d.id}</option>)}
            </select>
          ) : (
            <p id="dept-select" data-testid="dept-locked" className="rounded-lg bg-slate-100 px-3 py-2 text-sm font-semibold dark:bg-slate-800">{deptId}</p>
          )}
          <p className="mt-3 text-sm text-slate-600 dark:text-slate-400">Caporeparto: <strong className="text-slate-900 dark:text-slate-100">{department.lead}</strong></p>
          {user.role === 'CAPOTURNO' && <p className="text-sm text-slate-600 dark:text-slate-400" data-testid="shift-lead">Capoturno: <strong className="text-slate-900 dark:text-slate-100">{user.displayName}</strong></p>}
          <p className="text-sm text-slate-600 dark:text-slate-400">Postazioni: <span className="font-mono text-xs">{department.stations.join(', ')}</span></p>
          <div className="mt-4"><AbsenteeismMeter snap={snap} compact /></div>
          <p className="mt-1 text-xs text-slate-500">{snap.absent}/{snap.total} assenti</p>
        </Card>
        <div className="grid grid-cols-2 gap-3 lg:col-span-2">
          <StatTile label="Operatori" value={roster} hint={`Max ${snap.max} assenti al giorno (soglia ${ABSENCE_THRESHOLD}%)`} />
          <StatTile label="Richieste in attesa" value={counters.pendingReq} hint={`${counters.pendingJust} giustificative da verificare`} tone={counters.pendingReq ? 'warning' : undefined} />
          <StatTile label="Straordinari da approvare" value={counters.overtime} />
          <StatTile label="Rifiuti automatici" value={counters.autoRejected} tone={counters.autoRejected ? 'critical' : undefined} hint="Soglia 10% o preavviso insufficiente" />
        </div>
      </div>

      <nav className="-mx-4 overflow-x-auto px-4 sm:mx-0 sm:px-0" aria-label="Sezioni">
        <div className="flex min-w-max gap-1 rounded-xl bg-slate-200/60 p-1 dark:bg-slate-800">
          {tabs.map((t) => {
            const badge = t.id === 'approvals' ? counters.approvals : t.id === 'overtime' ? counters.overtime : 0;
            return (
              <button key={t.id} type="button" onClick={() => setTab(t.id)} aria-current={active === t.id ? 'page' : undefined} data-testid={`tab-${t.id}`} className={cx('flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm transition', active === t.id ? 'bg-white font-semibold shadow-sm dark:bg-slate-900' : 'text-slate-600 hover:text-slate-900 dark:text-slate-400')}>
                {t.label}
                {badge > 0 && <span className="rounded-full bg-rose-600 px-1.5 text-[11px] font-semibold text-white">{badge}</span>}
              </button>
            );
          })}
        </div>
      </nav>

      {active === 'approvals' && <ApprovalsPanel deptId={deptId} canDecideLeave={can(user, 'leave.decide')} />}
      {active === 'calendar' && <AbsenceCalendar deptId={deptId} />}
      {active === 'machines' && <MachinesLive department={department} />}
      {active === 'roster' && <RosterPanel department={department} user={user} />}
      {active === 'overtime' && <OvertimePanel deptId={deptId} />}
      {active === 'checks' && <DoubleCheckPanel deptId={deptId} />}
      {active === 'shifts' && <ShiftPlanner deptId={deptId} />}
      {active === 'scans' && <ScanStationPanel department={department} />}
      {active === 'hr' && <HrPayrollPanel deptId={deptId} />}
      {active === 'analytics' && <AnalyticsPanel deptId={deptId} companyWide={allDepartments} />}
      {active === 'users' && <UsersPanel />}
    </div>
  );
}
