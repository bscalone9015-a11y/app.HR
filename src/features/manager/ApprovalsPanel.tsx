import { useState, type ReactNode } from 'react';
import type { DepartmentId } from '../../domain/types';
import { partialLabel, requestHours } from '../../domain/rules';
import { useApp } from '../../store/appStore';
import { Badge, Button, EmptyState, StatusBadge } from '../../components/ui/primitives';
import { formatDate } from '../../lib/dates';

/** Raggruppa per lavoratore, mantenendo l'ordine di arrivo */
function byWorker<T extends { employeeId: string }>(items: T[]): [string, T[]][] {
  const groups = new Map<string, T[]>();
  for (const it of items) groups.set(it.employeeId, [...(groups.get(it.employeeId) ?? []), it]);
  return [...groups.entries()];
}

/** Una voce della scheda: etichetta sopra, valore sotto (si legge bene anche sul telefono) */
function Detail({ label, children, mono }: { label: string; children: ReactNode; mono?: boolean }) {
  return (
    <div>
      <dt className="text-[11px] font-medium uppercase tracking-wide text-slate-500">{label}</dt>
      <dd className={mono ? 'font-mono text-sm' : 'text-sm'}>{children}</dd>
    </div>
  );
}

/** Riquadro di un lavoratore con tutte le sue richieste una sotto l'altra */
function WorkerBox({ name, detail, count, children }: { name: string; detail?: string; count: number; children: ReactNode }) {
  const initials = name.split(' ').map((p) => p[0]).join('').slice(0, 2).toUpperCase();
  return (
    <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-900" data-testid="worker-box">
      <header className="flex items-center gap-3 border-b border-slate-100 bg-slate-50 px-4 py-3 dark:border-slate-800 dark:bg-slate-800/50">
        <span aria-hidden className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-blue-600 text-sm font-bold text-white">{initials}</span>
        <div className="min-w-0 flex-1">
          <h3 className="truncate font-semibold">{name}</h3>
          {detail && <p className="truncate text-xs text-slate-500">{detail}</p>}
        </div>
        <Badge tone="slate">{count}</Badge>
      </header>
      <div className="divide-y divide-slate-100 dark:divide-slate-800">{children}</div>
    </section>
  );
}

/** Approva / Rifiuta a tutta larghezza, in fondo alla richiesta */
function Decision({ onApprove, onReject, testId }: { onApprove: () => void; onReject: () => void; testId: string }) {
  return (
    <div className="mt-3 grid grid-cols-2 gap-2">
      <Button variant="success" onClick={onApprove} data-testid={`approve-${testId}`} className="w-full justify-center py-2.5">✓ Approva</Button>
      <Button variant="danger" onClick={onReject} data-testid={`reject-${testId}`} className="w-full justify-center py-2.5">✕ Rifiuta</Button>
    </div>
  );
}

function SectionTitle({ children, actions }: { children: ReactNode; actions?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
      <h2 className="text-base font-semibold">{children}</h2>
      {actions && <div className="flex items-center gap-2">{actions}</div>}
    </div>
  );
}

/**
 * Permessi e giustificative del reparto (o della squadra): un riquadro per ogni lavoratore, con i
 * dati della richiesta in verticale e i tasti Approva/Rifiuta sotto, senza scorrimento laterale.
 * Senza canDecideLeave (capoturno) le richieste di permesso sono in sola lettura.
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
  const box = (id: string, count: number, children: ReactNode) => {
    const e = worker(id);
    return <WorkerBox key={id} name={e?.name ?? id} detail={e ? `${e.code} · ${e.role}` : undefined} count={count}>{children}</WorkerBox>;
  };

  return (
    <div className="space-y-4">
      <SectionTitle
        actions={
          <>
            {!canDecideLeave && <Badge tone="amber">Sola lettura</Badge>}
            <Button variant="ghost" size="sm" onClick={() => setShowAll((v) => !v)}>{showAll ? 'Solo in attesa' : 'Mostra storico'}</Button>
          </>
        }
      >
        Richieste permessi & congedi ({pendingReq.length} in attesa)
      </SectionTitle>
      {!canDecideLeave && <p className="text-sm text-slate-500">Permessi e congedi li approva o rifiuta il caporeparto.</p>}
      {shownReq.length === 0 ? (
        <EmptyState>Nessuna richiesta {showAll ? '' : 'in attesa '}{team ? 'dalla tua squadra' : 'per questo reparto'}.</EmptyState>
      ) : (
        <div className="space-y-3" data-testid="pending-requests">
          {byWorker(shownReq).map(([id, list]) =>
            box(id, list.length, list.map((r) => (
              <article key={r.id} className="px-4 py-3" data-testid="request-item">
                <div className="mb-2 flex items-center justify-between gap-2">
                  <span className="font-medium">{r.type}</span>
                  <StatusBadge status={r.status} />
                </div>
                <dl className="space-y-1.5">
                  <Detail label="Periodo">
                    {formatDate(r.startDate)}{r.endDate !== r.startDate && ` → ${formatDate(r.endDate)}`}
                    {r.partial && <span className="block text-xs text-slate-500">A ore: {partialLabel(r.partial)}</span>}
                  </Detail>
                  <Detail label="Ore">{r.status === 'Approvato' ? r.hours : requestHours(r)}</Detail>
                  {(r.reason || r.notes) && <Detail label={r.reason ? 'Motivo' : 'Note'}>{r.reason ?? r.notes}</Detail>}
                </dl>
                {r.status === 'In attesa' && canDecideLeave && (
                  <Decision testId="request" onApprove={() => decideLeave(r.id, 'Approvato')} onReject={() => decideLeave(r.id, 'Rifiutato')} />
                )}
                {r.status === 'In attesa' && !canDecideLeave && <p className="mt-2 text-xs text-slate-500">La decide il caporeparto.</p>}
              </article>
            ))),
          )}
        </div>
      )}

      <SectionTitle>Giustificative timbrature e ritardi ({pendingJust.length} in attesa)</SectionTitle>
      {shownJust.length === 0 ? (
        <EmptyState>Nessuna giustificativa {showAll ? 'ricevuta' : 'in attesa'}.</EmptyState>
      ) : (
        <div className="space-y-3" data-testid="pending-justifications">
          {byWorker(shownJust).map(([id, list]) =>
            box(id, list.length, list.map((j) => (
              <article key={j.id} className="px-4 py-3" data-testid="justification-item">
                <div className="mb-2 flex items-center justify-between gap-2">
                  <span className="font-medium">{j.anomaly}</span>
                  <StatusBadge status={j.status} />
                </div>
                <dl className="space-y-1.5">
                  <Detail label="Data">{formatDate(j.date)}</Detail>
                  <Detail label="Motivazione">{j.reason}</Detail>
                  {j.notes && <Detail label="Note">{j.notes}</Detail>}
                  <Detail label="Orario effettivo" mono>{j.actualTime}</Detail>
                </dl>
                {j.status === 'In attesa' && (
                  <Decision testId="justification" onApprove={() => decideJustification(j.id, 'Approvato')} onReject={() => decideJustification(j.id, 'Rifiutato')} />
                )}
              </article>
            ))),
          )}
        </div>
      )}
    </div>
  );
}
