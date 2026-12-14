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
export const nextEmployeeCodeIn = async (db: Db) =>
  `EMP-${(await repo.employees(db)).reduce((m, e) => Math.max(m, Number(e.code.replace(/\D/g, '')) || 0), 89000) + 1}`;

/** Turno iniziale lun–ven: giornaliero per il caporeparto, Mattino per il capoturno (guida quella squadra) */
const leadPlan = (c: 'G' | 'M'): WeekPlan => ({ Lun: c, Mar: c, Mer: c, Gio: c, Ven: c, Sab: 'R', Dom: 'R' });

/**
 * Garantisce che un caporeparto/capoturno abbia la sua scheda lavoratore (indiretta) nel reparto
 * che gestisce, e la allinea a nome, contatti e reparto dell'account. Restituisce la scheda.
 */
export async function linkLeadEmployee(db: Db, user: UserRecord, at: string): Promise<Employee | undefined> {
  if (!isDeptLead(user.role) || !user.department) return undefined;
  const existing = user.employeeId ? await repo.employee(db, user.employeeId) : undefined;
  if (existing) {
    const next: Employee = {
      ...existing,
      name: user.displayName,
      department: user.department,
      // la mansione affidata dall'HR (es. "Capo reparto presse HF+taglio") resta; altrimenti segue il ruolo dell'account
      role: (Object.values(ROLE_LABEL) as string[]).includes(existing.role) ? ROLE_LABEL[user.role] : existing.role,
      station: '',
      indirect: true,
      phone: user.phone ?? existing.phone,
      email: user.email ?? existing.email,
    };
    if (JSON.stringify(next) !== JSON.stringify(existing)) {
      await repo.upsertEmployee(db, next);
      if (existing.department !== next.department) {
        await repo.moveEmployeeRequests(db, next.id, next.department);
        await repo.moveEmployeeJustifications(db, next.id, next.department);
      }
    }
    return next;
  }
  const code = await nextEmployeeCodeIn(db);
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
  await repo.upsertEmployee(db, employee);
  for (const [day, c] of Object.entries(leadPlan(user.role === 'CAPOTURNO' ? 'M' : 'G'))) if (c) await repo.setShift(db, employee.id, day as WeekDay, c);
  await repo.setUserEmployee(db, user.id, employee.id);
  return employee;
}

/** Collega una scheda lavoratore a tutti i capi che non ce l'hanno (avvio e aggiornamento dati) */
export async function linkAllLeads(db: Db, at: string): Promise<number> {
  let n = 0;
  for (const u of await repo.users(db)) {
    if (!isDeptLead(u.role)) continue;
    const before = u.employeeId;
    await linkLeadEmployee(db, u, at);
    if (!before) n++;
  }
  return n;
}
