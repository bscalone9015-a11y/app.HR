// ---------------------------------------------------------------------------
// Dispositivi delle timbrature, codificati dall'IT: le macchine di ogni reparto con il loro totem
// (2° check in postazione) e i tornelli dello stabilimento (1° check, ingresso e uscita).
// ---------------------------------------------------------------------------
import type { DepartmentId } from './types';

export const DEVICE_KINDS = ['MACCHINA', 'TORNELLO'] as const;
export type DeviceKind = (typeof DEVICE_KINDS)[number];

export const TURNSTILE_DIRECTIONS = ['INGRESSO', 'USCITA', 'INGRESSO_USCITA'] as const;
export type TurnstileDirection = (typeof TURNSTILE_DIRECTIONS)[number];

export const DIRECTION_LABEL: Record<TurnstileDirection, string> = {
  INGRESSO: 'Solo ingresso',
  USCITA: 'Solo uscita',
  INGRESSO_USCITA: 'Ingresso e uscita',
};

export interface Device {
  id: string;
  kind: DeviceKind;
  /** Codice univoco (es. PRESSA-HF-01, TORNELLO-NORD) */
  code: string;
  /** Descrizione libera (es. "Pressa idraulica 400 t") */
  name: string;
  /** Macchina: reparto in cui si trova */
  department?: DepartmentId;
  /** Macchina: codice del totem accanto alla macchina, che legge il QR del lavoratore */
  totem?: string;
  /** Tornello: versi di passaggio */
  direction?: TurnstileDirection;
  active: boolean;
  createdAt: string;
}

/** Codici: lettere, numeri, trattini e punti, in maiuscolo (si leggono bene sulle etichette) */
export const normalizeDeviceCode = (code: string) => code.trim().toUpperCase().replace(/\s+/g, '-');
export const DEVICE_CODE_PATTERN = /^[A-Z0-9][A-Z0-9._-]{1,39}$/;
