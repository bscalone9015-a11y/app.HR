import { useEffect, useMemo, useRef, useState } from 'react';
import type { Department, Employee } from '../../domain/types';
import { useApp } from '../../store/appStore';
import { Badge, Card, EmptyState, inputCls, TableWrap, td, th } from '../../components/ui/primitives';
import { formatDateTime } from '../../lib/dates';
import { QrBadge } from '../employee/QrBadge';

/** Minuscole e senza accenti, per cercare "nicolo" e trovare "Nicolò" */
const norm = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

/** Campo di ricerca: scrivendo il nome l'elenco del reparto si filtra da solo; un tocco sceglie il lavoratore */
function EmployeeSearch({ roster, selected, onSelect }: { roster: Employee[]; selected?: Employee; onSelect: (id: string) => void }) {
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const q = norm(query.trim());
  const matches = q ? roster.filter((e) => norm(e.name).includes(q)) : roster;
  const choose = (e: Employee) => {
    onSelect(e.id);
    setQuery('');
    setOpen(false);
    input.current?.blur();
  };
  return (
    <div>
      <label htmlFor="scan-employee-search" className="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-400">Lavoratore da timbrare</label>
      <input
        ref={input}
        id="scan-employee-search"
        type="search"
        inputMode="search"
        autoComplete="off"
        autoCorrect="off"
        spellCheck={false}
        role="combobox"
        aria-expanded={open}
        aria-controls="scan-employee-list"
        data-testid="scan-employee"
        className={`${inputCls} text-base`}
        placeholder={selected ? selected.name : 'Scrivi il nome…'}
        value={open ? query : selected?.name ?? ''}
        onFocus={() => { setQuery(''); setOpen(true); }}
        onBlur={() => setOpen(false)}
        onChange={(e) => { setQuery(e.target.value); setOpen(true); }}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && matches[0]) { e.preventDefault(); choose(matches[0]); }
          if (e.key === 'Escape') { setOpen(false); input.current?.blur(); }
        }}
      />
      {open && (
        <ul
          id="scan-employee-list"
          role="listbox"
          data-testid="scan-employee-list"
          aria-label="Lavoratori del reparto"
          className="mt-1 max-h-72 overflow-y-auto overscroll-contain rounded-xl border border-slate-200 bg-white py-1 shadow-lg dark:border-slate-700 dark:bg-slate-900"
          // il tocco sull'elenco non deve chiuderlo prima della scelta
          onMouseDown={(e) => e.preventDefault()}
        >
          {matches.length === 0 ? (
            <li className="px-3 py-2.5 text-sm text-slate-500">Nessun nome trovato</li>
          ) : (
            matches.map((e) => (
              <li key={e.id} role="option" aria-selected={e.id === selected?.id}>
                <button
                  type="button"
                  onClick={() => choose(e)}
                  className={`block w-full px-3 py-2.5 text-left text-base hover:bg-slate-50 dark:hover:bg-slate-800 ${e.id === selected?.id ? 'font-semibold text-brand-700 dark:text-sky-300' : ''}`}
                >
                  {e.name}
                </button>
              </li>
            ))
          )}
        </ul>
      )}
    </div>
  );
}

/** HR: postazione di gestione timbrature QR (tornello + totem) per il reparto selezionato */
export function ScanStationPanel({ department }: { department: Department }) {
  const employees = useApp((s) => s.employees);
  const scans = useApp((s) => s.scans);
  // solo i nomi, in ordine alfabetico
  const roster = useMemo(
    () => employees.filter((e) => e.department === department.id).sort((a, b) => a.name.localeCompare(b.name, 'it')),
    [employees, department.id],
  );
  const [employeeId, setEmployeeId] = useState(roster[0]?.id ?? '');
  useEffect(() => {
    if (!roster.some((e) => e.id === employeeId)) setEmployeeId(roster[0]?.id ?? '');
  }, [roster, employeeId]);

  const employee = roster.find((e) => e.id === employeeId);
  const ids = new Set(roster.map((e) => e.id));
  const nameOf = (id: string) => employees.find((e) => e.id === id)?.name ?? id;
  const deptScans = scans.filter((s) => ids.has(s.employeeId)).slice(0, 15);

  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
      <div className="space-y-3">
        <Card title="Gestione timbrature QR" subtitle="Registra il 1° check (tornello) e il 2° check (totem macchina) leggendo il badge del lavoratore">
          {roster.length === 0 ? (
            <EmptyState>Nessun lavoratore nel reparto.</EmptyState>
          ) : (
            <EmployeeSearch roster={roster} selected={employee} onSelect={setEmployeeId} />
          )}
        </Card>
        {employee && <QrBadge employee={employee} department={department} canSimulate />}
      </div>
      <Card title="Ultime scansioni del reparto" subtitle={`${deptScans.length} eventi recenti`}>
        {deptScans.length === 0 ? (
          <EmptyState>Nessuna scansione registrata.</EmptyState>
        ) : (
          <TableWrap>
            <thead><tr><th className={th}>Ora</th><th className={th}>Lavoratore</th><th className={th}>Lettore</th><th className={th}>Token</th></tr></thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800" data-testid="scan-log">
              {deptScans.map((s) => (
                <tr key={s.id}>
                  <td className={`${td} tabular-nums`}>{formatDateTime(s.at)}</td>
                  <td className={td}>{nameOf(s.employeeId)}</td>
                  <td className={td}><Badge tone={s.target === 'TORNELLO' ? 'blue' : 'green'}>{s.target === 'TORNELLO' ? 'Tornello' : `Totem ${s.station}`}</Badge></td>
                  <td className={`${td} font-mono text-xs`}>{s.token}</td>
                </tr>
              ))}
            </tbody>
          </TableWrap>
        )}
      </Card>
    </div>
  );
}
