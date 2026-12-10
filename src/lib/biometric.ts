// ---------------------------------------------------------------------------
// Face ID / impronta digitale con le passkey del dispositivo (WebAuthn).
// Il volto o l'impronta non lasciano mai il telefono: sbloccano una chiave privata
// custodita dal dispositivo, che firma la sfida inviata dal server.
// ---------------------------------------------------------------------------
import type { BiometricLoginInput, BiometricRegisterInput, BiometricRegisterOptions } from '../domain/api';
import { isNativeApp, nativeInfo } from './native';

const toB64url = (buf: ArrayBuffer | Uint8Array) => {
  const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};
const fromB64url = (s: string) => {
  const b64 = s.replace(/-/g, '+').replace(/_/g, '/');
  return Uint8Array.from(atob(b64 + '='.repeat((4 - (b64.length % 4)) % 4)), (c) => c.charCodeAt(0));
};

/** Chiave del browser: ultimo account che ha attivato la biometria su questo dispositivo */
const LAST_KEY = 'wsp-biometric-user';
export const rememberBiometricUser = (name: string | null) => {
  try {
    if (name) localStorage.setItem(LAST_KEY, name);
    else localStorage.removeItem(LAST_KEY);
  } catch {
    /* archiviazione non disponibile */
  }
};
export const biometricUser = (): string | null => {
  try {
    return localStorage.getItem(LAST_KEY);
  } catch {
    return null;
  }
};

/** Il dispositivo ha Face ID, Touch ID, impronta o Windows Hello utilizzabili da questa pagina? */
export async function biometricAvailable(): Promise<boolean> {
  // nell'app Android / iOS: Face ID / impronta del telefono tramite il ponte nativo
  if (isNativeApp()) return nativeInfo()?.biometric.available ?? false;
  try {
    if (typeof window === 'undefined' || !window.PublicKeyCredential || !window.isSecureContext) return false;
    return await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable();
  } catch {
    return false;
  }
}

/** Nome leggibile del dispositivo, es. "iPhone" */
export function deviceLabel(): string {
  const ua = navigator.userAgent;
  if (/iPhone/.test(ua)) return 'iPhone';
  if (/iPad/.test(ua)) return 'iPad';
  if (/Android/.test(ua)) return 'Android';
  if (/Macintosh/.test(ua)) return 'Mac';
  if (/Windows/.test(ua)) return 'PC Windows';
  return 'Questo dispositivo';
}

/** Nome dello sblocco biometrico tipico del dispositivo */
export function biometricName(): string {
  if (isNativeApp()) return nativeInfo()?.biometric.label ?? 'Impronta / volto';
  const ua = typeof navigator === 'undefined' ? '' : navigator.userAgent;
  if (/iPhone|iPad/.test(ua)) return 'Face ID / Touch ID';
  if (/Macintosh/.test(ua)) return 'Touch ID';
  if (/Windows/.test(ua)) return 'Windows Hello';
  return 'Impronta / volto';
}

/** Errore comprensibile dalle eccezioni WebAuthn */
export function biometricErrorMessage(err: unknown): string {
  const name = err instanceof DOMException ? err.name : '';
  if (name === 'NotAllowedError') return 'Operazione annullata o tempo scaduto.';
  if (name === 'InvalidStateError') return 'Questo dispositivo è già registrato per il tuo account.';
  if (name === 'SecurityError') return 'Il browser non consente la biometria su questa pagina (serve HTTPS e il dominio dell\'app).';
  if (name === 'NotSupportedError') return 'Il dispositivo non supporta le chiavi richieste.';
  return err instanceof Error ? err.message : 'Riconoscimento non riuscito.';
}

/** Crea la passkey del dispositivo, protetta da Face ID / impronta */
export async function createBiometricKey(o: BiometricRegisterOptions): Promise<BiometricRegisterInput> {
  const cred = (await navigator.credentials.create({
    publicKey: {
      challenge: fromB64url(o.challenge),
      rp: { name: o.rpName },
      user: { id: fromB64url(o.user.id), name: o.user.name, displayName: o.user.displayName },
      pubKeyCredParams: [{ type: 'public-key', alg: -7 }], // ES256
      authenticatorSelection: { authenticatorAttachment: 'platform', userVerification: 'required', residentKey: 'required', requireResidentKey: true },
      excludeCredentials: o.excludeCredentials.map((id) => ({ type: 'public-key' as const, id: fromB64url(id) })),
      attestation: 'none',
      timeout: 60_000,
    },
  })) as PublicKeyCredential | null;
  if (!cred) throw new Error('Nessuna chiave creata.');
  const res = cred.response as AuthenticatorAttestationResponse;
  const publicKey = res.getPublicKey?.();
  const authData = res.getAuthenticatorData?.();
  if (!publicKey || !authData) throw new Error('Browser troppo vecchio per l\'accesso biometrico: aggiornalo.');
  return {
    id: toB64url(cred.rawId),
    publicKey: toB64url(publicKey),
    clientDataJSON: toB64url(res.clientDataJSON),
    authenticatorData: toB64url(authData),
    label: deviceLabel(),
  };
}

/** Firma la sfida del server dopo Face ID / impronta (passkey scelta dal dispositivo) */
export async function signInWithBiometric(challenge: string): Promise<BiometricLoginInput> {
  const cred = (await navigator.credentials.get({
    publicKey: { challenge: fromB64url(challenge), userVerification: 'required', timeout: 60_000 },
  })) as PublicKeyCredential | null;
  if (!cred) throw new Error('Nessuna chiave selezionata.');
  const res = cred.response as AuthenticatorAssertionResponse;
  return {
    id: toB64url(cred.rawId),
    clientDataJSON: toB64url(res.clientDataJSON),
    authenticatorData: toB64url(res.authenticatorData),
    signature: toB64url(res.signature),
  };
}
