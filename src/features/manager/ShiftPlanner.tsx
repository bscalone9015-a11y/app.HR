import { useState } from 'react';
import { SHIFT_STYLE, SHIFTS } from '../../domain/constants';
import { SHIFT_CODES, WEEK_DAYS, type DepartmentId, type ShiftCode, type WeekDay } from '../../domain/types';
import { useApp } from '../../store/appStore';
import { useActorRights } from '../../components/WorkerBox';
import { Badge, Button, Card, cx, EmptyState, Field, inputCls, Modal, TableWrap, td, th } from '../../components/ui/primitives';

interface Slot { employeeId: string; day: WeekDay; code: ShiftCode }

export function ShiftPlanner({ deptId }: { deptId: DepartmentId }) {
  const employees = useApp((s) => s.employees);
  const shifts = useApp((s) => s.shifts);
  const setShift = useApp((s) => s.setShift);
  const roster = employees.filter((e) => e.department === deptId);
  const [slot, setSlot] = useState<Slot | null>(null);

  // manager: vedono i turni ma non li modificano
  const { readOnly } = useActorRights();
  const open = (employeeId: string, day: WeekDay) => !readOnly && setSlot({ employeeId, day, code: shifts[employeeId]?.[day] ?? 'R' });
  const save = () => {
    if (!slot) return;
    setShift(slot.employeeId, slot.day, slot.code);
    setSlot(null);
  };

  return (
    <Card
      title="Pianificazione turni settimanale"
      subtitle={readOnly ? 'Sola visione' : 'Clicca una cella per assegnare o modificare il turno'}
      actions={readOnly ? <Badge tone="amber">Sola visione</Badge> : <Button size="sm" onClick={() => roster[0] && open(roster[0].id, 'Lun')} disabled={!roster.length}>+ Assegna turno</Button>}
    >
      {roster.length === 0 ? (
        <EmptyState>Nessun lavoratore nel reparto.</EmptyState>
      ) : (
        <TableWrap>
          <thead><tr><th className={th}>Lavoratore</th>{WEEK_DAYS.map((d) => <th key={d} className={`${th} text-center`}>{d}</th>)}<th className={`${th} text-right`}>Ore</th></tr></thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800" data-testid="shift-matrix">
            {roster.map((e) => {
              const plan = shifts[e.id] ?? {};
              const hours = WEEK_DAYS.reduce((h, d) => h + (plan[d] && SHIFTS[plan[d] as ShiftCode].working ? 8 : 0), 0);
              return (
                <tr key={e.id}>
                  <td className={td}><p className="font-medium">{e.name}</p><p className="font-mono text-xs text-slate-500">{e.station}</p></td>
                  {WEEK_DAYS.map((d) => {
                    const code = plan[d];
                    return (
                      <td key={d} className="px-1 py-1.5 text-center">
                        <button type="button" disabled={readOnly} onClick={() => open(e.id, d)} aria-label={`${e.name} ${d}: ${code ? SHIFTS[code].label : 'non assegnato'}`} className={cx('h-9 w-10 rounded-lg text-sm font-bold ring-1 ring-inset transition hover:scale-105', code ? SHIFT_STYLE[code] : 'bg-white text-slate-300 ring-dashed ring-slate-300')}>
                          {code ?? '+'}
                        </button>
                      </td>
                    );
                  })}
                  <td className={`${td} text-right tabular-nums`}>{hours}h</td>
                </tr>
              );
            })}
          </tbody>
        </TableWrap>
      )}
      <div className="mt-3 flex flex-wrap gap-2 text-xs">
        {SHIFT_CODES.map((c) => (
          <span key={c} className={cx('rounded-md px-2 py-0.5 ring-1 ring-inset', SHIFT_STYLE[c])}>
            <b>{c}</b> {SHIFTS[c].label}{SHIFTS[c].start ? ` ${SHIFTS[c].start}–${SHIFTS[c].end}` : ''}
          </span>
        ))}
      </div>

      <Modal open={slot !== null} onClose={() => setSlot(null)} title="Assegna turno" footer={<><Button variant="secondary" onClick={() => setSlot(null)}>Annulla</Button><Button onClick={save} data-testid="save-shift">Salva turno</Button></>}>
        {slot && (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label="Dipendente">
              {(id) => (
                <select id={id} className={inputCls} value={slot.employeeId} onChange={(e) => setSlot({ ...slot, employeeId: e.target.value, code: shifts[e.target.value]?.[slot.day] ?? 'R' })}>
                  {roster.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}
                </select>
              )}
            </Field>
            <Field label="Giorno">
              {(id) => (
                <select id={id} className={inputCls} value={slot.day} onChange={(e) => { const day = e.target.value as WeekDay; setSlot({ ...slot, day, code: shifts[slot.employeeId]?.[day] ?? 'R' }); }}>
                  {WEEK_DAYS.map((d) => <option key={d}>{d}</option>)}
                </select>
              )}
            </Field>
            <div className="sm:col-span-2">
              <p className="mb-1 text-xs font-medium text-slate-600">Fascia oraria / tipologia</p>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                {SHIFT_CODES.map((c) => (
                  <button key={c} type="button" aria-pressed={slot.code === c} onClick={() => setSlot({ ...slot, code: c })} className={cx('rounded-xl p-2 text-left text-sm ring-1 ring-inset', SHIFT_STYLE[c], slot.code === c && 'outline outline-2 outline-offset-1 outline-brand-500')}>
                    <b>{c}</b> · {SHIFTS[c].label}
                    <span className="block text-xs opacity-80">{SHIFTS[c].start ? `${SHIFTS[c].start}–${SHIFTS[c].end}` : 'non lavorativo'}</span>
                  </button>
                ))}
              </div>
            </div>
          </div>
        )}
      </Modal>
    </Card>
  );
}
