// Contatti dell'account e del listone: stesse regole di validazione su client e server

/** Toglie spazi e separatori; il prefisso 00 diventa + (es. "0039 333 123.4567" → "+393331234567") */
export const normalizePhone = (s: string): string => {
  const p = s.trim().replace(/[\s.\-()/]/g, '');
  return p.startsWith('00') ? `+${p.slice(2)}` : p;
};

/** Da 6 a 15 cifre, con + iniziale facoltativo (formato internazionale E.164) */
export const PHONE_RE = /^\+?\d{6,15}$/;
export const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export const isValidPhone = (s: string): boolean => PHONE_RE.test(normalizePhone(s));
export const isValidEmail = (s: string): boolean => s.trim().length <= 254 && EMAIL_RE.test(s.trim());

export const PHONE_ERROR = 'Numero di telefono non valido (es. +39 333 1234567)';
export const EMAIL_ERROR = 'Indirizzo e-mail non valido (es. nome@azienda.it)';
