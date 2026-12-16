import { useMemo, useState } from 'react';
import type { DepartmentId } from '../../domain/types';
import { detectOvertime } from '../../domain/rules';
import { useApp } from '../../store/appStore';
import { Badge, Button, EmptyState, StatusBadge } from '../../components/ui/primitives';
import { byWorker, Decision, Detail, SectionTitle, useActorRights, ViewOnly, WorkerBox, WorkerItem } from '../../components/WorkerBox';
import { formatDate } from '../../lib/dates';
import { OVERTIME_TOLERANCE_MIN } from '../../domain/constants';

/**
 * Straordinari extra-orario: un riquadro per ogni lavoratore, con le uscite oltre turno una sotto
 * l'altra e Approva/Rifiuta sotto ciascuna. Una decisione si può ribaltare (le ore si stornano).
 */
export function OvertimePanel({ deptId }: { deptId: DepartmentId }) {
  const employees = useApp((s) => s.employees);
  const attendance = useApp((s) => s.attendance);
  const shifts = useApp((s) => s.shifts);
  const decisions = useApp((s) => s.overtimeDecisions);
  const decide = useApp((s) => s.decideOvertime);
  const { readOnly, canActOn } = useActorRights();
  const [showAll, setShowAll] = useState(false);
  const entries = useMemo(
    () => detectOvertime(employees, attendance, shifts, decisions).filter((o) => o.department === deptId),
    [employees, attendance, shifts, decisions, deptId],
  );
  const pending = entries.filter((o) => o.status === 'In attesa');
  const shown = showAll ? entries : pending;
  const worker = (id: string) => employees.find((e) => e.id === id);

  return (
    <div className="space-y-4" data-testid="overtime-panel">
      <SectionTitle
        actions={
          <>
            {readOnly && <Badge tone="amber">Manager: decidi solo per l’ufficio</Badge>}
            <Button variant="ghost" size="sm" onClick={() => setShowAll((v) => !v)} data-testid="overtime-show-all">{showAll ? 'Solo in attesa' : 'Mostra tutti'}</Button>
          </>
        }
      >
        Straordinari extra-orario ({pending.length} in attesa)
      </SectionTitle>
      <p className="text-sm text-slate-500">Uscite al tornello oltre {OVERTIME_TOLERANCE_MIN} minuti dalla fine del turno pianificato.</p>
      {shown.length === 0 ? (
        <EmptyState>{showAll ? 'Nessuna timbratura fuori fascia rilevata.' : 'Nessuno straordinario in attesa.'}</EmptyState>
      ) : (
        <div className="space-y-3" data-testid="overtime">
          {byWorker(shown, (o) => o.employeeId).map(([id, list]) => (
            <WorkerBox key={id} employee={worker(id)} fallbackName={id} count={list.length}>
              {list.map((o) => (
                <WorkerItem key={o.key} title={`+${o.extraHours.toLocaleString('it-IT')} h extra`} status={<StatusBadge status={o.status} />} testId="overtime-item">
                  <dl className="space-y-1.5">
                    <Detail label="Data">{formatDate(o.date)}</Detail>
                    <Detail label="Turno pianificato">{o.plannedShift}</Detail>
                    <Detail label="Timbratura effettiva" mono>{o.actualPunch}</Detail>
                  </dl>
                  {canActOn(worker(o.employeeId)) ? (
                    <Decision
                      testId="overtime"
                      approveDisabled={o.status === 'Approvato'}
                      rejectDisabled={o.status === 'Rifiutato'}
                      onApprove={() => decide(o.key, 'Approvato')}
                      onReject={() => decide(o.key, 'Rifiutato')}
                    />
                  ) : (
                    <ViewOnly>Sola visione: i manager decidono solo per gli impiegati d’ufficio</ViewOnly>
                  )}
                </WorkerItem>
              ))}
            </WorkerBox>
          ))}
        </div>
      )}
    </div>
  );
}
