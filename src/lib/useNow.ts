import { useEffect, useState } from 'react';

/** Ora corrente che si aggiorna da sola (turni, ritardi e cambi turno in tempo reale) */
export function useNow(intervalMs = 30_000): Date {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), intervalMs);
    return () => clearInterval(t);
  }, [intervalMs]);
  return now;
}
