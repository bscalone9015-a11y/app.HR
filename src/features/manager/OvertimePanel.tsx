import { useMemo } from 'react';
import type { DepartmentId } from '../../domain/types';
import { detectOvertime } from '../../domain/rules';
import { useApp } from '../../store/appStore';
import { Button, Card, EmptyState, StatusBadge, TableWrap, td, th } from '../../components/ui/primitives';
import { formatDate } from '../../lib/dates';
import { OVERTIME_TOLERANCE_MIN } from '../../domain/constants';

export function OvertimePanel({ deptId }: { deptId: DepartmentId }) {
  const employees = useApp((s) => s.employees);
  const attendance = useApp((s) => s.attendance);
  const shifts = useApp((s) => s.shifts);
  const decisions = useApp((s) => s.overtimeDecisions);
  const decide = useApp((s) => s.decideOvertime);
  const entries = useMemo(
    () => detectOvertime(employees, attendance, shifts, decisions).filter((o) => o.department === deptId),
    [employees, attendance, shifts, decisions, deptId],
  );
  const nameOf = (id: string) => employees.find((e) => e.id === id)?.name ?? id;

  return (
    <Card title="Straordinari extra-orario" subtitle={`Uscite al tornello oltre ${OVERTIME_TOLERANCE_MIN} minuti dalla fine del turno pianificato`}>
      {entries.length === 0 ? (
        <EmptyState>Nessuna timbratura fuori fascia rilevata.</EmptyState>
      ) : (
        <TableWrap>
          <thead><tr><th className={th}>Lavoratore</th><th className={th}>Data</th><th className={th}>Turno Pianificato</th><th className={th}>Timbratura Effettiva</th><th className={th}>Ore Extra Rilevate</th><th className={th}>Stato</th><th className={th} /></tr></thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800" data-testid="overtime">
            {entries.map((o) => (
              <tr key={o.key}>
                <td className={td}>{nameOf(o.employeeId)}</td>
                <td className={td}>{formatDate(o.date)}</td>
                <td className={td}>{o.plannedShift}</td>
                <td className={`${td} font-mono`}>{o.actualPunch}</td>
                <td className={`${td} font-semibold tabular-nums`}>+{o.extraHours.toLocaleString('it-IT')} h</td>
                <td className={td}><StatusBadge status={o.status} /></td>
                <td className={`${td} text-right`}>
                  <div className="flex justify-end gap-1.5">
                    <Button size="sm" variant="success" disabled={o.status === 'Approvato'} onClick={() => decide(o.key, 'Approvato')} data-testid="approve-overtime">Approva</Button>
                    <Button size="sm" variant="danger" disabled={o.status === 'Rifiutato'} onClick={() => decide(o.key, 'Rifiutato')}>Rifiuta</Button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </TableWrap>
      )}
    </Card>
  );
}
