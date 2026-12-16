import type { ReactNode } from 'react';
import { Badge, Button } from './ui/primitives';
import { useApp } from '../store/appStore';
import { isViewer, managerActsOn } from '../domain/permissions';
import type { Employee } from '../domain/types';

/** Raggruppa per lavoratore, mantenendo l'ordine di arrivo */
export function byWorker<T>(items: T[], idOf: (x: T) => string): [string, T[]][] {
  const groups = new Map<string, T[]>();
  for (const it of items) groups.set(idOf(it), [...(groups.get(idOf(it)) ?? []), it]);
  return [...groups.entries()];
}

/** Una voce della scheda: etichetta sopra, valore sotto (si legge bene anche sul telefono) */
export function Detail({ label, children, mono }: { label: string; children: ReactNode; mono?: boolean }) {
  return (
    <div>
      <dt className="text-[11px] font-medium uppercase tracking-wide text-slate-500">{label}</dt>
      <dd className={mono ? 'font-mono text-sm' : 'text-sm'}>{children}</dd>
    </div>
  );
}

/** Riquadro di un lavoratore con tutte le sue voci una sotto l'altra */
export function WorkerBox({ employee, fallbackName, count, children }: { employee?: Employee; fallbackName?: string; count: number; children: ReactNode }) {
  const name = employee?.name ?? fallbackName ?? '—';
  const initials = name.split(' ').map((p) => p[0]).join('').slice(0, 2).toUpperCase();
  return (
    <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm dark:border-slate-800 dark:bg-slate-900" data-testid="worker-box">
      <header className="flex items-center gap-3 border-b border-slate-100 bg-slate-50 px-4 py-3 dark:border-slate-800 dark:bg-slate-800/50">
        <span aria-hidden className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-blue-600 text-sm font-bold text-white">{initials}</span>
        <div className="min-w-0 flex-1">
          <h3 className="truncate font-semibold">{name}</h3>
          {employee && <p className="truncate text-xs text-slate-500">{employee.code} · {employee.role}</p>}
        </div>
        <Badge tone="slate">{count}</Badge>
      </header>
      <div className="divide-y divide-slate-100 dark:divide-slate-800">{children}</div>
    </section>
  );
}

/** Una voce dentro il riquadro: titolo e stato in alto, dettagli in verticale, comandi sotto */
export function WorkerItem({ title, status, children, testId }: { title: ReactNode; status?: ReactNode; children: ReactNode; testId?: string }) {
  return (
    <article className="px-4 py-3" data-testid={testId}>
      <div className="mb-2 flex items-center justify-between gap-2">
        <span className="font-medium">{title}</span>
        {status}
      </div>
      {children}
    </article>
  );
}

/** Approva / Rifiuta a tutta larghezza, in fondo alla voce */
export function Decision({ onApprove, onReject, testId, approveDisabled, rejectDisabled }: {
  onApprove: () => void;
  onReject: () => void;
  testId: string;
  approveDisabled?: boolean;
  rejectDisabled?: boolean;
}) {
  return (
    <div className="mt-3 grid grid-cols-2 gap-2">
      <Button variant="success" onClick={onApprove} disabled={approveDisabled} data-testid={`approve-${testId}`} className="w-full justify-center py-2.5">✓ Approva</Button>
      <Button variant="danger" onClick={onReject} disabled={rejectDisabled} data-testid={`reject-${testId}`} className="w-full justify-center py-2.5">✕ Rifiuta</Button>
    </div>
  );
}

/** Nota al posto dei comandi, per chi vede in sola lettura */
export function ViewOnly({ children = 'Sola visione' }: { children?: ReactNode }) {
  return <p className="mt-2 text-xs text-slate-500" data-testid="view-only">{children}</p>;
}

/** Titolo di una parte della pagina, con eventuali comandi a destra */
export function SectionTitle({ children, actions }: { children: ReactNode; actions?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
      <h2 className="text-base font-semibold">{children}</h2>
      {actions && <div className="flex items-center gap-2">{actions}</div>}
    </div>
  );
}

/**
 * Cosa può fare chi è collegato. I manager vedono tutto in sola lettura (readOnly) e intervengono
 * solo sugli impiegati d'ufficio; gli altri ruoli restano come sono (li limita già la vista).
 */
export function useActorRights() {
  const user = useApp((s) => s.user);
  const readOnly = !!user && isViewer(user.role);
  return {
    readOnly,
    canActOn: (e: Employee | undefined) => !!user && !!e && (!readOnly || managerActsOn(user, e)),
  };
}
