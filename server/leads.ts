// ---------------------------------------------------------------------------
// Caporeparto e capoturno sono anche lavoratori del reparto: hanno una scheda nel listone
// (codice dipendente, turni, ferie, timbrature) marcata "indiretto produttivo".
// Timbrano solo al tornello: nessun 2° check al totem macchina.
// ---------------------------------------------------------------------------
import { isDeptLead, ROLE_LABEL } from '../src/domain/permissions';
import type { Employee, WeekDay, WeekPlan } from '../src/domain/types';
import { repo, type Db, type UserRecord } from './db';

/** Campi di busta paga iniziali (poi modificabili solo da HR) */
export const PAYROLL_DEFAULTS = {
  monthlyHours: 168,
  sicknessHours: 0,
  otherAbsenceHours: 0,
  overtimeHours: 0,
  balances: { vacationHours: 160, rolHours: 72, law104Hours: 0 },
};

/** Prima matricola libera (EMP-numero successivo al più alto) */
export const nextEmployeeCodeIn = (db: Db) =>
  `EMP-${repo.employees(db).reduce((m, e) => Math.max(m, Number(e.code.replace(/\D/g, '')) || 0), 89000) + 1}`;

/** Turno iniziale lun–ven: giornaliero per il caporeparto, Mattino per il capoturno (guida quella squadra) */
const leadPlan = (c: 'G' | 'M'): WeekPlan => ({ Lun: c, Mar: c, Mer: c, Gio: c, Ven: c, Sab: 'R', Dom: 'R' });

/**
 * Garantisce che un caporeparto/capoturno abbia la sua scheda lavoratore (indiretta) nel reparto
 * che gestisce, e la allinea a nome, contatti e reparto dell'account. Restituisce la scheda.
 */
export function linkLeadEmployee(db: Db, user: UserRecord, at: string): Employee | undefined {
  if (!isDeptLead(user.role) || !user.department) return undefined;
  const existing = user.employeeId ? repo.employee(db, user.employeeId) : undefined;
  if (existing) {
    const next: Employee = {
      ...existing,
      name: user.displayName,
      department: user.department,
      role: ROLE_LABEL[user.role],
      station: '',
      indirect: true,
      phone: user.phone ?? existing.phone,
      email: user.email ?? existing.email,
    };
    if (JSON.stringify(next) !== JSON.stringify(existing)) {
      repo.upsertEmployee(db, next);
      if (existing.department !== next.department) {
        repo.moveEmployeeRequests(db, next.id, next.department);
        repo.moveEmployeeJustifications(db, next.id, next.department);
      }
    }
    return next;
  }
  const code = nextEmployeeCodeIn(db);
  const employee: Employee = {
    id: code.toLowerCase(),
    code,
    name: user.displayName,
    department: user.department,
    role: ROLE_LABEL[user.role],
    station: '',
    certs: ['Preposto'],
    status: 'In Servizio',
    ...PAYROLL_DEFAULTS,
    phone: user.phone,
    email: user.email,
    onboardedAt: user.onboardedAt ?? at,
    indirect: true,
  };
  repo.upsertEmployee(db, employee);
  for (const [day, c] of Object.entries(leadPlan(user.role === 'CAPOTURNO' ? 'M' : 'G'))) if (c) repo.setShift(db, employee.id, day as WeekDay, c);
  repo.setUserEmployee(db, user.id, employee.id);
  return employee;
}

/** Collega una scheda lavoratore a tutti i capi che non ce l'hanno (avvio e aggiornamento dati) */
export function linkAllLeads(db: Db, at: string): number {
  let n = 0;
  for (const u of repo.users(db)) {
    if (!isDeptLead(u.role)) continue;
    const before = u.employeeId;
    linkLeadEmployee(db, u, at);
    if (!before) n++;
  }
  return n;
}
