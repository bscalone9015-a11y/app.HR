import { AbsenteeismMeter } from '../../components/AbsenteeismMeter';
import { Card, EmptyState } from '../../components/ui/primitives';
import { useApp } from '../../store/appStore';
import { useMediaQuery } from '../../lib/useMediaQuery';
import { LeaveCalendar } from './LeaveCalendar';
import { MissedPunchCard } from './MissedPunchCard';
import { ProfileCard } from './ProfileCard';
import { QrBadge } from './QrBadge';
import { ShiftsAndHistory } from './ShiftsAndHistory';

/**
 * Area personale del lavoratore. canSimulateScans abilita la registrazione delle
 * timbrature QR (riservata a HR); il dipendente vede il proprio badge e il log.
 */
export function EmployeeView({ employeeId, canSimulateScans = false }: { employeeId: string; canSimulateScans?: boolean }) {
  const employees = useApp((s) => s.employees);
  const departments = useApp((s) => s.departments);
  const absenteeism = useApp((s) => s.stats.absenteeism);
  const isDesktop = useMediaQuery('(min-width: 1024px)');
  const employee = employees.find((e) => e.id === employeeId);
  const department = employee && departments.find((d) => d.id === employee.department);
  // statistica calcolata dal server sull'intero reparto (il dipendente non vede i colleghi)
  const snap = department ? absenteeism[department.id] : undefined;

  if (!employee || !department || !snap) return <EmptyState>Seleziona un lavoratore per accedere alla vista dipendente.</EmptyState>;

  const profile = <ProfileCard employee={employee} department={department} />;
  const qr = <QrBadge employee={employee} department={department} canSimulate={canSimulateScans} />;
  const meter = (
    <Card title="Assenteismo live reparto" subtitle={department.id}>
      <AbsenteeismMeter snap={snap} />
    </Card>
  );
  const punches = <MissedPunchCard employee={employee} />;
  const calendar = <LeaveCalendar employee={employee} />;
  const shifts = <ShiftsAndHistory employee={employee} />;

  // Appena entrato il lavoratore vede subito il badge QR (si rinnova ogni 30 s) e il suo codice dipendente
  if (!isDesktop)
    return (
      <div className="space-y-4">
        {qr}{profile}{calendar}{punches}{meter}{shifts}
      </div>
    );

  return (
    <div className="grid grid-cols-2 gap-4">
      <div className="space-y-4">{qr}{profile}</div>
      <div className="space-y-4">{calendar}{meter}{punches}{shifts}</div>
    </div>
  );
}
