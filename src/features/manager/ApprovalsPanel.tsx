import { useState } from 'react';
import type { DepartmentId } from '../../domain/types';
import { partialLabel, requestHours } from '../../domain/rules';
import { useApp } from '../../store/appStore';
import { Badge, Button, EmptyState, StatusBadge } from '../../components/ui/primitives';
import { byWorker, Decision, Detail, SectionTitle, useActorRights, ViewOnly, WorkerBox, WorkerItem } from '../../components/WorkerBox';
import { formatDate } from '../../lib/dates';

/**
 * Permessi e giustificative del reparto (o della squadra): un riquadro per ogni lavoratore, con i
 * dati della richiesta in verticale e i tasti Approva/Rifiuta sotto, senza scorrimento laterale.
 * Senza canDecideLeave (capoturno) le richieste di permesso sono in sola lettura; i manager vedono
 * tutto e decidono solo per gli impiegati d'ufficio.
 */
export function ApprovalsPanel({ deptId, canDecideLeave, employeeIds }: {
  deptId?: DepartmentId;
  canDecideLeave: boolean;
  /** Squadra secondo la gerarchia delle mansioni (al posto del reparto) */
  employeeIds?: string[];
}) {
  const employees = useApp((s) => s.employees);
  const requests = useApp((s) => s.requests);
  const justifications = useApp((s) => s.justifications);
  const decideLeave = useApp((s) => s.decideLeave);
  const decideJustification = useApp((s) => s.decideJustification);
  const { readOnly, canActOn } = useActorRights();
  const [showAll, setShowAll] = useState(false);
  const worker = (id: string) => employees.find((e) => e.id === id);
  const team = employeeIds ? new Set(employeeIds) : undefined;
  const inScope = (x: { department: DepartmentId; employeeId: string }) => (team ? team.has(x.employeeId) : x.department === deptId);
  const deptReq = requests.filter(inScope);
  const pendingReq = deptReq.filter((r) => r.status === 'In attesa');
  const shownReq = showAll ? deptReq : pendingReq;
  const deptJust = justifications.filter(inScope);
  const pendingJust = deptJust.filter((j) => j.status === 'In attesa');
  const shownJust = showAll ? deptJust : pendingJust;
  const viewOnlyNote = readOnly ? 'Sola visione: i manager decidono solo per gli impiegati d’ufficio' : undefined;

  return (
    <div className="space-y-4">
      <SectionTitle
        actions={
          <>
            {(!canDecideLeave || readOnly) && <Badge tone="amber">{readOnly ? 'Manager: decidi solo per l’ufficio' : 'Sola lettura'}</Badge>}
            <Button variant="ghost" size="sm" onClick={() => setShowAll((v) => !v)}>{showAll ? 'Solo in attesa' : 'Mostra storico'}</Button>
          </>
        }
      >
        Richieste permessi & congedi ({pendingReq.length} in attesa)
      </SectionTitle>
      {!canDecideLeave && !readOnly && <p className="text-sm text-slate-500">Permessi e congedi li approva o rifiuta il caporeparto.</p>}
      {shownReq.length === 0 ? (
        <EmptyState>Nessuna richiesta {showAll ? '' : 'in attesa '}{team ? 'dalla tua squadra' : 'per questo reparto'}.</EmptyState>
      ) : (
        <div className="space-y-3" data-testid="pending-requests">
          {byWorker(shownReq, (r) => r.employeeId).map(([id, list]) => (
            <WorkerBox key={id} employee={worker(id)} fallbackName={id} count={list.length}>
              {list.map((r) => (
                <WorkerItem key={r.id} title={r.type} status={<StatusBadge status={r.status} />} testId="request-item">
                  <dl className="space-y-1.5">
                    <Detail label="Periodo">
                      {formatDate(r.startDate)}{r.endDate !== r.startDate && ` → ${formatDate(r.endDate)}`}
                      {r.partial && <span className="block text-xs text-slate-500">A ore: {partialLabel(r.partial)}</span>}
                    </Detail>
                    <Detail label="Ore">{r.status === 'Approvato' ? r.hours : requestHours(r)}</Detail>
                    {(r.reason || r.notes) && <Detail label={r.reason ? 'Motivo' : 'Note'}>{r.reason ?? r.notes}</Detail>}
                  </dl>
                  {r.status === 'In attesa' && (canDecideLeave || readOnly) && canActOn(worker(r.employeeId)) ? (
                    <Decision testId="request" onApprove={() => decideLeave(r.id, 'Approvato')} onReject={() => decideLeave(r.id, 'Rifiutato')} />
                  ) : r.status === 'In attesa' ? (
                    <ViewOnly>{viewOnlyNote ?? 'La decide il caporeparto.'}</ViewOnly>
                  ) : null}
                </WorkerItem>
              ))}
            </WorkerBox>
          ))}
        </div>
      )}

      <SectionTitle>Giustificative timbrature e ritardi ({pendingJust.length} in attesa)</SectionTitle>
      {shownJust.length === 0 ? (
        <EmptyState>Nessuna giustificativa {showAll ? 'ricevuta' : 'in attesa'}.</EmptyState>
      ) : (
        <div className="space-y-3" data-testid="pending-justifications">
          {byWorker(shownJust, (j) => j.employeeId).map(([id, list]) => (
            <WorkerBox key={id} employee={worker(id)} fallbackName={id} count={list.length}>
              {list.map((j) => (
                <WorkerItem key={j.id} title={j.anomaly} status={<StatusBadge status={j.status} />} testId="justification-item">
                  <dl className="space-y-1.5">
                    <Detail label="Data">{formatDate(j.date)}</Detail>
                    <Detail label="Motivazione">{j.reason}</Detail>
                    {j.notes && <Detail label="Note">{j.notes}</Detail>}
                    <Detail label="Orario effettivo" mono>{j.actualTime}</Detail>
                  </dl>
                  {j.status === 'In attesa' && canActOn(worker(j.employeeId)) ? (
                    <Decision testId="justification" onApprove={() => decideJustification(j.id, 'Approvato')} onReject={() => decideJustification(j.id, 'Rifiutato')} />
                  ) : j.status === 'In attesa' && viewOnlyNote ? (
                    <ViewOnly>{viewOnlyNote}</ViewOnly>
                  ) : null}
                </WorkerItem>
              ))}
            </WorkerBox>
          ))}
        </div>
      )}
    </div>
  );
}
