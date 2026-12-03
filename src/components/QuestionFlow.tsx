import { useEffect, useRef, useState, type ReactNode } from 'react';
import { PHONE_PREFIXES } from '../domain/contacts';
import { Button, cx } from './ui/primitives';

export interface Question {
  id: string;
  /** La domanda, es. "Come ti chiami?" */
  title: string;
  hint?: string;
  /** Risposta valida: si può andare avanti */
  valid: boolean;
  /** Messaggio mostrato se si prova ad andare avanti con una risposta non valida */
  error?: string;
  /** advance: va alla domanda successiva senza ricontrollare (per le scelte, già valide) */
  render: (advance: () => void) => ReactNode;
}

/**
 * Una domanda alla volta, a schermo intero: barra di avanzamento, Invio per proseguire,
 * le risposte a scelta singola passano da sole alla domanda successiva.
 * L'ultima domanda è il riepilogo con il pulsante di invio.
 */
export function QuestionFlow({ questions, onSubmit, submitLabel, busy, onCancel, compact }: {
  questions: Question[];
  onSubmit: () => void;
  submitLabel: string;
  busy?: boolean;
  onCancel?: () => void;
  /** Dentro una finestra (meno spazio verticale) */
  compact?: boolean;
}) {
  const [index, setIndex] = useState(0);
  const [tried, setTried] = useState(false);
  const i = Math.min(index, questions.length - 1);
  const q = questions[i];
  const last = i === questions.length - 1;
  const boxRef = useRef<HTMLDivElement>(null);

  // a ogni domanda: fuoco sul primo campo, messaggi di errore azzerati
  useEffect(() => {
    setTried(false);
    const el = boxRef.current?.querySelector<HTMLElement>('input, select, [data-autofocus]');
    el?.focus({ preventScroll: true });
  }, [i, q?.id]);

  if (!q) return null;
  const go = (to: number) => setIndex(Math.max(0, Math.min(questions.length - 1, to)));
  const next = () => {
    if (!q.valid) return setTried(true);
    if (last) onSubmit();
    else go(i + 1);
  };
  // le scelte aggiornano lo stato e avanzano subito dopo il rendering
  const advance = () => setTimeout(() => go(i + 1), 120);

  return (
    <div data-testid="question-flow" data-question={q.id}>
      <div className="flex items-center justify-between gap-3 text-xs text-slate-500">
        <span data-testid="question-progress">Domanda {i + 1} di {questions.length}</span>
        {onCancel && <button type="button" className="hover:text-slate-800 dark:hover:text-slate-200" onClick={onCancel}>Annulla</button>}
      </div>
      <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800" aria-hidden>
        <div className="h-full rounded-full bg-brand-600 transition-[width] duration-300" style={{ width: `${((i + 1) / questions.length) * 100}%` }} />
      </div>

      <form
        className={cx('flex flex-col', compact ? 'mt-5 min-h-[18rem]' : 'mt-8 min-h-[24rem]')}
        onSubmit={(e) => {
          e.preventDefault();
          next();
        }}
      >
        <div ref={boxRef} key={q.id} className="animate-[fadein_.2s_ease-out]">
          <h2 className={cx('font-semibold leading-tight', compact ? 'text-xl' : 'text-2xl')} data-testid="question-title">{q.title}</h2>
          {q.hint && <p className="mt-1 text-sm text-slate-500">{q.hint}</p>}
          <div className="mt-5">{q.render(advance)}</div>
          {tried && !q.valid && q.error && <p className="mt-2 text-sm text-rose-600" role="alert" data-testid="question-error">{q.error}</p>}
        </div>

        <div className="mt-auto flex items-center justify-between gap-2 pt-6">
          <Button type="button" variant="secondary" disabled={i === 0 || busy} onClick={() => go(i - 1)} data-testid="question-back">‹ Indietro</Button>
          <Button type="submit" disabled={busy} data-testid={last ? 'question-submit' : 'question-next'}>
            {last ? (busy ? 'Invio…' : submitLabel) : 'Avanti ›'}
          </Button>
        </div>
      </form>
    </div>
  );
}

// ------------------------------------------------------------------ risposte
export const bigInputCls =
  'block w-full rounded-xl border-0 bg-white px-4 py-3 text-lg text-slate-900 ring-1 ring-inset ring-slate-300 placeholder:text-slate-400 focus:ring-2 focus:ring-brand-500 dark:bg-slate-800 dark:text-slate-100 dark:ring-slate-700';

export function TextAnswer(props: React.InputHTMLAttributes<HTMLInputElement> & { value: string; onValue: (v: string) => void }) {
  const { onValue, className, ...rest } = props;
  return <input {...rest} className={cx(bigInputCls, className)} onChange={(e) => onValue(e.target.value)} />;
}

/** Cellulare: prefisso a scelta (+39 predefinito) e numero */
export function PhoneAnswer({ prefix, number, onPrefix, onNumber }: { prefix: string; number: string; onPrefix: (p: string) => void; onNumber: (n: string) => void }) {
  return (
    <div className="flex gap-2">
      <select aria-label="Prefisso" name="phone-prefix" className={cx(bigInputCls.replace('block w-full', 'block'), 'w-28 shrink-0 px-3')} value={prefix} onChange={(e) => onPrefix(e.target.value)}>
        {PHONE_PREFIXES.map((p) => <option key={p}>{p}</option>)}
      </select>
      <input
        name="phone"
        type="tel"
        inputMode="tel"
        autoComplete="tel-national"
        aria-label="Numero di cellulare"
        placeholder="333 123 4567"
        className={cx(bigInputCls, 'min-w-0 flex-1')}
        value={number}
        onChange={(e) => onNumber(e.target.value.replace(/[^\d\s]/g, ''))}
      />
    </div>
  );
}

export interface Choice<T extends string> {
  value: T;
  label: string;
  detail?: string;
}

/** Scelta singola: tocca una risposta e si passa alla domanda successiva */
export function ChoiceAnswer<T extends string>({ choices, value, onPick, advance, name }: { choices: Choice<T>[]; value?: T; onPick: (v: T) => void; advance: () => void; name: string }) {
  return (
    <div className="grid gap-2" role="radiogroup" aria-label={name} data-testid={`choices-${name}`}>
      {choices.map((c, i) => {
        const on = c.value === value;
        return (
          <button
            key={c.value}
            type="button"
            role="radio"
            aria-checked={on}
            data-autofocus={i === 0 ? '' : undefined}
            onClick={() => {
              onPick(c.value);
              advance();
            }}
            className={cx(
              'flex items-center justify-between gap-3 rounded-xl border px-4 py-3 text-left transition',
              on ? 'border-brand-600 bg-brand-50 ring-2 ring-brand-500 dark:bg-sky-900/30' : 'border-slate-200 bg-white hover:border-brand-400 dark:border-slate-700 dark:bg-slate-900',
            )}
          >
            <span className="min-w-0">
              <span className="block font-medium">{c.label}</span>
              {c.detail && <span className="block text-xs text-slate-500">{c.detail}</span>}
            </span>
            <span aria-hidden className={cx('flex h-5 w-5 shrink-0 items-center justify-center rounded-full border-2', on ? 'border-brand-600 bg-brand-600 text-[10px] text-white' : 'border-slate-300 dark:border-slate-600')}>{on ? '✓' : ''}</span>
          </button>
        );
      })}
    </div>
  );
}

/** Scelta multipla a chip (es. abilitazioni) */
export function MultiChoiceAnswer({ options, values, onChange, noneLabel }: { options: readonly string[]; values: string[]; onChange: (v: string[]) => void; noneLabel: string }) {
  return (
    <div className="flex flex-wrap gap-2" data-testid="multi-choice">
      <button type="button" aria-pressed={values.length === 0} onClick={() => onChange([])} className={cx('rounded-full border px-4 py-2 text-sm', values.length === 0 ? 'border-brand-600 bg-brand-600 text-white' : 'border-slate-300 text-slate-600 dark:border-slate-700 dark:text-slate-300')}>
        {noneLabel}
      </button>
      {options.map((c) => {
        const on = values.includes(c);
        return (
          <button key={c} type="button" aria-pressed={on} onClick={() => onChange(on ? values.filter((x) => x !== c) : [...values, c])} className={cx('rounded-full border px-4 py-2 text-sm', on ? 'border-brand-600 bg-brand-600 text-white' : 'border-slate-300 text-slate-600 dark:border-slate-700 dark:text-slate-300')}>
            {on ? '✓ ' : ''}{c}
          </button>
        );
      })}
    </div>
  );
}

/** Riepilogo finale: ogni riga riporta alla domanda per correggerla */
export function Summary({ rows }: { rows: { label: string; value: ReactNode }[] }) {
  return (
    <dl className="divide-y divide-slate-100 rounded-xl border border-slate-200 dark:divide-slate-800 dark:border-slate-700" data-testid="flow-summary">
      {rows.map((r) => (
        <div key={r.label} className="flex items-start justify-between gap-3 px-4 py-2.5 text-sm">
          <dt className="text-slate-500">{r.label}</dt>
          <dd className="min-w-0 break-words text-right font-medium">{r.value}</dd>
        </div>
      ))}
    </dl>
  );
}
