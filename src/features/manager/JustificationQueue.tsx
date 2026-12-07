import { useMemo, useState } from 'react';
import { Badge, Button, Card, cx, EmptyState, Field, inputCls, Modal } from '../../components/ui/primitives';
import { SHIFT_STYLE, SHIFTS } from '../../domain/constants';
import { activeShifts, shiftIssues, shiftSlotsOf, type ShiftIssue } from '../../domain/rules';
import { JUSTIFICATION_REASONS, type DepartmentId, type JustificationReason, type ShiftCode } from '../../domain/types';
import { addDays, formatDate, toISODate } from '../../lib/dates';
import { useNow } from '../../lib/useNow';
import { useApp } from '../../store/appStore';

/** Giorni consultabili all'indietro */
const DAYS_BACK = 14;

const TONE: Record<ShiftIssue['kind'], 'red' | 'amber'> = {
  'Non timbrato': 'red',
  'Assenza non giustificata': 'red',
  Ritardo: 'amber',
  'Manca totem': 'amber',
  'Mancato Ingresso': 'red',
  'Mancata Uscita': 'red',
};

/** Anomalie di un giorno del reparto (tutti i turni iniziati), da usare anche per il contatore del pulsante */
export function useDayIssues(deptId: DepartmentId | undefined, day: string, now: Date) {
  const employees = useApp((s) => s.employees);
  const attendance = useApp((s) => s.attendance);
  const shifts = useApp((s) => s.shifts);
  const justifications = useApp((s) => s.justifications);
  const requests = useApp((s) => s.requests);
  const today = toISODate(now);
  // il minuto basta: ricalcolo a ogni scatto dell'orologio
  const minute = Math.floor(now.getTime() / 60_000);
  return useMemo(() => {
    const roster = employees.filter((e) => e.department === deptId);
    return shiftSlotsOf(day).flatMap((slot) => shiftIssues(slot, roster, attendance, shifts, justifications, requests, new Date(minute * 60_000), today));
  }, [employees, attendance, shifts, justifications, requests, deptId, day, minute, today]);
}

/**
 * Attesa giustificativa: tutte le anomalie del reparto, giorno per giorno e turno per turno
 * (non timbrato, assenze, ritardi, totem mancante, ingresso/uscita mancanti). Segue da solo il
 * turno in corso finché non si sceglie un altro giorno o turno.
 */
export function JustificationQueue({ deptId }: { deptId: DepartmentId }) {
  const now = useNow();
  const today = toISODate(now);
  const live = activeShifts(now, today).find((s) => s.code !== 'G') ?? activeShifts(now, today)[0];
  const [pick, setPick] = useState<{ day: string; code: ShiftCode | 'ALL' } | null>(null);
  // modalità live: giorno e turno in corso, aggiornati a ogni cambio turno
  const day = pick?.day ?? live?.day ?? today;
  const code = pick?.code ?? live?.code ?? 'ALL';
  const issues = useDayIssues(deptId, day, now);
  const shown = code === 'ALL' ? issues : issues.filter((i) => i.code === code);
  const todo = shown.filter((i) => i.status === 'Da giustificare').length;

  const attendance = useApp((s) => s.attendance);
  const submitJustification = useApp((s) => s.submitJustification);
  const [target, setTarget] = useState<ShiftIssue | null>(null);
  const [reason, setReason] = useState<JustificationReason>('Ritardo trasporti / traffico');
  const [notes, setNotes] = useState('');
  const [busy, setBusy] = useState(false);
  const justifyLate = async () => {
    if (!target || busy) return;
    setBusy(true);
    const actualTime = attendance[`${target.employee.id}|${target.day}`]?.turnstileIn ?? '00:00';
    const ok = await submitJustification({ employeeId: target.employee.id, date: target.day, anomaly: 'Ritardo', reason, actualTime, notes });
    setBusy(false);
    if (ok) setTarget(null);
  };

  const minDay = addDays(today, -DAYS_BACK);
  const step = (n: number) => {
    const d = addDays(day, n);
    if (d < minDay || d > today) return;
    setPick({ day: d, code: 'ALL' });
  };
  const counts = (c: ShiftCode) => issues.filter((i) => i.code === c && i.status === 'Da giustificare').length;
  const isLive = pick === null;

  return (
    <Card
      title={`Attesa giustificativa (${todo})`}
      subtitle="Non timbrato, assenze, ritardi e timbrature mancanti del reparto, turno per turno"
      actions={
        isLive ? (
          <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 px-2 py-1 text-xs font-medium text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300" data-testid="queue-live">
            <span aria-hidden className="h-2 w-2 animate-pulse rounded-full bg-emerald-500" />Turno in corso
          </span>
        ) : (
          <Button size="sm" variant="secondary" onClick={() => setPick(null)} data-testid="queue-now">Torna al turno in corso</Button>
        )
      }
    >
      <div className="mb-3 flex items-center justify-between gap-2">
        <Button size="sm" variant="ghost" onClick={() => step(-1)} disabled={day <= minDay} aria-label="Giorno precedente" data-testid="queue-prev">‹</Button>
        <p className="text-sm font-semibold" data-testid="queue-day">{day === today ? 'Oggi · ' : day === addDays(today, -1) ? 'Ieri · ' : ''}{formatDate(day)}</p>
        <Button size="sm" variant="ghost" onClick={() => step(1)} disabled={day >= today} aria-label="Giorno successivo" data-testid="queue-next">›</Button>
      </div>
      <div className="mb-4 flex flex-wrap gap-1.5" role="tablist" aria-label="Turno">
        {(['ALL', 'M', 'P', 'N', 'G'] as const).map((c) => (
          <button
            key={c}
            type="button"
            role="tab"
            aria-selected={code === c}
            data-testid={`queue-shift-${c}`}
            onClick={() => setPick({ day, code: c })}
            className={cx('rounded-full px-3 py-1 text-xs ring-1', code === c ? 'bg-brand-600 font-semibold text-white ring-brand-600' : 'bg-white text-slate-700 ring-slate-300 dark:bg-slate-900 dark:text-slate-300 dark:ring-slate-700')}
          >
            {c === 'ALL' ? 'Tutti' : `${SHIFTS[c].label} ${SHIFTS[c].start}`}
            {c !== 'ALL' && counts(c) > 0 && <span className="ml-1 rounded-full bg-rose-600 px-1.5 text-[10px] font-semibold text-white">{counts(c)}</span>}
          </button>
        ))}
      </div>
      {shown.length === 0 ? (
        <EmptyState>Nessuna anomalia {code === 'ALL' ? 'in questo giorno' : 'in questo turno'}.</EmptyState>
      ) : (
        <ul className="divide-y divide-slate-100 dark:divide-slate-800" data-testid="queue-list">
          {shown.map((i) => (
            <li key={i.key} className="flex flex-wrap items-center gap-x-3 gap-y-1.5 py-2.5" data-testid="queue-item">
              <span className={cx('rounded-md px-1.5 py-0.5 text-xs font-semibold ring-1', SHIFT_STYLE[i.code])}>{i.code}</span>
              <span className="min-w-0 flex-1 basis-0">
                <span className="block truncate text-sm font-medium">{i.employee.name}</span>
                <span className="block text-xs text-slate-500">{i.employee.code} · {i.detail}</span>
              </span>
              <span className="flex w-full flex-wrap items-center gap-1.5 pl-8 sm:w-auto sm:pl-0">
                <Badge tone={TONE[i.kind]}>{i.kind}</Badge>
                {i.status === 'Giustificativa in attesa' ? <Badge tone="violet">Giustificativa da decidere</Badge> : <Badge>Attende giustificativa</Badge>}
                {i.kind === 'Ritardo' && i.status === 'Da giustificare' && (
                  <Button size="sm" onClick={() => { setTarget(i); setReason('Ritardo trasporti / traffico'); setNotes(''); }} data-testid="justify-late">Giustifica ritardo</Button>
                )}
              </span>
            </li>
          ))}
        </ul>
      )}
      <p className="mt-3 text-xs text-slate-500">Aggiornato alle {now.toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit' })} · le giustificative inviate si decidono in Permessi & Giustificative.</p>

      <Modal
        open={target !== null}
        title="Giustifica ritardo"
        onClose={() => setTarget(null)}
        footer={
          <>
            <Button variant="secondary" onClick={() => setTarget(null)}>Annulla</Button>
            <Button onClick={() => void justifyLate()} disabled={busy} data-testid="confirm-justify-late">{busy ? 'Salvataggio…' : 'Giustifica'}</Button>
          </>
        }
      >
        {target && <p className="text-sm text-slate-600 dark:text-slate-400">{target.employee.name} · {formatDate(target.day)} — {target.detail}</p>}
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
    </Card>
  );
}
