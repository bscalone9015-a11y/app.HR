// ---------------------------------------------------------------------------
// Simulatore turni (solo demo): fa "vivere" il reparto turno per turno e giorno per giorno.
// A ogni controllo genera le timbrature già avvenute (tornello, totem, uscita) dei lavoratori
// in turno, con qualche ritardo, totem mancante e assenza, in modo deterministico.
// Tocca solo le timbrature che ha creato lui: quelle reali o di prova restano come sono.
// ---------------------------------------------------------------------------
import { isAbsentStatus, shiftSlotsOf } from '../src/domain/rules';
import type { AttendanceRecord } from '../src/domain/types';
import { addDays, toISODate, weekDayOf } from '../src/lib/dates';
import { loadState, repo, transaction, type Db } from './db';

/** Il lavoratore demo timbra dall'app: il simulatore non lo tocca */
const MANUAL = new Set(['emp-89421']);
const DAYS_BACK = 6;
const INIT = '__init__';

/** Numero pseudo-casuale stabile in [0, 1) per una chiave */
const unit = (key: string, salt = 0) => {
  let h = 2166136261 ^ salt;
  for (let i = 0; i < key.length; i++) h = Math.imul(h ^ key.charCodeAt(i), 16777619);
  h = Math.imul(h ^ (h >>> 15), 2246822507);
  return ((h ^ (h >>> 13)) >>> 0) / 4294967296;
};
const at = (base: Date, minutes: number) => new Date(base.getTime() + minutes * 60_000);
const hhmm = (d: Date) => `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;

/** Aggiorna le timbrature simulate fino a `now`. Restituisce quante ne ha cambiate. */
export async function simulateShifts(db: Db, now: Date): Promise<number> {
  const today = toISODate(now);
  const data = await loadState(db);
  const owned = await repo.simulatedKeys(db);
  let changed = 0;
  await transaction(db, async () => {
    // primo avvio: le presenze di oggi ancora aperte (dati iniziali) le porta avanti il simulatore
    if (!owned.has(INIT)) {
      for (const r of Object.values(data.attendance))
        if (r.date === today && r.turnstileIn && !r.turnstileOut && !MANUAL.has(r.employeeId)) owned.add(`${r.employeeId}|${r.date}`);
      owned.add(INIT);
      for (const k of owned) await repo.addSimulatedKey(db, k);
    }
    for (let back = DAYS_BACK; back >= 0; back--) {
      const day = addDays(today, -back);
      const wd = weekDayOf(day);
      for (const slot of shiftSlotsOf(day)) {
        if (slot.start > now) continue;
        for (const e of data.employees) {
          if (MANUAL.has(e.id) || data.shifts[e.id]?.[wd] !== slot.code) continue;
          if (day === today && isAbsentStatus(e)) continue;
          if (data.requests.some((r) => r.employeeId === e.id && r.status === 'Approvato' && r.startDate <= day && r.endDate >= day)) continue;
          const key = `${e.id}|${day}`;
          const existing = data.attendance[key];
          if (existing && !owned.has(key)) continue;
          const r = unit(key);
          if (r < 0.04) continue; // assenza
          const inAt = at(slot.start, r < 0.11 ? 10 + Math.floor(unit(key, 1) * 36) : -2 - Math.floor(unit(key, 2) * 10)); // 7% in ritardo
          const totemAt = at(inAt, 5 + Math.floor(unit(key, 3) * 6));
          const outAt = at(slot.end, Math.floor(unit(key, 4) * 9));
          const missTotem = r >= 0.11 && r < 0.15;
          const next: AttendanceRecord = { ...(existing ?? { employeeId: e.id, date: day }) };
          if (!next.turnstileIn && inAt <= now) next.turnstileIn = hhmm(inAt);
          if (next.turnstileIn && !e.indirect && !missTotem && !next.totemIn && totemAt <= now) {
            next.totemIn = hhmm(totemAt);
            next.totemStation = e.station || data.departments.find((d) => d.id === e.department)?.stations[0];
          }
          if (next.turnstileIn && !next.turnstileOut && outAt <= now) next.turnstileOut = hhmm(outAt);
          if (!next.turnstileIn && !existing) continue;
          if (JSON.stringify(next) === JSON.stringify(existing)) continue;
          await repo.upsertAttendance(db, next);
          if (!owned.has(key)) {
            await repo.addSimulatedKey(db, key);
            owned.add(key);
          }
          changed++;
        }
      }
    }
  });
  return changed;
}
