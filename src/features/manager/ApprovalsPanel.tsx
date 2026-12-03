import { useState } from 'react';
import type { DepartmentId } from '../../domain/types';
import { leaveHours } from '../../domain/rules';
import { useApp } from '../../store/appStore';
import { Button, Card, EmptyState, StatusBadge, TableWrap, td, th } from '../../components/ui/primitives';
import { formatDate } from '../../lib/dates';

export function ApprovalsPanel({ deptId }: { deptId: DepartmentId }) {
  const employees = useApp((s) => s.employees);
  const requests = useApp((s) => s.requests);
  const justifications = useApp((s) => s.justifications);
  const decideLeave = useApp((s) => s.decideLeave);
  const decideJustification = useApp((s) => s.decideJustification);
  const [showAll, setShowAll] = useState(false);

  const nameOf = (id: string) => employees.find((e) => e.id === id)?.name ?? id;
  const deptReq = requests.filter((r) => r.department === deptId);
  const pendingReq = deptReq.filter((r) => r.status === 'In attesa');
  const shownReq = showAll ? deptReq : pendingReq;
  const deptJust = justifications.filter((j) => j.department === deptId);
  const pendingJust = deptJust.filter((j) => j.status === 'In attesa');

  return (
    <div className="space-y-4">
      <Card
        title={`Richieste permessi & congedi (${pendingReq.length} in attesa)`}
        actions={<Button variant="ghost" size="sm" onClick={() => setShowAll((v) => !v)}>{showAll ? 'Solo in attesa' : 'Mostra storico'}</Button>}
      >
        {shownReq.length === 0 ? (
          <EmptyState>Nessuna richiesta {showAll ? '' : 'in attesa '}per questo reparto.</EmptyState>
        ) : (
          <TableWrap>
            <thead><tr><th className={th}>Lavoratore</th><th className={th}>Causale</th><th className={th}>Periodo</th><th className={th}>Ore</th><th className={th}>Note</th><th className={th}>Stato</th><th className={th} /></tr></thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800" data-testid="pending-requests">
              {shownReq.map((r) => (
                <tr key={r.id}>
                  <td className={td}>{nameOf(r.employeeId)}</td>
                  <td className={td}>{r.type}</td>
                  <td className={td}>{formatDate(r.startDate)}{r.endDate !== r.startDate && ` → ${formatDate(r.endDate)}`}</td>
                  <td className={`${td} tabular-nums`}>{r.status === 'Approvato' ? r.hours : leaveHours(r.startDate, r.endDate)}</td>
                  <td className={`${td} max-w-[220px] truncate text-slate-500`} title={r.reason ?? r.notes}>{r.reason ?? (r.notes || '—')}</td>
                  <td className={td}><StatusBadge status={r.status} /></td>
                  <td className={`${td} text-right`}>
                    {r.status === 'In attesa' && (
                      <div className="flex justify-end gap-1.5">
                        <Button size="sm" variant="success" onClick={() => decideLeave(r.id, 'Approvato')} data-testid="approve-request">Approva</Button>
                        <Button size="sm" variant="danger" onClick={() => decideLeave(r.id, 'Rifiutato')}>Rifiuta</Button>
                      </div>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </TableWrap>
        )}
      </Card>

      <Card title={`Giustificative mancata timbratura (${pendingJust.length} in attesa)`}>
        {deptJust.length === 0 ? (
          <EmptyState>Nessuna giustificativa ricevuta.</EmptyState>
        ) : (
          <TableWrap>
            <thead><tr><th className={th}>Lavoratore</th><th className={th}>Data</th><th className={th}>Anomalia</th><th className={th}>Motivazione</th><th className={th}>Orario eff.</th><th className={th}>Stato</th><th className={th} /></tr></thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {deptJust.map((j) => (
                <tr key={j.id}>
                  <td className={td}>{nameOf(j.employeeId)}</td>
                  <td className={td}>{formatDate(j.date)}</td>
                  <td className={td}>{j.anomaly}</td>
                  <td className={td} title={j.notes}>{j.reason}</td>
                  <td className={`${td} font-mono`}>{j.actualTime}</td>
                  <td className={td}><StatusBadge status={j.status} /></td>
                  <td className={`${td} text-right`}>
                    {j.status === 'In attesa' && (
                      <div className="flex justify-end gap-1.5">
                        <Button size="sm" variant="success" onClick={() => decideJustification(j.id, 'Approvato')} data-testid="approve-justification">Approva</Button>
                        <Button size="sm" variant="danger" onClick={() => decideJustification(j.id, 'Rifiutato')}>Rifiuta</Button>
                      </div>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </TableWrap>
        )}
      </Card>
    </div>
  );
}
