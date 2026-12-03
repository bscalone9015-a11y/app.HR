import { useEffect, useState } from 'react';
import type { Department } from '../../domain/types';
import { useApp } from '../../store/appStore';
import { Badge, Card, EmptyState, inputCls, TableWrap, td, th } from '../../components/ui/primitives';
import { formatDateTime } from '../../lib/dates';
import { QrBadge } from '../employee/QrBadge';

/** HR: postazione di gestione timbrature QR (tornello + totem) per il reparto selezionato */
export function ScanStationPanel({ department }: { department: Department }) {
  const employees = useApp((s) => s.employees);
  const scans = useApp((s) => s.scans);
  const roster = employees.filter((e) => e.department === department.id);
  const [employeeId, setEmployeeId] = useState(roster[0]?.id ?? '');
  useEffect(() => {
    if (!roster.some((e) => e.id === employeeId)) setEmployeeId(roster[0]?.id ?? '');
  }, [roster, employeeId]);

  const employee = roster.find((e) => e.id === employeeId);
  const ids = new Set(roster.map((e) => e.id));
  const nameOf = (id: string) => employees.find((e) => e.id === id)?.name ?? id;
  const deptScans = scans.filter((s) => ids.has(s.employeeId)).slice(0, 15);

  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
      <div className="space-y-3">
        <Card title="Gestione timbrature QR" subtitle="Registra il 1° check (tornello) e il 2° check (totem macchina) leggendo il badge del lavoratore">
          {roster.length === 0 ? (
            <EmptyState>Nessun lavoratore nel reparto.</EmptyState>
          ) : (
            <select aria-label="Lavoratore da timbrare" data-testid="scan-employee" className={inputCls} value={employeeId} onChange={(e) => setEmployeeId(e.target.value)}>
              {roster.map((e) => <option key={e.id} value={e.id}>{e.name} · {e.code} · {e.station}</option>)}
            </select>
          )}
        </Card>
        {employee && <QrBadge employee={employee} department={department} canSimulate />}
      </div>
      <Card title="Ultime scansioni del reparto" subtitle={`${deptScans.length} eventi recenti`}>
        {deptScans.length === 0 ? (
          <EmptyState>Nessuna scansione registrata.</EmptyState>
        ) : (
          <TableWrap>
            <thead><tr><th className={th}>Ora</th><th className={th}>Lavoratore</th><th className={th}>Lettore</th><th className={th}>Token</th></tr></thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800" data-testid="scan-log">
              {deptScans.map((s) => (
                <tr key={s.id}>
                  <td className={`${td} tabular-nums`}>{formatDateTime(s.at)}</td>
                  <td className={td}>{nameOf(s.employeeId)}</td>
                  <td className={td}><Badge tone={s.target === 'TORNELLO' ? 'blue' : 'green'}>{s.target === 'TORNELLO' ? 'Tornello' : `Totem ${s.station}`}</Badge></td>
                  <td className={`${td} font-mono text-xs`}>{s.token}</td>
                </tr>
              ))}
            </tbody>
          </TableWrap>
        )}
      </Card>
    </div>
  );
}
