import { WEEK_DAYS, type WeekDay } from '../domain/types';

const pad = (n: number) => String(n).padStart(2, '0');

export const toISODate = (d: Date): string => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

export const todayISO = (): string => toISODate(new Date());

export const addDays = (iso: string, days: number): string => {
  const d = parseISO(iso);
  d.setDate(d.getDate() + days);
  return toISODate(d);
};

/** Stesso giorno del mese spostato di n mesi (il giorno viene limitato alla fine del mese) */
export const addMonths = (iso: string, months: number): string => {
  const [y, m, d] = iso.split('-').map(Number);
  const target = new Date(y ?? 1970, (m ?? 1) - 1 + months, 1);
  const last = new Date(target.getFullYear(), target.getMonth() + 1, 0).getDate();
  target.setDate(Math.min(d ?? 1, last));
  return toISODate(target);
};

export const parseISO = (iso: string): Date => {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y ?? 1970, (m ?? 1) - 1, d ?? 1);
};

export const nowHHMM = (d: Date = new Date()): string => `${pad(d.getHours())}:${pad(d.getMinutes())}`;

export const hhmmToMinutes = (t: string): number => {
  const [h, m] = t.split(':').map(Number);
  return (h ?? 0) * 60 + (m ?? 0);
};

/** Giorno della settimana italiano (Lun..Dom) per una data ISO */
export const weekDayOf = (iso: string): WeekDay => {
  const js = parseISO(iso).getDay(); // 0 = domenica
  return WEEK_DAYS[(js + 6) % 7] as WeekDay;
};

/** Giorni lavorativi (lun-ven) compresi nell'intervallo, estremi inclusi */
export const workingDaysBetween = (startISO: string, endISO: string): number => {
  if (endISO < startISO) return 0;
  let count = 0;
  for (let cur = startISO; cur <= endISO; cur = addDays(cur, 1)) {
    const wd = weekDayOf(cur);
    if (wd !== 'Sab' && wd !== 'Dom') count++;
  }
  return count;
};

export const rangesOverlap = (aStart: string, aEnd: string, bStart: string, bEnd: string): boolean =>
  aStart <= bEnd && bStart <= aEnd;

export const formatDate = (iso: string): string => {
  const d = parseISO(iso);
  return d.toLocaleDateString('it-IT', { day: '2-digit', month: 'short', year: 'numeric' });
};

export const formatDateTime = (isoDateTime: string): string =>
  new Date(isoDateTime).toLocaleString('it-IT', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });

export const uid = (prefix: string): string =>
  `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
