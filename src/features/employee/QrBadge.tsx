import { useEffect, useMemo, useState } from 'react';
import { QRCodeSVG } from 'qrcode.react';
import { QR_REFRESH_SECONDS } from '../../domain/constants';
import type { Department, Employee, ScanTarget } from '../../domain/types';
import { native } from '../../lib/native';
import { useApp } from '../../store/appStore';
import { Badge, Button, Card, cx, inputCls } from '../../components/ui/primitives';
import { formatDateTime, todayISO } from '../../lib/dates';

const randomToken = () => Array.from(crypto.getRandomValues(new Uint8Array(6)), (b) => b.toString(16).padStart(2, '0')).join('').toUpperCase();

const TARGETS: { id: ScanTarget; label: string; sub: string }[] = [
  { id: 'TORNELLO', label: '1° Check — Tornello', sub: 'Ingresso stabilimento' },
  { id: 'TOTEM', label: '2° Check — Totem Macchina', sub: 'Postazione produttiva' },
];

/**
 * Badge QR dinamico del lavoratore. Con canSimulate (HR) si possono registrare le
 * scansioni di tornello e totem; il dipendente mostra il codice ai lettori.
 */
export function QrBadge({ employee, department, canSimulate = false }: { employee: Employee; department: Department; canSimulate?: boolean }) {
  const registerScan = useApp((s) => s.registerScan);
  const record = useApp((s) => s.attendance[`${employee.id}|${todayISO()}`]);
  const scans = useApp((s) => s.scans);
  const [target, setTarget] = useState<ScanTarget>('TORNELLO');
  // indiretti produttivi (caporeparto, capoturno): solo tornello, nessun check in macchina
  const indirect = !!employee.indirect;
  const targets = indirect ? TARGETS.filter((t) => t.id === 'TORNELLO') : TARGETS;
  const [station, setStation] = useState(employee.station || department.stations[0] || '');
  const [token, setToken] = useState(randomToken);
  const [issuedAt, setIssuedAt] = useState(() => Date.now());
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => setStation(employee.station || department.stations[0] || ''), [employee.id, employee.station, department.stations]);
  useEffect(() => {
    if (employee.indirect) setTarget('TORNELLO');
  }, [employee.indirect]);
  // nell'app: schermo alla massima luminosità mentre il badge è visibile (lettura più sicura al tornello)
  useEffect(() => {
    native.badgeBrightness(true);
    return () => native.badgeBrightness(false);
  }, []);

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);

  // rotazione periodica del token anti-replay
  useEffect(() => {
    if (now - issuedAt >= QR_REFRESH_SECONDS * 1000) {
      setToken(randomToken());
      setIssuedAt(now);
    }
  }, [now, issuedAt]);

  const remaining = Math.max(0, QR_REFRESH_SECONDS - Math.floor((now - issuedAt) / 1000));
  const payload = useMemo(
    () => JSON.stringify({ app: 'WSP', emp: employee.id, code: employee.code, target, station: target === 'TOTEM' ? station : 'TORNELLO-INGRESSO', ts: issuedAt, token }),
    [employee.id, employee.code, target, station, issuedAt, token],
  );
  const stations = Array.from(new Set([employee.station, ...department.stations].filter(Boolean)));
  const myScans = scans.filter((s) => s.employeeId === employee.id).slice(0, 4);

  const steps = [
    { label: 'Ingresso tornello', value: record?.turnstileIn },
    ...(indirect ? [] : [{ label: `Totem ${record?.totemStation ?? (employee.station || 'macchina')}`, value: record?.totemIn }]),
    { label: 'Uscita tornello', value: record?.turnstileOut },
  ];

  return (
    <Card title="Il tuo badge" subtitle={`QR dinamico: si rinnova ogni ${QR_REFRESH_SECONDS} secondi · ${indirect ? 'solo tornello (indiretto produttivo)' : 'tornello + totem macchina'}`}>
      <div className="mb-4 flex items-center justify-between gap-3 rounded-xl bg-brand-600 px-4 py-3 text-white" data-testid="employee-badge">
        <div className="min-w-0">
          <p className="text-[11px] uppercase tracking-wide text-white/80">Codice dipendente</p>
          <p className="font-mono text-2xl font-bold tracking-wider" data-testid="employee-code">{employee.code}</p>
        </div>
        <div className="min-w-0 text-right text-sm">
          <p className="truncate font-semibold">{employee.name}</p>
          <p className="truncate text-xs text-white/80">{employee.department}</p>
        </div>
      </div>
      {indirect ? (
        <p className="mb-4 rounded-xl bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:bg-amber-950/40 dark:text-amber-200" data-testid="indirect-note">
          {employee.role}: personale indiretto produttivo. Timbri ingresso e uscita al tornello, senza check al totem macchina.
        </p>
      ) : (
      <div className="mb-4 grid grid-cols-2 gap-1 rounded-xl bg-slate-100 p-1 dark:bg-slate-800" role="tablist">
        {targets.map((t) => (
          <button
            key={t.id}
            role="tab"
            type="button"
            aria-selected={target === t.id}
            onClick={() => setTarget(t.id)}
            className={cx('rounded-lg px-2 py-2 text-left text-xs transition sm:text-sm', target === t.id ? 'bg-white font-semibold shadow dark:bg-slate-900' : 'text-slate-600 dark:text-slate-400')}
          >
            {t.label}
            <span className="block text-[11px] font-normal text-slate-500">{t.sub}</span>
          </button>
        ))}
      </div>
      )}

      <div className="flex flex-col items-center gap-3 sm:flex-row sm:items-start">
        <div className="rounded-2xl bg-white p-3 ring-1 ring-slate-200" data-testid="qr-code" data-token={token}>
          <QRCodeSVG value={payload} size={208} level="M" marginSize={0} />
        </div>
        <div className="w-full min-w-0 flex-1 space-y-3">
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <Badge tone="blue">Token {token}</Badge>
            <Badge tone={remaining <= 5 ? 'amber' : 'slate'}>⟳ {remaining}s</Badge>
          </div>
          <div className="h-1.5 overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
            <div className="h-full bg-brand-500 transition-all duration-1000 ease-linear" style={{ width: `${(remaining / QR_REFRESH_SECONDS) * 100}%` }} />
          </div>
          {canSimulate && target === 'TOTEM' && (
            <div>
              <label htmlFor="totem-station" className="mb-1 block text-xs font-medium text-slate-600">Totem / postazione</label>
              <select id="totem-station" className={inputCls} value={station} onChange={(e) => setStation(e.target.value)}>
                {stations.map((s) => <option key={s}>{s}</option>)}
              </select>
            </div>
          )}
          {canSimulate ? (
            <div className="flex flex-wrap gap-2">
            <Button data-testid="scan-turnstile" variant={target === 'TORNELLO' ? 'primary' : 'secondary'} onClick={() => registerScan(employee.id, 'TORNELLO', token)}>
              {record?.turnstileIn && !record.turnstileOut ? 'Simula uscita tornello' : 'Simula scansione tornello'}
            </Button>
            {!indirect && (
              <Button data-testid="scan-totem" variant={target === 'TOTEM' ? 'primary' : 'secondary'} onClick={() => registerScan(employee.id, 'TOTEM', token, station)}>
                Simula scansione totem
              </Button>
            )}
          </div>
          ) : (
            <p className="text-xs text-slate-500" data-testid="qr-hint">
              {indirect
                ? 'Mostra il codice al lettore del tornello in ingresso e in uscita: la timbratura compare qui sotto.'
                : 'Mostra il codice al lettore del tornello (1° check) e al totem della tua postazione (2° check): la timbratura compare qui sotto.'}
            </p>
          )}
        </div>
      </div>

      <ol className={cx('mt-5 grid gap-2', indirect ? 'grid-cols-2' : 'grid-cols-3')} data-testid="today-log">
        {steps.map((s) => (
          <li key={s.label} className={cx('rounded-xl p-2.5 text-center ring-1', s.value ? 'bg-emerald-50 ring-emerald-200 dark:bg-emerald-900/30 dark:ring-emerald-800' : 'bg-slate-50 ring-slate-200 dark:bg-slate-800/50 dark:ring-slate-700')}>
            <p className="truncate text-[11px] text-slate-500">{s.label}</p>
            <p className="font-mono text-sm font-semibold">{s.value ? `✓ ${s.value}` : '—'}</p>
          </li>
        ))}
      </ol>
      {myScans.length > 0 && (
        <ul className="mt-3 space-y-1 text-xs text-slate-500">
          {myScans.map((s) => (
            <li key={s.id} className="flex justify-between gap-2">
              <span>{s.target === 'TORNELLO' ? 'Tornello' : `Totem ${s.station}`} · token {s.token}</span>
              <span className="tabular-nums">{formatDateTime(s.at)}</span>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
