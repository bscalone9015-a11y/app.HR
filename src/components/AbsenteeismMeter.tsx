import { ABSENCE_THRESHOLD } from '../domain/constants';
import type { AbsenteeismSnapshot } from '../domain/rules';
import { cx } from './ui/primitives';

const LEVEL = {
  ok: { bar: 'bg-emerald-500', text: 'text-emerald-700 dark:text-emerald-400', label: 'Sotto soglia', icon: '●' },
  warning: { bar: 'bg-amber-500', text: 'text-amber-700 dark:text-amber-400', label: 'Al limite', icon: '▲' },
  critical: { bar: 'bg-rose-500', text: 'text-rose-700 dark:text-rose-400', label: 'Oltre soglia', icon: '■' },
} as const;

/** Barra assenteismo reparto con scala 0–20% e marcatore della soglia al 10% */
export function AbsenteeismMeter({ snap, compact }: { snap: AbsenteeismSnapshot; compact?: boolean }) {
  const scaleMax = ABSENCE_THRESHOLD * 2;
  const width = Math.min(100, (snap.percent / scaleMax) * 100);
  const lv = LEVEL[snap.level];
  return (
    <div data-testid="absenteeism-meter">
      <div className="flex items-baseline justify-between gap-2">
        <p className={cx('font-semibold tabular-nums', compact ? 'text-lg' : 'text-3xl', lv.text)}>{snap.percent.toFixed(1)}%</p>
        <p className={cx('text-xs font-medium', lv.text)}>
          <span aria-hidden>{lv.icon}</span> {lv.label}
        </p>
      </div>
      <div className="relative mt-2 h-3 rounded-full bg-slate-100 dark:bg-slate-800" role="meter" aria-valuemin={0} aria-valuemax={scaleMax} aria-valuenow={Number(snap.percent.toFixed(1))} aria-label="Assenteismo reparto">
        <div className={cx('h-3 rounded-full transition-[width] duration-500', lv.bar)} style={{ width: `${width}%` }} />
        <div className="absolute inset-y-[-3px] left-1/2 w-0.5 bg-slate-700 dark:bg-slate-200" title="Soglia 10%" />
      </div>
      <div className="mt-1 flex justify-between text-[11px] text-slate-500">
        <span>0%</span>
        <span>Soglia max {ABSENCE_THRESHOLD}%</span>
        <span>{scaleMax}%</span>
      </div>
      {!compact && (
        <p className="mt-2 text-sm text-slate-600 dark:text-slate-400">
          Oggi <strong className="tabular-nums">{snap.absent}</strong> assenti su <strong className="tabular-nums">{snap.total}</strong> operatori.
          Massimo consentito: <strong className="tabular-nums">{snap.max}</strong> al giorno ({ABSENCE_THRESHOLD}% degli operatori).
        </p>
      )}
    </div>
  );
}
