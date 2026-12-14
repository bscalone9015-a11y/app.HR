import { useToasts, type ToastKind } from '../../store/toastStore';
import { cx } from './primitives';

const STYLE: Record<ToastKind, { cls: string; icon: string }> = {
  success: { cls: 'border-emerald-500', icon: '✓' },
  error: { cls: 'border-rose-500', icon: '✕' },
  warning: { cls: 'border-amber-500', icon: '⚠' },
  info: { cls: 'border-sky-500', icon: 'ℹ' },
};

export function Toaster() {
  const { toasts, dismiss } = useToasts();
  return (
    <div aria-live="polite" className="pointer-events-none fixed inset-x-0 bottom-24 z-50 flex flex-col items-center gap-2 px-4 sm:inset-x-auto sm:right-4 sm:items-end">
      {toasts.map((t) => (
        <div
          key={t.id}
          role="status"
          data-testid="toast"
          className={cx(
            'pointer-events-auto flex w-full max-w-sm items-start gap-3 rounded-xl border-l-4 bg-white p-3 shadow-lg ring-1 ring-slate-200 dark:bg-slate-800 dark:ring-slate-700',
            STYLE[t.kind].cls,
          )}
        >
          <span aria-hidden className="mt-0.5 text-sm">{STYLE[t.kind].icon}</span>
          <div className="min-w-0 flex-1">
            <p className="text-sm font-semibold">{t.title}</p>
            {t.message && <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-300">{t.message}</p>}
          </div>
          <button type="button" aria-label="Chiudi notifica" onClick={() => dismiss(t.id)} className="text-slate-400 hover:text-slate-600">
            ✕
          </button>
        </div>
      ))}
    </div>
  );
}
