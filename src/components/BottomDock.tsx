import type { ReactNode } from 'react';
import { cx } from './ui/primitives';

export type DockIcon = 'home' | 'calendar' | 'clock' | 'user' | 'users' | 'check' | 'key' | 'badge' | 'grid' | 'factory' | 'chart';

export interface DockItem {
  /** Pagina da aprire (null = home) */
  id: string | null;
  label: string;
  icon: DockIcon;
  badge?: number;
}

const PATHS: Record<DockIcon, ReactNode> = {
  home: <path d="M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6h-6v6H4a1 1 0 0 1-1-1z" />,
  calendar: (
    <>
      <rect x="3" y="5" width="18" height="16" rx="2" />
      <path d="M3 10h18M8 3v4M16 3v4" />
    </>
  ),
  clock: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v5l3 2" />
    </>
  ),
  user: (
    <>
      <circle cx="12" cy="8" r="4" />
      <path d="M4 21c1.5-4 4.5-6 8-6s6.5 2 8 6" />
    </>
  ),
  users: (
    <>
      <circle cx="9" cy="8" r="3.5" />
      <path d="M2.5 20c1-3.5 3.5-5.5 6.5-5.5s5.5 2 6.5 5.5M16 4.5a3.5 3.5 0 0 1 0 7M18 14.5c2 .7 3.2 2.5 3.8 5.5" />
    </>
  ),
  check: (
    <>
      <rect x="3" y="3" width="18" height="18" rx="3" />
      <path d="m8 12 3 3 5-6" />
    </>
  ),
  key: (
    <>
      <circle cx="8" cy="15" r="4" />
      <path d="m11 12 9-9M17 6l3 3M14 9l2 2" />
    </>
  ),
  grid: (
    <>
      <rect x="3" y="3" width="7.5" height="7.5" rx="2" />
      <rect x="13.5" y="3" width="7.5" height="7.5" rx="2" />
      <rect x="3" y="13.5" width="7.5" height="7.5" rx="2" />
      <rect x="13.5" y="13.5" width="7.5" height="7.5" rx="2" />
    </>
  ),
  chart: <path d="M4 20V10M10 20V4M16 20v-7M21 20H3" />,
  factory: (
    <>
      <path d="M3 21V10l5 3V10l5 3V10l5 3V4h3v17z" />
      <path d="M7 17h2M12 17h2M17 17h1" />
    </>
  ),
  badge: (
    <>
      <rect x="4" y="3" width="16" height="18" rx="2" />
      <path d="M9 3v3h6V3M8 13h8M8 17h5" />
    </>
  ),
};

/** Simbolo del QR lavoratore (tre riquadri di posizione e moduli) */
export function QrSymbol({ className = 'h-7 w-7' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} fill="currentColor" aria-hidden>
      <path d="M3 3h7v7H3zm2 2v3h3V5zM14 3h7v7h-7zm2 2v3h3V5zM3 14h7v7H3zm2 2v3h3v-3z" fillRule="evenodd" />
      <path d="M14 14h3v3h-3zM18 14h3v2h-3zM14 18h2v3h-2zM17 18h4v3h-4zM12 12h2v2h-2z" />
    </svg>
  );
}

/**
 * Barra in basso per passare da una pagina all'altra con il pollice. Al centro, rialzato,
 * il QR lavoratore (bianco su blu) apre direttamente la pagina del badge per le timbrature.
 */
export function BottomDock({ items, center, page, onOpen }: {
  /** Quattro voci: due a sinistra e due a destra del QR */
  items: DockItem[];
  /** Pagina del QR per le timbrature */
  center: { id: string; label: string };
  page: string | null;
  onOpen: (id: string | null) => void;
}) {
  const left = items.slice(0, 2);
  const right = items.slice(2, 4);
  const centerActive = page === center.id;
  const button = (it: DockItem) => {
    const active = page === it.id;
    return (
      <button
        key={it.id ?? 'home'}
        type="button"
        onClick={() => onOpen(it.id)}
        data-testid={`dock-${it.id ?? 'home'}`}
        aria-current={active ? 'page' : undefined}
        className={cx(
          'relative flex min-w-0 flex-1 flex-col items-center justify-start gap-0.5 rounded-xl py-1.5 text-[11px] font-medium leading-tight transition active:scale-95',
          active ? 'text-blue-600 dark:text-sky-400' : 'text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200',
        )}
      >
        <svg viewBox="0 0 24 24" className="h-6 w-6" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
          {PATHS[it.icon]}
        </svg>
        {/* etichette lunghe (es. "Gestione reparto") su due righe invece di tagliarle */}
        <span className="line-clamp-2 max-w-full break-words px-0.5 text-center">{it.label}</span>
        {!!it.badge && <span className="absolute right-[18%] top-0.5 min-w-[1.1rem] rounded-full bg-rose-600 px-1 text-[10px] font-semibold leading-4 text-white">{it.badge}</span>}
      </button>
    );
  };

  return (
    <nav
      aria-label="Navigazione"
      data-testid="bottom-dock"
      className="fixed inset-x-0 bottom-0 z-40 border-t border-slate-200 bg-white/95 backdrop-blur dark:border-slate-800 dark:bg-slate-900/95"
      style={{ paddingBottom: 'env(safe-area-inset-bottom)' }}
    >
      <div className="mx-auto flex max-w-lg items-end px-2 pt-1">
        {left.map(button)}
        <div className="flex flex-1 justify-center">
          <button
            type="button"
            onClick={() => onOpen(center.id)}
            data-testid="dock-qr"
            aria-label={center.label}
            aria-current={centerActive ? 'page' : undefined}
            className={cx(
              '-mt-6 mb-1 flex h-16 w-16 items-center justify-center rounded-full bg-blue-600 text-white shadow-lg ring-4 ring-white transition hover:bg-blue-700 active:scale-95 dark:ring-slate-900',
              centerActive && 'bg-blue-700',
            )}
          >
            <QrSymbol className="h-8 w-8" />
          </button>
        </div>
        {right.map(button)}
      </div>
    </nav>
  );
}
