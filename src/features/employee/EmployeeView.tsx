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

/** Pagine dell'area personale, aperte dai pulsanti della home */
export const PERSONAL_PAGES = [
  { id: 'me-badge', label: 'Il mio badge QR', icon: '▣', desc: 'Codice per il tornello e timbrature di oggi' },
  { id: 'me-ferie', label: 'Richiesta ferie/permessi', icon: '📅', desc: 'Calendario, modalità di richiesta e stato' },
  { id: 'me-turni', label: 'Turni e storico', icon: '🕒', desc: 'I tuoi turni e lo storico presenze' },
  { id: 'me-timbrature', label: 'Timbrature e giustificative', icon: '✎', desc: 'Mancate timbrature e ritardi da giustificare' },
  { id: 'me-profilo', label: 'Profilo', icon: '👤', desc: 'Dati personali, contatti e abilitazioni' },
  { id: 'me-assenteismo', label: 'Assenteismo reparto', icon: '📊', desc: 'Livello live delle assenze del reparto' },
  { id: 'me-squadra', label: 'La mia squadra', icon: '👥', desc: 'Permessi e giustificative di chi gestisci' },
] as const;
export type PersonalPage = (typeof PERSONAL_PAGES)[number]['id'];
export const isPersonalPage = (id: string | null): id is PersonalPage => PERSONAL_PAGES.some((p) => p.id === id);

/**
 * Area personale del lavoratore (dipendenti e anche capi, che timbrano al tornello).
 * Home: subito il badge QR (si rinnova ogni 30 s) e il codice dipendente, poi i pulsanti
 * che aprono una pagina per ogni funzione. canSimulateScans abilita la simulazione (HR).
 */
export function EmployeeView({ employeeId, canSimulateScans = false, page = null, onOpen, title }: {
  employeeId: string;
  canSimulateScans?: boolean;
  page?: string | null;
  onOpen: (id: string | null) => void;
  /** Titolo della sezione pulsanti (es. "La mia area" per i capi) */
  title?: string;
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

  const qr = <QrBadge employee={employee} department={department} canSimulate={canSimulateScans} />;
  const current = isPersonalPage(page) ? PERSONAL_PAGES.find((p) => p.id === page) : undefined;

  if (current)
    return (
      <div data-testid={`page-${current.id}`}>
        <PageHeader title={current.label} onBack={() => onOpen(null)} />
        <div className="mx-auto max-w-3xl space-y-4">
          {current.id === 'me-badge' && qr}
          {current.id === 'me-ferie' && <LeaveCalendar employee={employee} />}
          {current.id === 'me-turni' && <ShiftsAndHistory employee={employee} />}
          {current.id === 'me-timbrature' && <MissedPunchCard employee={employee} />}
          {current.id === 'me-profilo' && <ProfileCard employee={employee} department={department} />}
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

  const pending = justifications.filter((j) => j.employeeId === employee.id && j.status === 'In attesa').length;
  const ids = new Set(team.map((e) => e.id));
  const teamPending = requests.filter((r) => ids.has(r.employeeId) && r.status === 'In attesa').length + justifications.filter((j) => ids.has(j.employeeId) && j.status === 'In attesa').length;
  const tiles: Tile[] = PERSONAL_PAGES.filter((p) => p.id !== 'me-badge' && (p.id !== 'me-squadra' || team.length > 0)).map((p) => ({
    ...p,
    badge: p.id === 'me-timbrature' ? pending : p.id === 'me-squadra' ? teamPending : 0,
  }));

  // Appena entrato il lavoratore vede subito il badge QR e il suo codice dipendente
  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,26rem)_1fr] lg:items-start" data-testid="personal-home">
      <div>{qr}</div>
      <PageTiles title={title ?? 'La mia area'} tiles={tiles} onOpen={onOpen} />
    </div>
  );
}
