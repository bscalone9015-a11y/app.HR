import type { HrKpis } from './rules';
import type { DepartmentId } from './types';

const CSV_HEADERS = [
  'Matricola',
  'Nome',
  'Reparto',
  'Mansione',
  'Ore Contrattuali',
  'Ore Malattia',
  'Incidenza Malattia %',
  'Altre Assenze (h)',
  'Tasso Assenteismo %',
  'Straordinari (h)',
];

const csvCell = (v: string | number): string => {
  const s = typeof v === 'number' ? v.toLocaleString('it-IT', { maximumFractionDigits: 2 }) : v;
  return /[;"\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

/** CSV con separatore ";" e BOM UTF-8 (compatibile con Excel in locale italiano) */
export const buildPayrollCsv = (kpis: HrKpis): string => {
  const lines = [CSV_HEADERS.join(';')];
  for (const r of kpis.rows)
    lines.push(
      [
        r.code,
        r.name,
        r.department,
        r.role,
        r.monthlyHours,
        r.sicknessHours,
        r.sicknessIncidence,
        r.otherAbsenceHours,
        r.absenteeismRate,
        r.overtimeHours,
      ]
        .map(csvCell)
        .join(';'),
    );
  lines.push('');
  lines.push(['TOTALE', '', '', '', kpis.contractualHours, '', kpis.sicknessIncidence, '', kpis.avgAbsenteeism, kpis.payableOvertime].map(csvCell).join(';'));
  return '﻿' + lines.join('\r\n');
};

export const buildPayrollJson = (kpis: HrKpis, filter: DepartmentId | 'ALL', generatedAt: string): string =>
  JSON.stringify(
    {
      generatedAt,
      scope: filter === 'ALL' ? 'Tutti i Reparti (Azienda)' : filter,
      kpi: {
        dipendenti: kpis.employees,
        tassoAssenteismoMedioPct: kpis.avgAbsenteeism,
        incidenzaMalattiePct: kpis.sicknessIncidence,
        oreStraordinariePagabili: kpis.payableOvertime,
        oreAssenzaTotali: kpis.totalAbsenceHours,
        oreContrattualiTotali: kpis.contractualHours,
      },
      lavoratori: kpis.rows,
    },
    null,
    2,
  );

export const downloadFile = (filename: string, content: string, mime: string): void => {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
};
