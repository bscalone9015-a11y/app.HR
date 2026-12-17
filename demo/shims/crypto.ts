// Sostituto browser di node:crypto per la demo (solo le funzioni usate dal server)
import { Buffer } from 'buffer';
import { scrypt } from '@noble/hashes/scrypt';
import { sha256 } from '@noble/hashes/sha256';

(globalThis as unknown as { Buffer: typeof Buffer }).Buffer ??= Buffer;

export function randomBytes(n: number) {
  const b = Buffer.from(crypto.getRandomValues(new Uint8Array(n)));
  const toString = b.toString.bind(b);
  // il polyfill di Buffer non conosce 'base64url'
  b.toString = ((enc?: BufferEncoding | 'base64url', ...rest: number[]) =>
    enc === 'base64url'
      ? toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
      : toString(enc as BufferEncoding, ...rest)) as typeof b.toString;
  return b;
}
export const randomUUID = () => crypto.randomUUID();
/** Intero casuale in [0, max) senza sbilanciamento (codice aziendale) */
export function randomInt(max: number) {
  const limit = Math.floor(0x100000000 / max) * max;
  const v = new Uint32Array(1);
  do crypto.getRandomValues(v);
  while ((v[0] ?? 0) >= limit);
  return (v[0] ?? 0) % max;
}

export function scryptSync(password: string, salt: Uint8Array, keylen: number, o: { N: number; r: number; p: number }) {
  return Buffer.from(scrypt(password, salt, { N: o.N, r: o.r, p: o.p, dkLen: keylen }));
}

export function timingSafeEqual(a: Uint8Array, b: Uint8Array) {
  if (a.length !== b.length) throw new RangeError('Input buffers must have the same byte length');
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= (a[i] ?? 0) ^ (b[i] ?? 0);
  return diff === 0;
}

export function createHash(alg: string) {
  if (alg !== 'sha256') throw new Error(`hash non supportato: ${alg}`);
  let data = '';
  const h = {
    update: (s: string) => ((data += s), h),
    digest: (_enc: 'hex') => Buffer.from(sha256(data)).toString('hex'),
  };
  return h;
}
