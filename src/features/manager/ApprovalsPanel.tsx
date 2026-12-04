import { useMemo, useState } from 'react';
import { JUSTIFICATION_REASONS, type DepartmentId, type JustificationReason } from '../../domain/types';
import { detectAnomalies, leaveHours, type PunchAnomaly } from '../../domain/rules';
import { useApp } from '../../store/appStore';
import { Badge, Button, Card, EmptyState, Field, inputCls, Modal, StatusBadge, TableWrap, td, th } from '../../components/ui/primitives';
import { addDays, formatDate, todayISO } from '../../lib/dates';

/** Ritardi mostrati al caporeparto/capoturno: ultimi 30 giorni */
const LATE_WINDOW_DAYS = 30;

/**
 * Permessi e giustificative del reparto. Senza canDecideLeave (capoturno) le richieste di permesso
 * sono in sola lettura: si giustificano solo ritardi e timbrature.
 */
export function ApprovalsPanel({ deptId, canDecideLeave }: { deptId: DepartmentId; canDecideLeave: boolean }) {
  const employees = useApp((s) => s.employees);
  const requests = useApp((s) => s.requests);
  const justifications = useApp((s) => s.justifications);
  const attendance = useApp((s) => s.attendance);
  const shifts = useApp((s) => s.shifts);
  const decideLeave = useApp((s) => s.decideLeave);
  const decideJustification = useApp((s) => s.decideJustification);
  const submitJustification = useApp((s) => s.submitJustification);
  const [showAll, setShowAll] = useState(false);
  const [lateTarget, setLateTarget] = useState<PunchAnomaly | null>(null);
  const [reason, setReason] = useState<JustificationReason>('Ritardo trasporti / traffico');
  const [notes, setNotes] = useState('');
  const [busy, setBusy] = useState(false);

  const today = todayISO();
  const late = useMemo(() => {
    const from = addDays(today, -LATE_WINDOW_DAYS);
    return employees
      .filter((e) => e.department === deptId)
      .flatMap((e) => detectAnomalies(e.id, attendance, justifications, today, shifts[e.id]))
      .filter((a) => a.kind === 'Ritardo' && !a.justification && a.date >= from)
      .sort((a, b) => b.date.localeCompare(a.date));
  }, [employees, attendance, justifications, shifts, deptId, today]);

  const openLate = (a: PunchAnomaly) => {
    setLateTarget(a);
    setReason('Ritardo trasporti / traffico');
    setNotes('');
  };
  const justifyLate = async () => {
    if (!lateTarget || busy) return;
    setBusy(true);
    const actualTime = attendance[`${lateTarget.employeeId}|${lateTarget.date}`]?.turnstileIn ?? '00:00';
    const ok = await submitJustification({ employeeId: lateTarget.employeeId, date: lateTarget.date, anomaly: 'Ritardo', reason, actualTime, notes });
    setBusy(false);
    if (ok) setLateTarget(null);
  };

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
        subtitle={canDecideLeave ? undefined : 'Sola lettura: permessi e congedi li approva o rifiuta il caporeparto'}
        actions={
          <div className="flex items-center gap-2">
            {!canDecideLeave && <Badge tone="amber">Sola lettura</Badge>}
            <Button variant="ghost" size="sm" onClick={() => setShowAll((v) => !v)}>{showAll ? 'Solo in attesa' : 'Mostra storico'}</Button>
          </div>
        }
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
                    {r.status === 'In attesa' && canDecideLeave && (
                      <div className="flex justify-end gap-1.5">
                        <Button size="sm" variant="success" onClick={() => decideLeave(r.id, 'Approvato')} data-testid="approve-request">Approva</Button>
                        <Button size="sm" variant="danger" onClick={() => decideLeave(r.id, 'Rifiutato')} data-testid="reject-request">Rifiuta</Button>
                      </div>
                    )}
                    {r.status === 'In attesa' && !canDecideLeave && <span className="text-xs text-slate-500">Al caporeparto</span>}
                  </td>
                </tr>
              ))}
            </tbody>
          </TableWrap>
        )}
      </Card>

      <Card title={`Ritardi da giustificare (${late.length})`} subtitle={`Ingressi al tornello oltre l'inizio turno, ultimi ${LATE_WINDOW_DAYS} giorni`}>
        {late.length === 0 ? (
          <EmptyState>Nessun ritardo da giustificare.</EmptyState>
        ) : (
          <ul className="divide-y divide-slate-100 dark:divide-slate-800" data-testid="late-arrivals">
            {late.map((a) => (
              <li key={a.key} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                <div className="min-w-0">
                  <p className="text-sm font-medium">{employees.find((e) => e.id === a.employeeId)?.name ?? a.employeeId} · {formatDate(a.date)}</p>
                  <p className="text-xs text-slate-500">{a.detail}</p>
                </div>
                <Button size="sm" onClick={() => openLate(a)} data-testid="justify-late">Giustifica ritardo</Button>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Card title={`Giustificative timbrature e ritardi (${pendingJust.length} in attesa)`}>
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
                        <Button size="sm" variant="danger" onClick={() => decideJustification(j.id, 'Rifiutato')} data-testid="reject-justification">Rifiuta</Button>
                      </div>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </TableWrap>
        )}
      </Card>

      <Modal
        open={lateTarget !== null}
        title="Giustifica ritardo"
        onClose={() => setLateTarget(null)}
        footer={
          <>
            <Button variant="secondary" onClick={() => setLateTarget(null)}>Annulla</Button>
            <Button onClick={() => void justifyLate()} disabled={busy} data-testid="confirm-justify-late">{busy ? 'Salvataggio…' : 'Giustifica'}</Button>
          </>
        }
      >
        {lateTarget && (
          <p className="text-sm text-slate-600 dark:text-slate-400">
            {employees.find((e) => e.id === lateTarget.employeeId)?.name} · {formatDate(lateTarget.date)} — {lateTarget.detail}
          </p>
        )}
        <Field label="Motivazione">
          {(id) => (
            <select id={id} className={inputCls} value={reason} onChange={(e) => setReason(e.target.value as JustificationReason)}>
              {JUSTIFICATION_REASONS.map((r) => <option key={r}>{r}</option>)}
            </select>
          )}
        </Field>
        <Field label="Note">
          {(id) => <textarea id={id} rows={2} className={inputCls} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Es. treno soppresso, avvisato il capoturno alle 05:50" />}
        </Field>
      </Modal>
    </div>
  );
}
