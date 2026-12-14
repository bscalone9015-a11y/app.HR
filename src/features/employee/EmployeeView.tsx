import { AbsenteeismMeter } from '../../components/AbsenteeismMeter';
import { PageHeader, PageTiles, type Tile } from '../../components/PageTiles';
import { Card, EmptyState } from '../../components/ui/primitives';
import { useApp } from '../../store/appStore';
import { LeaveCalendar } from './LeaveCalendar';
import { MissedPunchCard } from './MissedPunchCard';
import { ProfileCard } from './ProfileCard';
import { QrBadge } from './QrBadge';
import { ShiftsAndHistory } from './ShiftsAndHistory';
import { ApprovalsPanel } from '../manager/ApprovalsPanel';
import { managedEmployees } from '../../domain/hierarchy';

/** Sezione "La mia area": i pulsanti delle funzioni personali */
export const AREA_PAGE = 'area';

/** Pagine dell'area personale. Il badge QR si apre dal pulsante centrale della barra in basso. */
export const PERSONAL_PAGES = [
  { id: 'me-badge', label: 'QR lavoratore', icon: '▣', desc: 'Codice per il tornello e timbrature di oggi' },
  { id: 'me-ferie', label: 'Richiesta ferie/permessi', icon: '📅', desc: 'Calendario, modalità di richiesta e stato' },
  { id: 'me-turni', label: 'Turni e storico', icon: '🕒', desc: 'I tuoi turni e lo storico presenze' },
  { id: 'me-timbrature', label: 'Timbrature e giustificative', icon: '✎', desc: 'Mancate timbrature e ritardi da giustificare' },
  { id: 'me-assenteismo', label: 'Assenteismo reparto', icon: '📊', desc: 'Livello live delle assenze del reparto' },
  { id: 'me-squadra', label: 'La mia squadra', icon: '👥', desc: 'Permessi e giustificative di chi gestisci' },
] as const;
export type PersonalPage = (typeof PERSONAL_PAGES)[number]['id'];
export const isPersonalPage = (id: string | null): id is PersonalPage => PERSONAL_PAGES.some((p) => p.id === id);

/**
 * Area personale del lavoratore (dipendenti e anche capi, che timbrano al tornello).
 * Home: i dettagli del profilo. "La mia area": i pulsanti che aprono una pagina per ogni funzione.
 * canSimulateScans abilita la simulazione delle timbrature (HR).
 */
export function EmployeeView({ employeeId, canSimulateScans = false, page = null, onOpen, dockPages = [] }: {
  employeeId: string;
  canSimulateScans?: boolean;
  page?: string | null;
  onOpen: (id: string | null) => void;
  /** Pagine aperte dalla barra in basso: senza tasto Indietro */
  dockPages?: (string | null)[];
}) {
  const employees = useApp((s) => s.employees);
  const departments = useApp((s) => s.departments);
  const absenteeism = useApp((s) => s.stats.absenteeism);
  const justifications = useApp((s) => s.justifications);
  const requests = useApp((s) => s.requests);
  const jobRoles = useApp((s) => s.jobRoles);
  const employee = employees.find((e) => e.id === employeeId);
  const department = employee && departments.find((d) => d.id === employee.department);
  // statistica calcolata dal server sull'intero reparto (il dipendente non vede i colleghi)
  const snap = department ? absenteeism[department.id] : undefined;

  // lavoratori gestiti secondo la gerarchia delle mansioni (es. Responsabile Manutenzione → manutentori)
  const team = managedEmployees(jobRoles, employees, employeeId);

  if (!employee || !department || !snap) return <EmptyState>Seleziona un lavoratore per accedere alla vista dipendente.</EmptyState>;

  const current = isPersonalPage(page) ? PERSONAL_PAGES.find((p) => p.id === page) : undefined;

  if (current)
    return (
      <div data-testid={`page-${current.id}`}>
        {/* le pagine della barra in basso (QR, Ferie…) non hanno Indietro; le altre tornano a La mia area */}
        <PageHeader
          title={current.label}
          onBack={current.id === 'me-badge' || dockPages.includes(current.id) ? undefined : () => onOpen(AREA_PAGE)}
          backLabel="La mia area"
        />
        <div className="mx-auto max-w-3xl space-y-4">
          {current.id === 'me-badge' && <QrBadge employee={employee} department={department} canSimulate={canSimulateScans} />}
          {current.id === 'me-ferie' && <LeaveCalendar employee={employee} />}
          {current.id === 'me-turni' && <ShiftsAndHistory employee={employee} />}
          {current.id === 'me-timbrature' && <MissedPunchCard employee={employee} />}
          {current.id === 'me-squadra' && (
            team.length ? (
              <>
                <Card title={`La mia squadra (${team.length})`} subtitle={`Gestisci i permessi di: ${[...new Set(team.map((e) => e.role))].join(', ')}`}>
                  <ul className="flex flex-wrap gap-1.5" data-testid="team-members">
                    {team.map((e) => <li key={e.id} className="rounded-full bg-slate-100 px-3 py-1 text-xs dark:bg-slate-800">{e.name} · {e.role}</li>)}
                  </ul>
                </Card>
                <ApprovalsPanel canDecideLeave employeeIds={team.map((e) => e.id)} />
              </>
            ) : (
              <EmptyState>Secondo la gerarchia delle mansioni non gestisci nessun lavoratore.</EmptyState>
            )
          )}
          {current.id === 'me-assenteismo' && (
            <Card title="Assenteismo live reparto" subtitle={department.id}>
              <AbsenteeismMeter snap={snap} />
            </Card>
          )}
        </div>
      </div>
    );

  if (page === AREA_PAGE) {
    const pending = justifications.filter((j) => j.employeeId === employee.id && j.status === 'In attesa').length;
    const ids = new Set(team.map((e) => e.id));
    const teamPending = requests.filter((r) => ids.has(r.employeeId) && r.status === 'In attesa').length + justifications.filter((j) => ids.has(j.employeeId) && j.status === 'In attesa').length;
    const tiles: Tile[] = PERSONAL_PAGES.filter((p) => p.id !== 'me-badge' && (p.id !== 'me-squadra' || team.length > 0)).map((p) => ({
      ...p,
      badge: p.id === 'me-timbrature' ? pending : p.id === 'me-squadra' ? teamPending : 0,
    }));
    return (
      <div data-testid="page-area">
        <PageHeader title="La mia area" subtitle="Permessi, timbrature, turni e altro" />
        <div className="mx-auto max-w-3xl"><PageTiles tiles={tiles} onOpen={onOpen} /></div>
      </div>
    );
  }

  // home: appena entrato il lavoratore vede i dettagli del suo profilo
  return (
    <div data-testid="personal-home">
      <PageHeader title="Il mio profilo" />
      <div className="mx-auto max-w-3xl space-y-4">
        <ProfileCard employee={employee} department={department} />
      </div>
    </div>
  );
}
