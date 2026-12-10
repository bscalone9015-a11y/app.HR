// ---------------------------------------------------------------------------
// Ponte con l'app nativa WorkShift Pro (Android / iOS, React Native + Expo).
// Presente solo quando l'app web gira dentro l'app: nel browser tutte le funzioni
// tornano subito senza effetti e restano attivi i percorsi web (passkey WebAuthn).
// ---------------------------------------------------------------------------

export interface NativeBiometric {
  /** Il telefono ha Face ID / impronta configurati */
  available: boolean;
  /** Nome dello sblocco, es. "Face ID" o "Impronta digitale" */
  label: string;
  /** Accesso biometrico già attivato su questo telefono */
  enrolled: boolean;
  /** Account collegato (nome visualizzato) */
  username?: string;
  enabledAt?: string;
}
export interface NativeInfo {
  platform: 'android' | 'ios';
  appVersion: string;
  biometric: NativeBiometric;
}
interface Reply {
  id: number;
  ok: boolean;
  result?: unknown;
  error?: string;
}

declare global {
  interface Window {
    ReactNativeWebView?: { postMessage: (message: string) => void };
    __WSP_NATIVE__?: NativeInfo;
    __wspNativeReply?: (reply: Reply) => void;
  }
}

export const nativeInfo = (): NativeInfo | undefined => (typeof window === 'undefined' ? undefined : window.__WSP_NATIVE__);
export const isNativeApp = (): boolean => Boolean(nativeInfo() && window.ReactNativeWebView);

const pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();
let seq = 0;

const send = (type: string, payload?: unknown, id = 0) => window.ReactNativeWebView?.postMessage(JSON.stringify({ id, type, payload }));

/** Richiesta all'app nativa con risposta (es. Face ID) */
function call<T>(type: string, payload?: unknown): Promise<T> {
  if (!isNativeApp()) return Promise.reject(new Error('Funzione disponibile solo nell\'app'));
  window.__wspNativeReply ??= (r) => {
    const p = pending.get(r.id);
    if (!p) return;
    pending.delete(r.id);
    if (r.ok) p.resolve(r.result);
    else p.reject(new Error(r.error ?? 'Operazione non riuscita'));
  };
  const id = ++seq;
  return new Promise<T>((resolve, reject) => {
    pending.set(id, { resolve: resolve as (v: unknown) => void, reject });
    send(type, payload, id);
  });
}

/** Ultime credenziali usate per entrare con la password: servono solo ad attivare Face ID (restano in memoria) */
let lastCredentials: { username: string; password: string } | null = null;
export const rememberCredentials = (username: string, password: string) => {
  if (isNativeApp()) lastCredentials = { username, password };
};
export const takeCredentials = () => lastCredentials;

export const native = {
  bioStatus: () => call<NativeBiometric>('bio.status'),
  /** Salva le credenziali nel portachiavi del telefono, protette da Face ID / impronta */
  bioEnable: (username: string, password: string, displayName: string) => call<NativeBiometric>('bio.enable', { username, password, displayName }),
  /** Chiede Face ID / impronta e restituisce le credenziali salvate */
  bioUnlock: () => call<{ username: string; password: string }>('bio.unlock'),
  bioDisable: () => call<NativeBiometric>('bio.disable'),
  /** Vibrazione breve (esiti, conferme) */
  haptic: (kind: 'success' | 'warning' | 'error' | 'light') => {
    if (isNativeApp()) send('haptic', { kind });
  },
  /** Luminosità al massimo mentre il badge QR è sullo schermo (lettura al tornello) */
  badgeBrightness: (on: boolean) => {
    if (isNativeApp()) send('badge.brightness', { on });
  },
};
