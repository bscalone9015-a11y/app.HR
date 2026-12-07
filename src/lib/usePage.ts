import { useCallback, useEffect, useState } from 'react';

/** Pagina aperta dai pulsanti della home: indirizzo "#/p/<id>" (funziona anche il tasto Indietro) */
const readPage = (): string | null => {
  const m = /^#\/p\/([\w-]+)/.exec(typeof location === 'undefined' ? '' : location.hash);
  return m?.[1] ?? null;
};

export function usePage(): [string | null, (id: string | null) => void] {
  const [page, setPage] = useState(readPage);
  useEffect(() => {
    const sync = () => setPage(readPage());
    window.addEventListener('hashchange', sync);
    return () => window.removeEventListener('hashchange', sync);
  }, []);
  const go = useCallback((id: string | null) => {
    const next = id ? `#/p/${id}` : '#/';
    if (location.hash !== next) location.hash = next;
    setPage(id);
    window.scrollTo({ top: 0 });
  }, []);
  return [page, go];
}
