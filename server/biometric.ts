// ---------------------------------------------------------------------------
// Accesso biometrico (Face ID / impronta digitale) con le passkey WebAuthn del dispositivo.
// Il riconoscimento del volto o dell'impronta avviene sul telefono: al server arriva solo
// una firma fatta con la chiave privata custodita dal dispositivo, sbloccata dalla biometria.
// Verifica ES256 (P-256) con @noble: funziona uguale nel server Node e nella demo nel browser.
// ---------------------------------------------------------------------------
import { p256 } from '@noble/curves/p256';
import { sha256 } from '@noble/hashes/sha256';

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

export function toB64url(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const n = ((bytes[i] ?? 0) << 16) | ((bytes[i + 1] ?? 0) << 8) | (bytes[i + 2] ?? 0);
    out += B64[(n >> 18) & 63]! + B64[(n >> 12) & 63]!;
    if (i + 1 < bytes.length) out += B64[(n >> 6) & 63]!;
    if (i + 2 < bytes.length) out += B64[n & 63]!;
  }
  return out;
}

export function fromB64url(s: string): Uint8Array {
  const clean = s.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  if (!/^[A-Za-z0-9_-]*$/.test(clean)) throw new BiometricError('Codifica non valida');
  const out: number[] = [];
  let buf = 0;
  let bits = 0;
  for (const ch of clean) {
    buf = (buf << 6) | B64.indexOf(ch);
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out.push((buf >> bits) & 0xff);
    }
  }
  return Uint8Array.from(out);
}

export class BiometricError extends Error {}

const concat = (a: Uint8Array, b: Uint8Array) => {
  const out = new Uint8Array(a.length + b.length);
  out.set(a);
  out.set(b, a.length);
  return out;
};
const equal = (a: Uint8Array, b: Uint8Array) => a.length === b.length && a.every((x, i) => x === b[i]);

/** Flag di authenticatorData: utente presente (UP) e verificato con biometria/PIN (UV) */
const FLAG_UP = 0x01;
const FLAG_UV = 0x04;

export interface ClientData {
  type: string;
  challenge: string;
  origin: string;
}

/** Host consentiti per l'origine (es. "localhost:5173", "app.azienda.it") */
export interface Expected {
  challenge: string;
  /** Host della richiesta: l'origine deve corrispondere */
  host: string;
}

function checkClientData(clientDataJSON: Uint8Array, type: 'webauthn.create' | 'webauthn.get', expected: Expected): ClientData {
  let cd: ClientData;
  try {
    cd = JSON.parse(new TextDecoder().decode(clientDataJSON)) as ClientData;
  } catch {
    throw new BiometricError('Risposta del dispositivo non leggibile');
  }
  if (cd.type !== type) throw new BiometricError('Tipo di operazione non valido');
  if (cd.challenge !== expected.challenge) throw new BiometricError('Richiesta scaduta o già usata');
  let host: string;
  try {
    host = new URL(cd.origin).host;
  } catch {
    throw new BiometricError('Origine non valida');
  }
  if (host !== expected.host) throw new BiometricError('Origine non consentita');
  return cd;
}

/** rpId = nome host senza porta (es. "localhost") */
const rpIdOf = (host: string) => host.replace(/:\d+$/, '');

function checkAuthData(authData: Uint8Array, host: string): { signCount: number } {
  if (authData.length < 37) throw new BiometricError('Dati del dispositivo incompleti');
  if (!equal(authData.subarray(0, 32), sha256(new TextEncoder().encode(rpIdOf(host))))) throw new BiometricError('Passkey di un altro sito');
  const flags = authData[32] ?? 0;
  if (!(flags & FLAG_UP)) throw new BiometricError('Presenza utente non confermata');
  if (!(flags & FLAG_UV)) throw new BiometricError('Face ID o impronta non verificati');
  const signCount = ((authData[33] ?? 0) << 24 | (authData[34] ?? 0) << 16 | (authData[35] ?? 0) << 8 | (authData[36] ?? 0)) >>> 0;
  return { signCount };
}

/** Punto non compresso P-256 (65 byte, 0x04…) estratto da una chiave SPKI DER */
export function p256PointFromSpki(spki: Uint8Array): Uint8Array {
  const point = spki.subarray(spki.length - 65);
  // prefisso SPKI di id-ecPublicKey + prime256v1
  const oidP256 = [0x2a, 0x86, 0x48, 0xce, 0x3d, 0x03, 0x01, 0x07];
  const hasOid = spki.some((_, i) => oidP256.every((b, j) => spki[i + j] === b));
  if (spki.length < 65 || point[0] !== 0x04 || !hasOid) throw new BiometricError('Il dispositivo deve usare chiavi P-256 (ES256)');
  p256.ProjectivePoint.fromHex(point); // verifica che il punto sia sulla curva
  return point;
}

export interface RegistrationInput {
  /** Chiave pubblica SPKI (da AuthenticatorAttestationResponse.getPublicKey()) */
  publicKey: string;
  clientDataJSON: string;
  /** Da AuthenticatorAttestationResponse.getAuthenticatorData() */
  authenticatorData: string;
}

/** Registrazione: verifica che la passkey sia stata creata ora, su questo sito, con biometria */
export function verifyRegistration(input: RegistrationInput, expected: Expected): { publicKey: string; signCount: number } {
  checkClientData(fromB64url(input.clientDataJSON), 'webauthn.create', expected);
  const { signCount } = checkAuthData(fromB64url(input.authenticatorData), expected.host);
  const point = p256PointFromSpki(fromB64url(input.publicKey));
  return { publicKey: toB64url(point), signCount };
}

export interface AssertionInput {
  clientDataJSON: string;
  authenticatorData: string;
  signature: string;
}

/** Accesso: verifica la firma del dispositivo sulla sfida; restituisce il nuovo contatore */
export function verifyAssertion(input: AssertionInput, publicKey: string, storedCount: number, expected: Expected): { signCount: number } {
  const clientData = fromB64url(input.clientDataJSON);
  checkClientData(clientData, 'webauthn.get', expected);
  const authData = fromB64url(input.authenticatorData);
  const { signCount } = checkAuthData(authData, expected.host);
  const digest = sha256(concat(authData, sha256(clientData)));
  let ok = false;
  try {
    ok = p256.verify(fromB64url(input.signature), digest, fromB64url(publicKey), { lowS: false, format: 'der' });
  } catch {
    ok = false;
  }
  if (!ok) throw new BiometricError('Firma del dispositivo non valida');
  // contatore che torna indietro: possibile passkey clonata (0 = il dispositivo non lo usa)
  if (signCount !== 0 && signCount <= storedCount) throw new BiometricError('Passkey non attendibile');
  return { signCount };
}

/** Sfide monouso con scadenza (in memoria) */
export class ChallengeStore {
  private items = new Map<string, { expires: number; userId?: string }>();
  constructor(private ttlMs = 2 * 60_000) {}

  issue(now: number, userId?: string, random = () => crypto.getRandomValues(new Uint8Array(32))): string {
    for (const [k, v] of this.items) if (v.expires <= now) this.items.delete(k);
    const challenge = toB64url(random());
    this.items.set(challenge, { expires: now + this.ttlMs, userId });
    return challenge;
  }

  /** Consuma la sfida contenuta in clientDataJSON; per la registrazione deve essere dello stesso utente */
  take(clientDataJSON: string, now: number, userId?: string): string {
    let challenge = '';
    try {
      challenge = (JSON.parse(new TextDecoder().decode(fromB64url(clientDataJSON))) as ClientData).challenge;
    } catch {
      throw new BiometricError('Risposta del dispositivo non leggibile');
    }
    const item = this.items.get(challenge);
    this.items.delete(challenge);
    if (!item || item.expires <= now || item.userId !== userId) throw new BiometricError('Richiesta scaduta: riprova');
    return challenge;
  }
}
