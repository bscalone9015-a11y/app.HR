import { useState, type FormEvent } from 'react';
import { BALANCE_FOR_LEAVE } from '../../domain/constants';
import { leaveHours } from '../../domain/rules';
import { LEAVE_TYPES, type Employee, type LeaveType } from '../../domain/types';
import { useApp } from '../../store/appStore';
import { Button, Card, Field, inputCls } from '../../components/ui/primitives';
import { addDays, todayISO } from '../../lib/dates';

export function LeaveRequestForm({ employee }: { employee: Employee }) {
  const submitLeave = useApp((s) => s.submitLeave);
  const [type, setType] = useState<LeaveType>('Ferie');
  const [startDate, setStart] = useState(() => addDays(todayISO(), 1));
  const [endDate, setEnd] = useState(() => addDays(todayISO(), 1));
  const [notes, setNotes] = useState('');

  const hours = startDate && endDate && endDate >= startDate ? leaveHours(startDate, endDate) : 0;
  const balanceKey = BALANCE_FOR_LEAVE[type];

  const [busy, setBusy] = useState(false);
  const onSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    const ok = await submitLeave({ employeeId: employee.id, type, startDate, endDate, notes });
    setBusy(false);
    if (ok) setNotes('');
  };

  return (
    <Card title="Richiesta permessi & assenze" subtitle="Causali normative CCNL — soggette alla soglia di assenteismo del 10%">
      <form onSubmit={onSubmit} className="grid grid-cols-1 gap-3 sm:grid-cols-2" data-testid="leave-form">
        <div className="sm:col-span-2">
          <Field label="Causale">
            {(id) => (
              <select id={id} name="type" className={inputCls} value={type} onChange={(e) => setType(e.target.value as LeaveType)}>
                {LEAVE_TYPES.map((t) => <option key={t}>{t}</option>)}
              </select>
            )}
          </Field>
        </div>
        <Field label="Data inizio">
          {(id) => (
            <input id={id} name="startDate" type="date" required className={inputCls} value={startDate} onChange={(e) => {
              setStart(e.target.value);
              if (endDate < e.target.value) setEnd(e.target.value);
            }} />
          )}
        </Field>
        <Field label="Data fine">
          {(id) => <input id={id} name="endDate" type="date" required min={startDate} className={inputCls} value={endDate} onChange={(e) => setEnd(e.target.value)} />}
        </Field>
        <div className="sm:col-span-2">
          <Field label="Note / Protocollo">
            {(id) => <input id={id} name="notes" className={inputCls} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Es. protocollo certificato INPS, n. pratica" />}
          </Field>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2 sm:col-span-2">
          <p className="text-xs text-slate-500">
            {hours}h lavorative richieste
            {balanceKey && <> · saldo disponibile <strong>{employee.balances[balanceKey]}h</strong></>}
          </p>
          <Button type="submit" data-testid="submit-leave" disabled={busy}>{busy ? 'Invio…' : 'Invia richiesta'}</Button>
        </div>
      </form>
    </Card>
  );
}
