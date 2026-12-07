import { useState } from 'react';
import { SHIFTS } from '../../domain/constants';
import type { DepartmentId } from '../../domain/types';
import { useApp } from '../../store/appStore';
import { Badge, Card, EmptyState, inputCls, TableWrap, td, th } from '../../components/ui/primitives';
import { addDays, todayISO, weekDayOf } from '../../lib/dates';

export function DoubleCheckPanel({ deptId }: { deptId: DepartmentId }) {
  const employees = useApp((s) => s.employees);
  const attendance = useApp((s) => s.attendance);
  const shifts = useApp((s) => s.shifts);
  const [date, setDate] = useState(todayISO);
  const roster = employees.filter((e) => e.department === deptId);
  const wd = weekDayOf(date);

  const outcome = (has: boolean, working: boolean) =>
    has ? <Badge tone="green">✓ OK</Badge> : working ? <Badge tone="red">✕ Mancante</Badge> : <Badge>— N/D</Badge>;

  return (
    <Card
      title="Doppio check presenze & abilitazioni"
      subtitle="1° check tornello ingresso · 2° check totem macchina"
      actions={
        <div className="flex items-center gap-1">
          <button type="button" className="rounded-lg px-2 py-1 text-sm hover:bg-slate-100 dark:hover:bg-slate-800" aria-label="Giorno precedente" onClick={() => setDate((d) => addDays(d, -1))}>‹</button>
          <input type="date" className={`${inputCls} w-auto`} value={date} onChange={(e) => e.target.value && setDate(e.target.value)} aria-label="Data" />
          <button type="button" className="rounded-lg px-2 py-1 text-sm hover:bg-slate-100 dark:hover:bg-slate-800" aria-label="Giorno successivo" onClick={() => setDate((d) => addDays(d, 1))}>›</button>
        </div>
      }
    >
      {roster.length === 0 ? (
        <EmptyState>Nessun lavoratore nel reparto.</EmptyState>
      ) : (
        <TableWrap>
          <thead><tr><th className={th}>Lavoratore</th><th className={th}>Mansione</th><th className={th}>Turno</th><th className={th}>Tornello</th><th className={th}>Totem macchina</th><th className={th}>Esito</th><th className={th}>Abilitazioni</th></tr></thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800" data-testid="double-check">
            {roster.map((e) => {
              const rec = attendance[`${e.id}|${date}`];
              const code = shifts[e.id]?.[wd];
              const working = Boolean(code && SHIFTS[code].working) && e.status !== 'Malattia' && e.status !== 'Assente / Permesso';
              // indiretti produttivi: basta il tornello, nessun check in macchina
              const both = e.indirect ? Boolean(rec?.turnstileIn) : Boolean(rec?.turnstileIn && rec?.totemIn);
              const one = Boolean(rec?.turnstileIn || rec?.totemIn);
              return (
                <tr key={e.id}>
                  <td className={td}><p className="font-medium">{e.name}</p><p className="font-mono text-xs text-slate-500">{e.code}</p></td>
                  <td className={td}><p>{e.role}</p><p className="text-xs text-slate-500">{e.department}</p></td>
                  <td className={td}>{code ? `${code} · ${SHIFTS[code].label}` : '—'}</td>
                  <td className={td}><div className="flex items-center gap-2">{outcome(Boolean(rec?.turnstileIn), working)}<span className="font-mono text-xs">{rec?.turnstileIn ?? ''}{rec?.turnstileOut ? ` → ${rec.turnstileOut}` : ''}</span></div></td>
                  <td className={td}>{e.indirect ? <Badge>Non richiesto · indiretto</Badge> : <div className="flex items-center gap-2">{outcome(Boolean(rec?.totemIn), working)}<span className="font-mono text-xs">{rec?.totemIn ? `${rec.totemIn} · ${rec.totemStation ?? ''}` : ''}</span></div>}</td>
                  <td className={td}>
                    {both ? <Badge tone="green">{e.indirect ? 'Tornello OK' : 'Doppio check OK'}</Badge> : one ? <Badge tone="amber">⚠ Incompleto</Badge> : working ? <Badge tone="red">Assente non giustif.</Badge> : <Badge>{e.status === 'In Servizio' || e.status === 'In Turno' ? 'Non in turno' : e.status}</Badge>}
                    {rec?.justified && <Badge tone="violet" className="ml-1">Sanata</Badge>}
                  </td>
                  <td className={td}><div className="flex max-w-[240px] flex-wrap gap-1">{e.certs.length ? e.certs.map((c) => <Badge key={c} tone="blue">{c}</Badge>) : <span className="text-xs text-slate-400">—</span>}</div></td>
                </tr>
              );
            })}
          </tbody>
        </TableWrap>
      )}
    </Card>
  );
}
