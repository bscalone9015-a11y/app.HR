import { useMemo } from 'react';
import { AbsenteeismMeter } from '../../components/AbsenteeismMeter';
import { Card, EmptyState } from '../../components/ui/primitives';
import { departmentAbsenteeism } from '../../domain/rules';
import { useApp } from '../../store/appStore';
import { todayISO } from '../../lib/dates';
import { useMediaQuery } from '../../lib/useMediaQuery';
import { LeaveRequestForm } from './LeaveRequestForm';
import { MissedPunchCard } from './MissedPunchCard';
import { ProfileCard } from './ProfileCard';
import { QrBadge } from './QrBadge';
import { ShiftsAndHistory } from './ShiftsAndHistory';

export function EmployeeView({ employeeId }: { employeeId: string }) {
  const employees = useApp((s) => s.employees);
  const departments = useApp((s) => s.departments);
  const requests = useApp((s) => s.requests);
  const isDesktop = useMediaQuery('(min-width: 1024px)');
  const employee = employees.find((e) => e.id === employeeId);
  const department = employee && departments.find((d) => d.id === employee.department);
  const snap = useMemo(
    () => (department ? departmentAbsenteeism(department, employees, requests, todayISO()) : null),
    [department, employees, requests],
  );

  if (!employee || !department || !snap) return <EmptyState>Seleziona un lavoratore per accedere alla vista dipendente.</EmptyState>;

  const profile = <ProfileCard employee={employee} department={department} />;
  const qr = <QrBadge employee={employee} department={department} />;
  const meter = (
    <Card title="Assenteismo live reparto" subtitle={department.id}>
      <AbsenteeismMeter snap={snap} />
    </Card>
  );
  const punches = <MissedPunchCard employee={employee} />;
  const leave = <LeaveRequestForm employee={employee} />;
  const shifts = <ShiftsAndHistory employee={employee} />;

  // Mobile-first: il badge QR (usato al tornello) segue subito il profilo
  if (!isDesktop)
    return (
      <div className="space-y-4">
        {profile}{qr}{punches}{meter}{leave}{shifts}
      </div>
    );

  return (
    <div className="grid grid-cols-2 gap-4">
      <div className="space-y-4">{profile}{meter}{punches}{leave}</div>
      <div className="space-y-4">{qr}{shifts}</div>
    </div>
  );
}
