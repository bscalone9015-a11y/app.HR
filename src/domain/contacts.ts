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

/** Prefissi proposti nel questionario (+39 predefinito) */
export const PHONE_PREFIXES = ['+39', '+41', '+33', '+49', '+40', '+355', '+212', '+380', '+91'] as const;

/** Separa "Nome Cognome": l'ultima parola è il cognome */
export const splitName = (full: string): { firstName: string; lastName: string } => {
  const parts = full.trim().split(/\s+/).filter(Boolean);
  if (parts.length <= 1) return { firstName: parts[0] ?? '', lastName: '' };
  return { firstName: parts.slice(0, -1).join(' '), lastName: parts[parts.length - 1] ?? '' };
};

/** Nome e cognome con l'iniziale maiuscola ("mario  rossi" → "Mario Rossi") */
export const joinName = (firstName: string, lastName: string): string =>
  `${firstName} ${lastName}`
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => w.charAt(0).toLocaleUpperCase('it-IT') + w.slice(1))
    .join(' ');

/** Prefisso e numero già salvati ("+393331234567" → { prefix: "+39", number: "3331234567" }) */
export const splitPhone = (phone?: string): { prefix: string; number: string } => {
  const p = normalizePhone(phone ?? '');
  const prefix = [...PHONE_PREFIXES].sort((a, b) => b.length - a.length).find((x) => p.startsWith(x));
  return prefix ? { prefix, number: p.slice(prefix.length) } : { prefix: '+39', number: p.replace(/^\+/, '') };
};
