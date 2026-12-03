import { useEffect, useMemo, useState } from 'react';
import { api, ApiError } from '../../api/client';
import { downloadBlob } from '../../lib/download';
import { computeHrKpis, departmentAbsenteeism } from '../../domain/rules';
import { DEPARTMENT_IDS, type DepartmentId } from '../../domain/types';
import { useApp } from '../../store/appStore';
import { toast } from '../../store/toastStore';
import { Button, Card, cx, EmptyState, inputCls, StatTile, TableWrap, td, th } from '../../components/ui/primitives';
import { todayISO } from '../../lib/dates';
import { ABSENCE_THRESHOLD } from '../../domain/constants';

const fmt = (n: number, d = 1) => n.toLocaleString('it-IT', { maximumFractionDigits: d });

export function HrPayrollPanel({ deptId }: { deptId: DepartmentId }) {
  const employees = useApp((s) => s.employees);
  const departments = useApp((s) => s.departments);
  const requests = useApp((s) => s.requests);
  const [filter, setFilter] = useState<DepartmentId | 'ALL'>(deptId);
  useEffect(() => setFilter(deptId), [deptId]);

  const kpis = useMemo(() => computeHrKpis(employees, filter), [employees, filter]);
  const liveHeadcount = useMemo(() => {
    const ds = filter === 'ALL' ? departments : departments.filter((d) => d.id === filter);
    const snaps = ds.map((d) => departmentAbsenteeism(d, employees, requests, todayISO()));
    const absent = snaps.reduce((s, x) => s + x.absent, 0);
    const total = snaps.reduce((s, x) => s + x.total, 0);
    return total ? (absent / total) * 100 : 0;
  }, [filter, departments, employees, requests]);

  // L'export è generato dal server sui dati del database
  const exportFile = async (format: 'csv' | 'json') => {
    const filename = format === 'csv' ? 'buste_paga_kpi_hr.csv' : 'estrazione_dati_hr_paghe.json';
    try {
      downloadBlob(filename, await api.exportPayroll(format, filter));
      toast.success(`Export ${format.toUpperCase()} completato`, filename);
    } catch (err) {
      const n = err instanceof ApiError ? err.notice : { title: 'Export non riuscito', message: undefined };
      toast.error(n.title, n.message);
    }
  };
  const exportCsv = () => void exportFile('csv');
  const exportJson = () => void exportFile('json');

  return (
    <div className="space-y-4">
      <Card
        title="HR Dept & Paghe KPI"
        subtitle="Calcolo live sui dati del listone, delle approvazioni e degli straordinari"
        actions={
          <>
            <select className={`${inputCls} w-auto`} value={filter} onChange={(e) => setFilter(e.target.value as DepartmentId | 'ALL')} aria-label="Filtro reparto HR" data-testid="hr-filter">
              <option value="ALL">Tutti i Reparti (Azienda)</option>
              {DEPARTMENT_IDS.map((d) => <option key={d} value={d}>{d}</option>)}
            </select>
            <Button variant="secondary" onClick={exportCsv} disabled={!kpis.rows.length} data-testid="export-csv">⬇ CSV</Button>
            <Button variant="secondary" onClick={exportJson} disabled={!kpis.rows.length} data-testid="export-json">⬇ JSON</Button>
          </>
        }
      >
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4" data-testid="hr-kpis">
          <StatTile label="Tasso assenteismo medio" value={`${fmt(kpis.avgAbsenteeism)}%`} hint={`Presenze live: ${fmt(liveHeadcount)}% assenti (soglia ${ABSENCE_THRESHOLD}%)`} tone={kpis.avgAbsenteeism > ABSENCE_THRESHOLD ? 'critical' : undefined} />
          <StatTile label="Incidenza malattie" value={`${fmt(kpis.sicknessIncidence)}%`} hint="Ore malattia / ore contrattuali" />
          <StatTile label="Ore straordinarie pagabili" value={`${fmt(kpis.payableOvertime, 2)} h`} hint="Inclusi straordinari approvati" />
          <StatTile label="Ore assenza totali" value={`${fmt(kpis.totalAbsenceHours, 0)} h`} hint={`su ${fmt(kpis.contractualHours, 0)} h contrattuali · ${kpis.employees} lavoratori`} />
        </div>
      </Card>

      <Card title="Dettaglio busta paga per lavoratore">
        {kpis.rows.length === 0 ? (
          <EmptyState>Nessun lavoratore nel filtro selezionato.</EmptyState>
        ) : (
          <TableWrap>
            <thead>
              <tr>
                <th className={th}>Lavoratore</th>
                {filter === 'ALL' && <th className={th}>Reparto</th>}
                <th className={`${th} text-right`}>Ore contr.</th>
                <th className={`${th} text-right`}>Ore malattia</th>
                <th className={`${th} text-right`}>Incid. malattia</th>
                <th className={`${th} text-right`}>Altre assenze (h)</th>
                <th className={`${th} text-right`}>Assenteismo ind.</th>
                <th className={`${th} text-right`}>Straordinari (h)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 tabular-nums dark:divide-slate-800" data-testid="payroll-rows">
              {kpis.rows.map((r) => (
                <tr key={r.id}>
                  <td className={td}><p className="font-medium">{r.name}</p><p className="font-mono text-xs text-slate-500">{r.code} · {r.role}</p></td>
                  {filter === 'ALL' && <td className={`${td} text-xs`}>{r.department}</td>}
                  <td className={`${td} text-right`}>{r.monthlyHours}</td>
                  <td className={`${td} text-right`}>{r.sicknessHours}</td>
                  <td className={`${td} text-right`}>{fmt(r.sicknessIncidence)}%</td>
                  <td className={`${td} text-right`}>{r.otherAbsenceHours}</td>
                  <td className={cx(td, 'text-right font-medium', r.absenteeismRate > ABSENCE_THRESHOLD && 'text-rose-600')}>{fmt(r.absenteeismRate)}%</td>
                  <td className={`${td} text-right`}>{fmt(r.overtimeHours, 2)}</td>
                </tr>
              ))}
            </tbody>
          </TableWrap>
        )}
      </Card>
    </div>
  );
}
