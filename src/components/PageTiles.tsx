import type { ReactNode } from 'react';

export interface Tile {
  id: string;
  label: string;
  desc: string;
  icon: string;
  badge?: number;
  testId?: string;
}

/** Griglia di pulsanti della home: ognuno apre la pagina della funzione */
export function PageTiles({ title, tiles, onOpen }: { title?: string; tiles: Tile[]; onOpen: (id: string) => void }) {
  return (
    <section aria-label={title ?? 'Funzioni'}>
      {title && <h2 className="mb-2 text-xs font-semibold uppercase tracking-wide text-slate-500">{title}</h2>}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
        {tiles.map((t) => (
          <button
            key={t.id}
            type="button"
            data-testid={t.testId ?? `tile-${t.id}`}
            onClick={() => onOpen(t.id)}
            className="relative flex min-h-[7.5rem] flex-col items-start gap-1.5 rounded-2xl border border-slate-200 bg-white p-4 text-left shadow-sm transition hover:border-brand-300 hover:shadow-md focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-500 active:scale-[0.98] dark:border-slate-800 dark:bg-slate-900 dark:hover:border-sky-700"
          >
            <span aria-hidden className="flex h-10 w-10 items-center justify-center rounded-xl bg-brand-50 text-xl dark:bg-sky-900/40">{t.icon}</span>
            <span className="text-sm font-semibold leading-snug">{t.label}</span>
            <span className="text-xs leading-snug text-slate-500 dark:text-slate-400">{t.desc}</span>
            {!!t.badge && <span className="absolute right-3 top-3 rounded-full bg-rose-600 px-2 text-xs font-semibold text-white">{t.badge}</span>}
          </button>
        ))}
      </div>
    </section>
  );
}

/**
 * Titolo della pagina: fascia blu con la scritta bianca centrata. Il tasto Indietro c'è solo
 * nelle pagine dentro una sezione (La mia area, Gestione reparto…): alle pagine principali si
 * arriva dalla barra in basso. children: comandi sotto il titolo (es. scelta del reparto).
 */
export function PageHeader({ title, subtitle, onBack, backLabel, children }: {
  title: string;
  subtitle?: string;
  onBack?: () => void;
  /** Dove riporta il tasto Indietro (per i lettori di schermo) */
  backLabel?: string;
  children?: ReactNode;
}) {
  return (
    <div className="mb-4 space-y-3">
      <div className="relative flex min-h-[3.5rem] items-center justify-center rounded-2xl bg-blue-600 px-14 py-3 text-center text-white shadow-md dark:bg-blue-700">
        {onBack && (
          <button
            type="button"
            onClick={onBack}
            data-testid="page-back"
            aria-label={`Indietro, torna a ${backLabel ?? 'la sezione'}`}
            className="absolute left-2 top-1/2 flex h-10 w-10 -translate-y-1/2 items-center justify-center rounded-xl bg-white/15 text-2xl font-semibold leading-none text-white transition hover:bg-white/25 focus:outline-none focus-visible:ring-2 focus-visible:ring-white active:scale-95"
          >
            <span aria-hidden>‹</span>
          </button>
        )}
        <div className="min-w-0">
          <h1 className="text-lg font-bold leading-tight tracking-tight sm:text-xl" data-testid="page-title">{title}</h1>
          {subtitle && <p className="mt-0.5 text-xs text-blue-100">{subtitle}</p>}
        </div>
      </div>
      {children && <div className="flex flex-wrap items-center justify-center gap-2">{children}</div>}
    </div>
  );
}
