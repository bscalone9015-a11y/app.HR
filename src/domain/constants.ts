import type { LeaveType, ShiftCode, ShiftDef } from './types';

/** Soglia massima di assenteismo per reparto (%) */
export const ABSENCE_THRESHOLD = 10;
/** Preavviso minimo (ore) tra la richiesta e l'inizio del turno del primo giorno di assenza */
export const NOTICE_HOURS = 48;
/** Promemoria turno: minuti prima dell'inizio (solo lun–ven) */
export const REMINDER_MINUTES = 10;
/** Sotto questo numero di operatori è sempre ammesso 1 assente */
export const SMALL_DEPARTMENT = 10;
/** Causali non programmabili, escluse dalla regola del preavviso */
export const NOTICE_EXEMPT: LeaveType[] = ['Malattia'];
/** Ore lavorative standard per giornata */
export const HOURS_PER_DAY = 8;
/** Minuti di tolleranza oltre fine turno prima di rilevare uno straordinario */
export const OVERTIME_TOLERANCE_MIN = 15;
/** Refresh del token QR (secondi) */
export const QR_REFRESH_SECONDS = 30;

/** Minuti di tolleranza sull'inizio turno prima di segnalare un ritardo */
export const LATE_TOLERANCE_MIN = 5;

export const SHIFTS: Record<ShiftCode, ShiftDef> = {
  M: { code: 'M', label: 'Mattino', start: '06:00', end: '14:00', working: true },
  P: { code: 'P', label: 'Pomeriggio', start: '14:00', end: '22:00', working: true },
  N: { code: 'N', label: 'Notte', start: '22:00', end: '06:00', working: true },
  G: { code: 'G', label: 'Giornaliero', start: '08:00', end: '17:00', working: true },
  R: { code: 'R', label: 'Riposo', working: false },
  F: { code: 'F', label: 'Ferie / Assenza', working: false },
};

export const SHIFT_STYLE: Record<ShiftCode, string> = {
  M: 'bg-sky-100 text-sky-800 ring-sky-200 dark:bg-sky-900/40 dark:text-sky-200 dark:ring-sky-800',
  P: 'bg-amber-100 text-amber-800 ring-amber-200 dark:bg-amber-900/40 dark:text-amber-200 dark:ring-amber-800',
  N: 'bg-indigo-100 text-indigo-800 ring-indigo-200 dark:bg-indigo-900/40 dark:text-indigo-200 dark:ring-indigo-800',
  G: 'bg-emerald-100 text-emerald-800 ring-emerald-200 dark:bg-emerald-900/40 dark:text-emerald-200 dark:ring-emerald-800',
  R: 'bg-slate-100 text-slate-500 ring-slate-200 dark:bg-slate-800 dark:text-slate-400 dark:ring-slate-700',
  F: 'bg-rose-100 text-rose-700 ring-rose-200 dark:bg-rose-900/40 dark:text-rose-200 dark:ring-rose-800',
};

export const CERTIFICATIONS = [
  'Antincendio',
  'Primo Soccorso',
  'Carrellista',
  'PES/PAV',
  'Lavori Quota',
  'Gruista',
  'Saldatore EN 9606',
  'Preposto',
  'RLS',
] as const;

/** Causali che sono "permessi speciali / congedi" (analytics) */
export const SPECIAL_LEAVES: LeaveType[] = [
  'Legge 104/92',
  'Congedo Parentale',
  'Congedo Matrimoniale',
  'Donazione Sangue',
  'Permesso Studio',
];

/** Causali che si possono chiedere anche a ore (uscita anticipata / entrata posticipata) */
export const HOURLY_LEAVES: LeaveType[] = ['Permesso ROL', 'Legge 104/92', 'Permesso Studio', 'Donazione Sangue'];

/** Causali che scalano un saldo del lavoratore */
export const BALANCE_FOR_LEAVE: Partial<Record<LeaveType, 'vacationHours' | 'rolHours' | 'law104Hours'>> = {
  Ferie: 'vacationHours',
  'Permesso ROL': 'rolHours',
  'Legge 104/92': 'law104Hours',
};

/** Mansione di chi si registra (o è aggiunto da un capo): la assegna poi l'ufficio HR */
export const JOB_ROLE_PENDING = 'Da assegnare (HR)';
