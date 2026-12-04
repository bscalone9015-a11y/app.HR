import { useMemo, useState } from 'react';
import { detectAnomalies, type PunchAnomaly } from '../../domain/rules';
import { JUSTIFICATION_REASONS, type Employee, type JustificationReason } from '../../domain/types';
import { useApp } from '../../store/appStore';
import { Button, Card, Field, inputCls, Modal, StatusBadge } from '../../components/ui/primitives';
import { formatDate, todayISO } from '../../lib/dates';

export function MissedPunchCard({ employee }: { employee: Employee }) {
  const attendance = useApp((s) => s.attendance);
  const justifications = useApp((s) => s.justifications);
  const plan = useApp((s) => s.shifts[employee.id]);
  const submit = useApp((s) => s.submitJustification);
  const anomalies = useMemo(() => detectAnomalies(employee.id, attendance, justifications, todayISO(), plan), [employee.id, attendance, justifications, plan]);
  const history = justifications.filter((j) => j.employeeId === employee.id && j.status !== 'In attesa').slice(0, 3);

  const [target, setTarget] = useState<PunchAnomaly | null>(null);
  const [reason, setReason] = useState<JustificationReason>(JUSTIFICATION_REASONS[0]);
  const [time, setTime] = useState('');
  const [notes, setNotes] = useState('');

  const open = (a: PunchAnomaly) => {
    setTarget(a);
    setReason(JUSTIFICATION_REASONS[0]);
    setTime(a.kind === 'Mancata Uscita' ? '14:00' : a.kind === 'Ritardo' ? (attendance[`${a.employeeId}|${a.date}`]?.turnstileIn ?? '06:00') : '06:00');
    setNotes('');
  };
  const [busy, setBusy] = useState(false);
  const send = async () => {
    if (!target || busy) return;
    setBusy(true);
    const ok = await submit({ employeeId: employee.id, date: target.date, anomaly: target.kind, reason, actualTime: time, notes });
    setBusy(false);
    if (ok) setTarget(null);
  };

  const open_ = anomalies.filter((a) => !a.justification);
  return (
    <Card
      title={<span className="flex items-center gap-2">Notifiche timbrature {open_.length > 0 && <span className="rounded-full bg-rose-600 px-2 text-xs text-white">{open_.length}</span>}</span>}
      subtitle="Anomalie rilevate dal doppio check tornello / totem e ritardi sull'inizio turno"
    >
      {anomalies.length === 0 ? (
        <p className="text-sm text-emerald-700 dark:text-emerald-400">✓ Nessuna anomalia di timbratura.</p>
      ) : (
        <ul className="space-y-2" data-testid="anomalies">
          {anomalies.map((a) => (
            <li key={a.key} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-rose-200 bg-rose-50 p-3 dark:border-rose-900 dark:bg-rose-950/40">
              <div className="min-w-0">
                <p className="text-sm font-semibold text-rose-800 dark:text-rose-300">⚠ {a.kind} — {formatDate(a.date)}</p>
                <p className="text-xs text-rose-700/80 dark:text-rose-300/80">{a.detail}</p>
              </div>
              {a.justification ? (
                <StatusBadge status={a.justification.status} />
              ) : (
                <Button size="sm" variant="danger" onClick={() => open(a)} data-testid="open-justification">Invia giustificativa</Button>
              )}
            </li>
          ))}
        </ul>
      )}
      {history.length > 0 && (
        <ul className="mt-3 space-y-1 text-xs text-slate-500">
          {history.map((j) => (
            <li key={j.id} className="flex items-center justify-between gap-2">
              <span>{formatDate(j.date)} · {j.anomaly} · {j.reason}</span>
              <StatusBadge status={j.status} />
            </li>
          ))}
        </ul>
      )}

      <Modal
        open={target !== null}
        title={`Giustificativa — ${target?.kind ?? ''}`}
        onClose={() => setTarget(null)}
        footer={
          <>
            <Button variant="secondary" onClick={() => setTarget(null)}>Annulla</Button>
            <Button onClick={send} disabled={busy} data-testid="send-justification">{busy ? 'Invio…' : 'Invia al capo'}</Button>
          </>
        }
      >
        {target && <p className="text-sm text-slate-600 dark:text-slate-400">{formatDate(target.date)} — {target.detail}</p>}
        <Field label="Motivazione">
          {(id) => (
            <select id={id} className={inputCls} value={reason} onChange={(e) => setReason(e.target.value as JustificationReason)}>
              {JUSTIFICATION_REASONS.map((r) => <option key={r}>{r}</option>)}
            </select>
          )}
        </Field>
        {target?.kind !== 'Ritardo' && (
          <Field label={target?.kind === 'Mancata Uscita' ? 'Orario effettivo di uscita' : 'Orario effettivo di ingresso'}>
            {(id) => <input id={id} type="time" required className={inputCls} value={time} onChange={(e) => setTime(e.target.value)} />}
          </Field>
        )}
        <Field label="Note">
          {(id) => <textarea id={id} rows={2} className={inputCls} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Es. tornello B fuori servizio, segnalato alla vigilanza" />}
        </Field>
      </Modal>
    </Card>
  );
}
