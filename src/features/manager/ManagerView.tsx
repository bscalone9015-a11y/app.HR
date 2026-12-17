import { useEffect, useMemo, useState } from 'react';
import { AbsenteeismMeter } from '../../components/AbsenteeismMeter';
import { PageHeader, PageTiles } from '../../components/PageTiles';
import { Badge, Card, cx, inputCls, StatTile } from '../../components/ui/primitives';
import { can, isDeptLead, isViewer, OFFICE_DEPARTMENT, type Capability, type Role, type SessionUser } from '../../domain/permissions';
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

/** Funzioni aziendali (non di un reparto): si aprono dall'elenco dei reparti */
const COMPANY_TABS: readonly string[] = ['users', 'assignments'];
/** Funzioni che i manager (sola lettura) possono vedere */
const VIEWER_TABS: readonly string[] = ['approvals', 'waiting', 'calendar', 'machines', 'roster', 'overtime', 'checks', 'shifts', 'hr', 'analytics'];

/** Pagina di un reparto (HR e manager): "reparto-" seguito da un nome semplice del reparto */
export const deptSlug = (id: string) => id.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
export const deptPage = (id: string) => `${DEPT_PAGE}-${deptSlug(id)}`;
export const isDeptPage = (page: string | null) => !!page && page.startsWith(`${DEPT_PAGE}-`);
const STORED_DEPT = 'wsp.reparto';

/** Le sezioni di gestione che l'utente può aprire */
export const managerTabs = (user: SessionUser) =>
  TABS.filter((t) => (can(user, t.cap) || (isViewer(user.role) && VIEWER_TABS.includes(t.id))) && (!('only' in t) || (t.only as readonly Role[]).includes(user.role)));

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
  const registrations = useApp((s) => s.registrationRequests?.length ?? 0);
  const requests = useApp((s) => s.requests);
  const justifications = useApp((s) => s.justifications);
  const attendance = useApp((s) => s.attendance);
  const shifts = useApp((s) => s.shifts);
  const decisions = useApp((s) => s.overtimeDecisions);
  const absenteeism = useApp((s) => s.stats.absenteeism);

  const allDepartments = can(user, 'departments.all');
  const readOnly = isViewer(user.role);
  const tabs = managerTabs(user);

  // HR e manager: il reparto si sceglie dall'elenco (pagina "reparto-…") e resta per le sue sezioni
  const fromPage = isDeptPage(page) ? departments.find((d) => deptPage(d.id) === page)?.id : undefined;
  const [stored, setStored] = useState<string | null>(() => sessionStorage.getItem(STORED_DEPT));
  useEffect(() => {
    if (!fromPage) return;
    sessionStorage.setItem(STORED_DEPT, fromPage);
    setStored(fromPage);
  }, [fromPage]);
  const storedDept = departments.find((d) => d.id === stored)?.id;
  // i manager decidono solo per l'ufficio: senza una scelta si parte da lì
  const fallback = (readOnly ? departments.find((d) => d.id === OFFICE_DEPARTMENT)?.id : undefined) ?? departments[0]?.id;
  const deptId: DepartmentId | undefined = allDepartments ? (fromPage ?? storedDept ?? fallback) : (user.department ?? departments[0]?.id);

  const department = departments.find((d) => d.id === deptId);
  const snap = deptId ? absenteeism[deptId] : undefined;
  const overtime = useMemo(() => detectOvertime(employees, attendance, shifts, decisions), [employees, attendance, shifts, decisions]);
  const countersOf = (id: DepartmentId | undefined) => {
    const pendingReq = requests.filter((r) => r.department === id && r.status === 'In attesa').length;
    const pendingJust = justifications.filter((j) => j.department === id && j.status === 'In attesa').length;
    const pendingOt = overtime.filter((o) => o.department === id && o.status === 'In attesa').length;
    const autoRejected = requests.filter((r) => r.department === id && isAutoRejected(r.status)).length;
    const unassigned = employees.filter((e) => e.department === id && e.role === JOB_ROLE_PENDING).length;
    return { unassigned, approvals: (can(user, 'leave.decide') || readOnly ? pendingReq : 0) + pendingJust, overtime: pendingOt, pendingReq, pendingJust, autoRejected };
  };
  const counters = countersOf(deptId);

  // pulsante Attesa giustificativa: anomalie di oggi ancora da giustificare (si aggiorna da solo)
  const now = useNow();
  const waiting = useDayIssues(deptId, toISODate(now), now).filter((i) => i.status === 'Da giustificare').length;

  if (!department || !deptId || !snap) return null;
  // operatori produttivi: capireparto e capiturno (indiretti) non contano sulla soglia
  const roster = employees.filter((e) => e.department === deptId && !e.indirect).length;
  const active = tabs.find((t) => t.id === page)?.id;
  const companyTabs = tabs.filter((t) => COMPANY_TABS.includes(t.id));
  const deptTabs = allDepartments ? tabs.filter((t) => !COMPANY_TABS.includes(t.id)) : tabs;

  // HR e manager: Gestione reparto = elenco dei reparti; si entra in un reparto toccandolo
  if (!active && allDepartments && !fromPage)
    return (
      <div className="space-y-4" data-testid="departments-home">
        <PageHeader title={title ?? 'Gestione reparto'} subtitle={readOnly ? 'Tutti i reparti · sola visione' : 'Tutti i reparti'} />
        <section aria-label="Reparti" className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {departments.map((d) => {
            const c = countersOf(d.id);
            const a = absenteeism[d.id];
            const ops = employees.filter((e) => e.department === d.id && !e.indirect).length;
            return (
              <button
                key={d.id}
                type="button"
                onClick={() => onOpen(deptPage(d.id))}
                data-testid={`dept-card-${deptSlug(d.id)}`}
                className="flex flex-col gap-2 rounded-2xl border border-slate-200 bg-white p-4 text-left shadow-sm transition hover:border-blue-400 hover:shadow-md focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 active:scale-[0.98] dark:border-slate-800 dark:bg-slate-900"
              >
                <span className="flex items-start justify-between gap-2">
                  <span className="min-w-0">
                    <span className="block font-semibold leading-snug">{d.id}</span>
                    <span className="block text-xs text-slate-500">Caporeparto {d.lead} · {ops} operatori</span>
                  </span>
                  <span aria-hidden className="text-2xl leading-none text-blue-600">›</span>
                </span>
                {a && <AbsenteeismMeter snap={a} compact />}
                <span className="flex flex-wrap gap-1.5 text-xs">
                  <Badge tone={c.pendingReq ? 'amber' : 'slate'}>{c.pendingReq} richieste</Badge>
                  <Badge tone={c.pendingJust ? 'amber' : 'slate'}>{c.pendingJust} giustificative</Badge>
                  <Badge tone={c.overtime ? 'amber' : 'slate'}>{c.overtime} straordinari</Badge>
                  {d.id === OFFICE_DEPARTMENT && readOnly && <Badge tone="green">Puoi decidere</Badge>}
                </span>
              </button>
            );
          })}
        </section>
        {companyTabs.length > 0 && (
          <PageTiles
            title="Funzioni aziendali"
            onOpen={onOpen}
            tiles={companyTabs.map((t) => ({ id: t.id, label: t.label, icon: t.icon, desc: t.desc, testId: `tab-${t.id}`, badge: t.id === 'assignments' ? employees.filter((e) => e.role === JOB_ROLE_PENDING).length : t.id === 'users' ? registrations : 0 }))}
          />
        )}
      </div>
    );

  if (!active)
    return (
    <div className="space-y-4" data-testid="manager-home">
      <PageHeader
        title={allDepartments ? deptId : (title ?? 'Gestione reparto')}
        subtitle={allDepartments ? (readOnly ? 'Sola visione' : 'Gestione reparto') : deptId}
        onBack={allDepartments ? () => onOpen(DEPT_PAGE) : undefined}
        backLabel="l'elenco dei reparti"
      />
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        {isDeptLead(user.role) ? (
          // caporeparto e capoturno: solo la soglia massima di assenti con la barra
          <Card className="lg:col-span-1" title="Assenti oggi" subtitle={`Massimo ${snap.max} assenti al giorno (soglia ${ABSENCE_THRESHOLD}%)`}>
            <div data-testid="lead-threshold"><AbsenteeismMeter snap={snap} compact /></div>
            <p className="mt-1 text-xs text-slate-500">{snap.absent}/{snap.total} assenti</p>
          </Card>
        ) : (
          <Card className="lg:col-span-1">
            <p className="text-sm text-slate-600 dark:text-slate-400">Caporeparto: <strong className="text-slate-900 dark:text-slate-100">{department.lead}</strong></p>
            <p className="text-sm text-slate-600 dark:text-slate-400">Postazioni: <span className="font-mono text-xs">{department.stations.join(', ')}</span></p>
            <div className="mt-4"><AbsenteeismMeter snap={snap} compact /></div>
            <p className="mt-1 text-xs text-slate-500">{snap.absent}/{snap.total} assenti</p>
          </Card>
        )}
        <div className="grid grid-cols-2 gap-3 lg:col-span-2">
          <StatTile label="Operatori" value={roster} hint={`Max ${snap.max} assenti al giorno (soglia ${ABSENCE_THRESHOLD}%)`} />
          <StatTile label="Richieste in attesa" value={counters.pendingReq} hint={`${counters.pendingJust} giustificative da verificare`} tone={counters.pendingReq ? 'warning' : undefined} />
          {(can(user, 'overtime.decide') || readOnly) && <StatTile label="Straordinari da approvare" value={counters.overtime} />}
          <StatTile label="Rifiuti automatici" value={counters.autoRejected} tone={counters.autoRejected ? 'critical' : undefined} hint="Soglia 10% o preavviso insufficiente" />
        </div>
      </div>

      <PageTiles
        onOpen={onOpen}
        tiles={deptTabs.map((t) => ({ id: t.id, label: t.label, icon: t.icon, desc: t.desc, testId: `tab-${t.id}`, badge: t.id === 'approvals' ? counters.approvals : t.id === 'overtime' ? counters.overtime : t.id === 'waiting' ? waiting : t.id === 'assignments' ? counters.unassigned : 0 }))}
      />
    </div>
  );

  const current = tabs.find((t) => t.id === active)!;
  const company = allDepartments && COMPANY_TABS.includes(active);
  // Indietro: alle funzioni del reparto (o all'elenco dei reparti per quelle aziendali)
  const back = company || !allDepartments ? DEPT_PAGE : deptPage(deptId);
  return (
    <div data-testid={`page-${active}`}>
      <PageHeader
        title={current.label}
        subtitle={company ? 'Tutti i reparti' : deptId}
        onBack={dockPages.includes(active) ? undefined : () => onOpen(back)}
        backLabel={company || !allDepartments ? 'Gestione reparto' : deptId}
      >
        {/* dalla barra in basso si arriva senza aver scelto: il reparto si cambia da qui */}
        {allDepartments && !company && dockPages.includes(active) && (
          <select aria-label="Reparto" data-testid="dept-select" className={cx(inputCls, 'w-auto')} value={deptId} onChange={(e) => { sessionStorage.setItem(STORED_DEPT, e.target.value); setStored(e.target.value); }}>
            {departments.map((d) => <option key={d.id}>{d.id}</option>)}
          </select>
        )}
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
