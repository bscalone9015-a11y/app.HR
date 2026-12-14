import { useEffect, useMemo, useState } from 'react';
import { AbsenteeismMeter } from '../../components/AbsenteeismMeter';
import { PageHeader, PageTiles } from '../../components/PageTiles';
import { Card, cx, inputCls, StatTile } from '../../components/ui/primitives';
import { can, isDeptLead, type Capability, type Role, type SessionUser } from '../../domain/permissions';
import { ABSENCE_THRESHOLD, JOB_ROLE_PENDING } from '../../domain/constants';
import { detectOvertime, isAutoRejected } from '../../domain/rules';
import type { DepartmentId } from '../../domain/types';
import { useApp } from '../../store/appStore';
import { toISODate } from '../../lib/dates';
import { useNow } from '../../lib/useNow';
import { AbsenceCalendar } from './AbsenceCalendar';
import { AnalyticsPanel } from './AnalyticsPanel';
import { JustificationQueue, useDayIssues } from './JustificationQueue';
import { MachinesLive } from './MachinesLive';
import { ApprovalsPanel } from './ApprovalsPanel';
import { AssignmentsPanel } from './AssignmentsPanel';
import { DoubleCheckPanel } from './DoubleCheckPanel';
import { HrPayrollPanel } from './HrPayrollPanel';
import { OvertimePanel } from './OvertimePanel';
import { RosterPanel } from './RosterPanel';
import { ScanStationPanel } from './ScanStationPanel';
import { ShiftPlanner } from './ShiftPlanner';
import { TeamPanel } from './TeamPanel';
import { UsersPanel } from './UsersPanel';

/** Sezioni della vista di gestione, ciascuna legata a un permesso */
export const TABS = [
  { id: 'approvals', label: 'Permessi & Giustificative', cap: 'justification.decide', icon: '✓', desc: 'Richieste di ferie, permessi e giustificative da decidere' },
  { id: 'waiting', label: 'Attesa giustificativa', cap: 'justification.decide', icon: '⏳', desc: 'Non timbrato, ritardi e timbrature mancanti, turno per turno' },
  { id: 'calendar', label: 'Calendario assenze', cap: 'absences.view', icon: '📅', desc: 'Chi è assente giorno per giorno, divisi per turno' },
  { id: 'machines', label: 'Macchine', cap: 'attendance.view', icon: '⚙', desc: 'Postazioni del reparto e verifiche live dei lavoratori' },
  { id: 'team', label: 'La mia squadra', cap: 'attendance.view', only: ['CAPOTURNO'], icon: '👥', desc: 'Lavoratori del reparto nel tuo turno' },
  { id: 'roster', label: 'Listone Reparto', cap: 'roster.manage', icon: '👥', desc: 'Lavoratori, mansioni, abilitazioni e stato' },
  { id: 'overtime', label: 'Straordinari', cap: 'overtime.decide', icon: '⏱', desc: 'Ore oltre turno da approvare' },
  { id: 'checks', label: 'Doppio Check', cap: 'attendance.view', icon: '⇄', desc: 'Tornello + totem macchina (capi: solo tornello)' },
  { id: 'shifts', label: 'Turni', cap: 'shifts.manage', icon: '🕒', desc: 'Pianificazione dei turni del reparto' },
  { id: 'scans', label: 'Timbrature QR', cap: 'scans.manage', icon: '▣', desc: 'Postazione di lettura dei badge' },
  { id: 'hr', label: 'HR & Paghe', cap: 'payroll.view', icon: '€', desc: 'Ore, voci paga ed esportazioni' },
  { id: 'analytics', label: 'Analytics', cap: 'analytics.view', icon: '📊', desc: 'Andamento assenze e presenze' },
  { id: 'users', label: 'Utenti & Accessi', cap: 'users.manage', icon: '🔑', desc: 'Crea, modifica ed elimina gli account' },
  { id: 'assignments', label: 'Mansioni & Ruoli', cap: 'assignments.manage', icon: '🦺', desc: 'Affida mansioni e ruoli (antincendio, primo soccorso, carrellista…)' },
] as const satisfies readonly { id: string; label: string; cap: Capability; icon: string; desc: string; only?: readonly Role[] }[];
type TabId = (typeof TABS)[number]['id'];
/** Sezione "Gestione reparto": riepilogo e pulsanti delle funzioni del capo */
export const DEPT_PAGE = 'reparto';
export const isManagerPage = (id: string | null): id is TabId => TABS.some((t) => t.id === id);

export function ManagerView({ user, page = null, onOpen, title, dockPages = [] }: {
  user: SessionUser;
  page?: string | null;
  onOpen: (id: string | null) => void;
  title?: string;
  /** Pagine aperte dalla barra in basso: senza tasto Indietro */
  dockPages?: (string | null)[];
}) {
  const departments = useApp((s) => s.departments);
  const employees = useApp((s) => s.employees);
  const requests = useApp((s) => s.requests);
  const justifications = useApp((s) => s.justifications);
  const attendance = useApp((s) => s.attendance);
  const shifts = useApp((s) => s.shifts);
  const decisions = useApp((s) => s.overtimeDecisions);
  const absenteeism = useApp((s) => s.stats.absenteeism);

  const allDepartments = can(user, 'departments.all');
  const tabs = TABS.filter((t) => can(user, t.cap) && (!('only' in t) || (t.only as readonly Role[]).includes(user.role)));
  const [deptId, setDeptId] = useState<DepartmentId | undefined>(user.department ?? departments[0]?.id);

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
    const unassigned = employees.filter((e) => e.department === deptId && e.role === JOB_ROLE_PENDING).length;
    return { unassigned, approvals: (can(user, 'leave.decide') ? pendingReq : 0) + pendingJust, overtime: pendingOt, pendingReq, pendingJust, autoRejected };
  }, [requests, justifications, employees, attendance, shifts, decisions, deptId, user]);

  // pulsante Attesa giustificativa: anomalie di oggi ancora da giustificare (si aggiorna da solo)
  const now = useNow();
  const waiting = useDayIssues(deptId, toISODate(now), now).filter((i) => i.status === 'Da giustificare').length;

  if (!department || !deptId || !snap) return null;
  // operatori produttivi: capireparto e capiturno (indiretti) non contano sulla soglia
  const roster = employees.filter((e) => e.department === deptId && !e.indirect).length;
  const active = tabs.find((t) => t.id === page)?.id;
  const deptPicker = allDepartments ? (
    <select id="dept-select" aria-label="Reparto" data-testid="dept-select" className={cx(inputCls, active && 'w-auto')} value={deptId} onChange={(e) => setDeptId(e.target.value as DepartmentId)}>
      {departments.map((d) => <option key={d.id}>{d.id}</option>)}
    </select>
  ) : null;

  if (!active)
    return (
    <div className="space-y-4" data-testid="manager-home">
      <PageHeader title={title ?? 'Gestione reparto'} subtitle={allDepartments ? 'Tutti i reparti' : deptId} />
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        {isDeptLead(user.role) ? (
          // caporeparto e capoturno: solo la soglia massima di assenti con la barra
          <Card className="lg:col-span-1" title="Assenti oggi" subtitle={`Massimo ${snap.max} assenti al giorno (soglia ${ABSENCE_THRESHOLD}%)`}>
            <div data-testid="lead-threshold"><AbsenteeismMeter snap={snap} compact /></div>
            <p className="mt-1 text-xs text-slate-500">{snap.absent}/{snap.total} assenti</p>
          </Card>
        ) : (
          <Card className="lg:col-span-1">
            <label htmlFor="dept-select" className="mb-1 block text-xs font-medium uppercase tracking-wide text-slate-500">Reparto</label>
            {deptPicker ?? (
              <p id="dept-select" data-testid="dept-locked" className="rounded-lg bg-slate-100 px-3 py-2 text-sm font-semibold dark:bg-slate-800">{deptId}</p>
            )}
            <p className="mt-3 text-sm text-slate-600 dark:text-slate-400">Caporeparto: <strong className="text-slate-900 dark:text-slate-100">{department.lead}</strong></p>
            {user.role === 'CAPOTURNO' && <p className="text-sm text-slate-600 dark:text-slate-400" data-testid="shift-lead">Capoturno: <strong className="text-slate-900 dark:text-slate-100">{user.displayName}</strong></p>}
            <p className="text-sm text-slate-600 dark:text-slate-400">Postazioni: <span className="font-mono text-xs">{department.stations.join(', ')}</span></p>
            <div className="mt-4"><AbsenteeismMeter snap={snap} compact /></div>
            <p className="mt-1 text-xs text-slate-500">{snap.absent}/{snap.total} assenti</p>
          </Card>
        )}
        <div className="grid grid-cols-2 gap-3 lg:col-span-2">
          <StatTile label="Operatori" value={roster} hint={`Max ${snap.max} assenti al giorno (soglia ${ABSENCE_THRESHOLD}%)`} />
          <StatTile label="Richieste in attesa" value={counters.pendingReq} hint={`${counters.pendingJust} giustificative da verificare`} tone={counters.pendingReq ? 'warning' : undefined} />
          {can(user, 'overtime.decide') && <StatTile label="Straordinari da approvare" value={counters.overtime} />}
          <StatTile label="Rifiuti automatici" value={counters.autoRejected} tone={counters.autoRejected ? 'critical' : undefined} hint="Soglia 10% o preavviso insufficiente" />
        </div>
      </div>

      <PageTiles
        onOpen={onOpen}
        tiles={tabs.map((t) => ({ id: t.id, label: t.label, icon: t.icon, desc: t.desc, testId: `tab-${t.id}`, badge: t.id === 'approvals' ? counters.approvals : t.id === 'overtime' ? counters.overtime : t.id === 'waiting' ? waiting : t.id === 'assignments' ? counters.unassigned : 0 }))}
      />
    </div>
  );

  const current = tabs.find((t) => t.id === active)!;
  return (
    <div data-testid={`page-${active}`}>
      <PageHeader title={current.label} onBack={dockPages.includes(active) ? undefined : () => onOpen(DEPT_PAGE)} backLabel="Gestione reparto">
        {deptPicker ?? <span data-testid="dept-locked" className="rounded-lg bg-slate-100 px-3 py-1.5 text-sm font-semibold dark:bg-slate-800">{deptId}</span>}
      </PageHeader>
      <div className="space-y-4">
      {active === 'approvals' && <ApprovalsPanel deptId={deptId} canDecideLeave={can(user, 'leave.decide')} />}
      {active === 'calendar' && <AbsenceCalendar deptId={deptId} />}
      {active === 'machines' && <MachinesLive department={department} onOpenQueue={() => onOpen('waiting')} />}
      {active === 'waiting' && <JustificationQueue deptId={deptId} />}
      {active === 'roster' && <RosterPanel department={department} user={user} />}
      {active === 'overtime' && <OvertimePanel deptId={deptId} />}
      {active === 'checks' && <DoubleCheckPanel deptId={deptId} />}
      {active === 'shifts' && <ShiftPlanner deptId={deptId} />}
      {active === 'scans' && <ScanStationPanel department={department} />}
      {active === 'hr' && <HrPayrollPanel deptId={deptId} />}
      {active === 'analytics' && <AnalyticsPanel deptId={deptId} companyWide={allDepartments} />}
      {active === 'users' && <UsersPanel />}
      {active === 'assignments' && <AssignmentsPanel department={department} user={user} />}
      {active === 'team' && <TeamPanel deptId={deptId} leadEmployeeId={user.employeeId} />}
      </div>
    </div>
  );
}
