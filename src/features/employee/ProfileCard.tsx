import type { Department, Employee } from '../../domain/types';
import { Badge, Card, StatusBadge } from '../../components/ui/primitives';
import { liveStationOf } from '../../domain/rules';
import { todayISO } from '../../lib/dates';
import { useApp } from '../../store/appStore';

export function ProfileCard({ employee, department }: { employee: Employee; department: Department }) {
  const live = useApp((s) => liveStationOf(employee.id, s.attendance, todayISO()));
  const initials = employee.name
    .split(' ')
    .map((p) => p[0])
    .join('')
    .slice(0, 2);
  const balances = [
    { label: 'Ferie residue', value: employee.balances.vacationHours },
    { label: 'ROL', value: employee.balances.rolHours },
    { label: 'Legge 104/92', value: employee.balances.law104Hours },
    { label: 'Straordinari appr.', value: employee.overtimeHours },
  ];
  return (
    <Card>
      <div className="flex items-start gap-4">
        <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl bg-brand-600 text-lg font-bold text-white">{initials}</div>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-lg font-semibold" data-testid="profile-name">{employee.name}</h2>
            <StatusBadge status={employee.status} />
          </div>
          <p className="font-mono text-xs text-slate-500">{employee.code}</p>
          <dl className="mt-3 grid grid-cols-1 gap-x-4 gap-y-1.5 text-sm sm:grid-cols-2">
            <div><dt className="inline text-slate-500">Reparto: </dt><dd className="inline font-medium">{department.id}</dd></div>
            <div><dt className="inline text-slate-500">Mansione: </dt><dd className="inline font-medium">{employee.role}</dd></div>
            <div>
              <dt className="inline text-slate-500">Macchina: </dt>
              <dd className="inline font-medium" data-testid="profile-machine">
                {live ? <span className="text-emerald-700 dark:text-emerald-400">● <span className="font-mono">{live.station}</span> dalle {live.since}</span> : employee.station ? <span className="font-mono">{employee.station}</span> : <span className="text-slate-500">scansiona il QR al totem</span>}
              </dd>
            </div>
            <div><dt className="inline text-slate-500">Caporeparto: </dt><dd className="inline font-medium">{department.lead}</dd></div>
            {employee.phone && <div><dt className="inline text-slate-500">Telefono: </dt><dd className="inline font-medium">{employee.phone}</dd></div>}
            {employee.email && <div className="min-w-0 break-all"><dt className="inline text-slate-500">E-mail: </dt><dd className="inline font-medium">{employee.email}</dd></div>}
          </dl>
        </div>
      </div>
      <div className="mt-4">
        <p className="mb-1.5 text-xs font-medium uppercase tracking-wide text-slate-500">Abilitazioni attive</p>
        <div className="flex flex-wrap gap-1.5">
          {employee.certs.length ? employee.certs.map((c) => <Badge key={c} tone="blue">🛡 {c}</Badge>) : <span className="text-sm text-slate-500">Nessuna abilitazione registrata</span>}
        </div>
      </div>
      <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
        {balances.map((b) => (
          <div key={b.label} className="rounded-xl bg-slate-50 p-3 dark:bg-slate-800/60">
            <p className="text-[11px] font-medium uppercase tracking-wide text-slate-500">{b.label}</p>
            <p className="text-xl font-semibold tabular-nums" data-testid={`balance-${b.label}`}>{b.value}<span className="ml-0.5 text-sm font-normal text-slate-500">h</span></p>
          </div>
        ))}
      </div>
    </Card>
  );
}
