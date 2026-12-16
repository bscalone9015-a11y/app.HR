import { useState } from 'react';
import { isViewer, type SessionUser } from '../../domain/permissions';
import type { Department, Employee } from '../../domain/types';
import { absentEmployeeIds, liveStationOf, maxAbsentFor } from '../../domain/rules';
import { useApp } from '../../store/appStore';
import { Badge, Button, Card, EmptyState, inputCls, StatusBadge, TableWrap, td, th } from '../../components/ui/primitives';
import { todayISO } from '../../lib/dates';
import { WorkerModal } from './WorkerModal';

export function RosterPanel({ department, user }: { department: Department; user: SessionUser }) {
  const employees = useApp((s) => s.employees);
  const requests = useApp((s) => s.requests);
  const attendance = useApp((s) => s.attendance);
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<Employee | null>(null);
  const [q, setQ] = useState('');

  const roster = employees.filter((e) => e.department === department.id);
  const today = todayISO();
  const absent = absentEmployeeIds(department.id, employees, requests, today);
  const filtered = roster.filter((e) => `${e.name} ${e.code} ${e.role} ${e.station}`.toLowerCase().includes(q.toLowerCase()));

  // manager: sola visione del listone (nessuna scheda da aprire, nessun nuovo lavoratore)
  const readOnly = isViewer(user.role);
  const openNew = () => { setEditing(null); setModalOpen(true); };
  const openEdit = (e: Employee) => { setEditing(e); setModalOpen(true); };

  return (
    <Card
      title={`Listone reparto — ${department.id}`}
      subtitle={`${roster.length} operatori · max ${maxAbsentFor(roster.length)} assenti al giorno · oggi ${absent.size} assenti`}
      actions={readOnly ? <Badge tone="amber">Sola visione</Badge> : <Button onClick={openNew} data-testid="add-worker">+ Nuovo lavoratore</Button>}
    >
      <p className="mb-2 text-xs text-slate-500">Tocca il nome di un lavoratore per aprire la sua scheda con dati personali e contatti.</p>
      <input className={`${inputCls} mb-3 sm:max-w-xs`} placeholder="Cerca nome, matricola, postazione…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Cerca lavoratore" />
      {filtered.length === 0 ? (
        <EmptyState>Nessun lavoratore trovato.</EmptyState>
      ) : (
        <TableWrap>
          <thead><tr><th className={th}>Matricola</th><th className={th}>Nome</th><th className={th}>Contatti</th><th className={th}>Mansione</th><th className={th}>Abilitazioni</th><th className={th}>Stato</th></tr></thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800" data-testid="roster">
            {filtered.map((e) => (
              <tr key={e.id}>
                <td className={`${td} font-mono text-xs`}>{e.code}</td>
                <td className={`${td} font-medium`}>
                  {readOnly ? <span className="font-medium">{e.name}</span> : <button type="button" data-testid={`worker-${e.id}`} onClick={() => openEdit(e)} className="font-medium text-brand-700 underline decoration-brand-300 underline-offset-2 hover:decoration-brand-700 dark:text-sky-300">{e.name}</button>}
                  {e.indirect && <Badge tone="violet" className="ml-2">Indiretto · solo tornello</Badge>}
                  {absent.has(e.id) && e.status !== 'Malattia' && e.status !== 'Assente / Permesso' && <Badge tone="amber" className="ml-2">assenza prog.</Badge>}
                  <LiveMachine station={liveStationOf(e.id, attendance, today)} last={e.station} />
                </td>
                <td className={`${td} text-xs`}>
                  {e.phone && <a className="block text-brand-700 hover:underline dark:text-sky-300" href={`tel:${e.phone}`}>{e.phone}</a>}
                  {e.email && <a className="block text-brand-700 hover:underline dark:text-sky-300" href={`mailto:${e.email}`}>{e.email}</a>}
                  {!e.onboardedAt && <Badge tone="amber">questionario da compilare</Badge>}
                </td>
                <td className={td}>{e.role}</td>
                <td className={td}><div className="flex max-w-[260px] flex-wrap gap-1">{e.certs.map((c) => <Badge key={c} tone="blue">{c}</Badge>)}</div></td>
                <td className={td}><StatusBadge status={e.status} /></td>
              </tr>
            ))}
          </tbody>
        </TableWrap>
      )}
      <WorkerModal open={modalOpen} onClose={() => setModalOpen(false)} department={department} editing={editing} user={user} />
    </Card>
  );
}

/** Sotto il nome: la macchina su cui l'operatore lavora adesso (dal QR del totem) */
function LiveMachine({ station, last }: { station?: { station: string; since: string }; last: string }) {
  return station ? (
    <span className="mt-0.5 flex items-center gap-1.5 text-xs font-normal text-emerald-700 dark:text-emerald-400" data-testid="live-machine">
      <span aria-hidden className="h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-500" />
      in macchina <span className="font-mono">{station.station}</span> dalle {station.since}
    </span>
  ) : (
    <span className="mt-0.5 block text-xs font-normal text-slate-500" data-testid="live-machine">
      non in macchina{last ? ` · ultima ${last}` : ' · nessun QR al totem'}
    </span>
  );
}
