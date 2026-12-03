import { describe, expect, it } from 'vitest';
import { buildSeed } from './seed';
import {
  checkAbsenceThreshold,
  computeHrKpis,
  departmentAbsenteeism,
  detectAnomalies,
  detectOvertime,
  leaveHours,
} from './rules';
import { buildPayrollCsv, buildPayrollJson } from './export';
import type { LeaveRequest } from './types';

const TODAY = '2026-12-01'; // martedì

const req = (employeeId: string, department: LeaveRequest['department'], status: LeaveRequest['status'], endDate = '2026-12-10'): LeaveRequest => ({
  id: `r-${employeeId}-${status}`,
  employeeId,
  department,
  type: 'Ferie',
  startDate: '2026-12-09',
  endDate,
  notes: '',
  status,
  createdAt: TODAY,
  hours: 0,
});

describe('regola assenteismo 10%', () => {
  const seed = buildSeed(TODAY);
  const dept = (id: string) => seed.departments.find((d) => d.id === id)!;
  const emp = (code: string) => seed.employees.find((e) => e.code === code)!;

  it('calcola la percentuale su forza lavoro totale (Qualità: 1 malattia / 10)', () => {
    const snap = departmentAbsenteeism(dept("QUALITA'"), seed.employees, seed.requests, TODAY);
    expect(snap.absent).toBe(1);
    expect(snap.total).toBe(10);
    expect(snap.percent).toBeCloseTo(10);
  });

  it('consente una richiesta che porta il reparto esattamente al 10%', () => {
    // Presse: 1 in attesa su 20 → +1 = 10%
    const check = checkAbsenceThreshold(emp('EMP-89421'), dept('PRESSE HF+TAGLIO'), seed.employees, seed.requests, TODAY);
    expect(check.allowed).toBe(true);
    expect(check.projectedPercent).toBeCloseTo(10);
  });

  it('rifiuta automaticamente oltre il 10% e motiva il blocco', () => {
    const check = checkAbsenceThreshold(emp('EMP-89441'), dept("QUALITA'"), seed.employees, seed.requests, TODAY);
    expect(check.allowed).toBe(false);
    expect(check.projectedPercent).toBeCloseTo(20);
    expect(check.reason).toMatch(/soglia massima del 10%/);
  });

  it('non conta due volte un lavoratore già assente', () => {
    const check = checkAbsenceThreshold(emp('EMP-89443'), dept("QUALITA'"), seed.employees, seed.requests, TODAY);
    expect(check.allowed).toBe(true);
  });

  it('ignora richieste rifiutate e assenze già concluse', () => {
    const requests = [
      req('emp-89441', "QUALITA'", 'Rifiutato'),
      req('emp-89442', "QUALITA'", 'Rifiutato (Auto 10%)'),
      req('emp-89442', "QUALITA'", 'Approvato', '2026-11-20'),
    ];
    const snap = departmentAbsenteeism(dept("QUALITA'"), seed.employees, requests, TODAY);
    expect(snap.absent).toBe(1); // solo la malattia in corso
  });

  it('conta le richieste in attesa come assenze attive', () => {
    const snap = departmentAbsenteeism(dept("QUALITA'"), seed.employees, [req('emp-89441', "QUALITA'", 'In attesa')], TODAY);
    expect(snap.absent).toBe(2);
    expect(snap.level).toBe('critical');
  });
});

describe('ore e anomalie', () => {
  it('conta solo i giorni lavorativi', () => {
    expect(leaveHours('2026-12-04', '2026-12-07')).toBe(16); // ven + lun
    expect(leaveHours('2026-12-05', '2026-12-06')).toBe(0); // weekend
  });

  it('rileva la mancata uscita del lavoratore demo', () => {
    const seed = buildSeed(TODAY);
    const a = detectAnomalies('emp-89421', seed.attendance, [], TODAY);
    expect(a.some((x) => x.kind === 'Mancata Uscita')).toBe(true);
  });

  it('rileva straordinari oltre tolleranza', () => {
    const seed = buildSeed(TODAY);
    const ot = detectOvertime(seed.employees, seed.attendance, seed.shifts, {});
    expect(ot.length).toBeGreaterThan(0);
    expect(ot.every((o) => o.extraHours > 0 && o.status === 'In attesa')).toBe(true);
  });
});

describe('KPI HR ed export', () => {
  const seed = buildSeed(TODAY);
  it('calcola KPI coerenti', () => {
    const k = computeHrKpis(seed.employees, 'ALL');
    const sick = seed.employees.reduce((s, e) => s + e.sicknessHours, 0);
    const contr = seed.employees.reduce((s, e) => s + e.monthlyHours, 0);
    expect(k.employees).toBe(seed.employees.length);
    expect(k.sicknessIncidence).toBeCloseTo(Math.round((sick / contr) * 1000) / 10);
    expect(computeHrKpis(seed.employees, 'OFFICE').rows.every((r) => r.department === 'OFFICE')).toBe(true);
  });

  it('genera CSV e JSON validi', () => {
    const k = computeHrKpis(seed.employees, 'MANUTENZIONE');
    const csv = buildPayrollCsv(k);
    expect(csv.split('\r\n')[0]).toContain('Matricola;Nome;Reparto');
    expect(csv).toContain('EMP-89451');
    const json = JSON.parse(buildPayrollJson(k, 'MANUTENZIONE', TODAY));
    expect(json.lavoratori).toHaveLength(k.rows.length);
    expect(json.scope).toBe('MANUTENZIONE');
  });
});
