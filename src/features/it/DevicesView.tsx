import { useState } from 'react';
import { PageHeader, PageTiles } from '../../components/PageTiles';
import { Badge, Button, Card, EmptyState, Field, inputCls, Modal, StatTile } from '../../components/ui/primitives';
import { api } from '../../api/client';
import { DEVICE_CODE_PATTERN, DIRECTION_LABEL, normalizeDeviceCode, TURNSTILE_DIRECTIONS, type Device, type DeviceKind, type TurnstileDirection } from '../../domain/devices';
import type { DepartmentId } from '../../domain/types';
import { useApp } from '../../store/appStore';
import { deptSlug } from '../manager/ManagerView';
import { UsersPanel } from '../manager/UsersPanel';

/** Pagine dell'IT */
export const IT_MACHINES = 'it-macchine';
export const IT_TURNSTILES = 'it-tornelli';
export const IT_USERS = 'users';
const machinesPage = (id: string) => `${IT_MACHINES}-${deptSlug(id)}`;
export const isItPage = (page: string | null) => !!page && (page.startsWith('it-') || page === IT_USERS);

/**
 * Area IT: codifica dell'impianto per le timbrature. Le macchine di ogni reparto hanno accanto il
 * loro totem (2° check in postazione); i tornelli dello stabilimento fanno il 1° check in ingresso
 * e in uscita. Le macchine attive diventano le postazioni del reparto.
 */
export function DevicesView({ page, onOpen, dockPages }: { page: string | null; onOpen: (id: string | null) => void; dockPages: (string | null)[] }) {
  const devices = useApp((s) => s.devices);
  const departments = useApp((s) => s.departments);
  const machines = devices.filter((d) => d.kind === 'MACCHINA');
  const turnstiles = devices.filter((d) => d.kind === 'TORNELLO');
  const back = (to: string | null, label: string, id: string) => (dockPages.includes(id) ? undefined : { onBack: () => onOpen(to), backLabel: label });

  if (page === IT_USERS)
    return (
      <div data-testid="page-users">
        <PageHeader title="Utenti" subtitle="Account HR e IT" {...back(null, 'Home', IT_USERS)} />
        <UsersPanel />
      </div>
    );

  if (page === IT_TURNSTILES)
    return (
      <div data-testid="page-it-tornelli">
        <PageHeader title="Tornelli" subtitle="1° check: ingresso e uscita dallo stabilimento" {...back(null, 'Home', IT_TURNSTILES)} />
        <DeviceList kind="TORNELLO" items={turnstiles} empty="Nessun tornello codificato: aggiungi quelli di ingresso e di uscita." />
      </div>
    );

  const dept = departments.find((d) => page === machinesPage(d.id));
  if (dept)
    return (
      <div data-testid="page-it-reparto">
        <PageHeader title={dept.id} subtitle="Macchine e totem del reparto" onBack={() => onOpen(IT_MACHINES)} backLabel="l'elenco dei reparti" />
        <DeviceList kind="MACCHINA" department={dept.id} items={machines.filter((m) => m.department === dept.id)} empty="Nessuna macchina in questo reparto: aggiungi la prima con il suo totem." />
      </div>
    );

  if (page === IT_MACHINES)
    return (
      <div data-testid="page-it-macchine">
        <PageHeader title="Macchine e totem" subtitle="Tocca un reparto per codificarne le macchine" {...back(null, 'Home', IT_MACHINES)} />
        <section aria-label="Reparti" className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {departments.map((d) => {
            const list = machines.filter((m) => m.department === d.id);
            const off = list.filter((m) => !m.active).length;
            return (
              <button
                key={d.id}
                type="button"
                onClick={() => onOpen(machinesPage(d.id))}
                data-testid={`it-dept-${deptSlug(d.id)}`}
                className="flex flex-col gap-2 rounded-2xl border border-slate-200 bg-white p-4 text-left shadow-sm transition hover:border-blue-400 hover:shadow-md focus:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 active:scale-[0.98] dark:border-slate-800 dark:bg-slate-900"
              >
                <span className="flex items-start justify-between gap-2">
                  <span className="font-semibold leading-snug">{d.id}</span>
                  <span aria-hidden className="text-2xl leading-none text-blue-600">›</span>
                </span>
                <span className="flex flex-wrap gap-1.5 text-xs">
                  <Badge tone={list.length ? 'blue' : 'amber'}>{list.length ? `${list.length} macchine · ${list.length} totem` : 'Da codificare'}</Badge>
                  {off > 0 && <Badge tone="red">{off} fuori servizio</Badge>}
                </span>
              </button>
            );
          })}
        </section>
      </div>
    );

  // home dell'IT: stato dell'impianto e passi della configurazione
  const empty = departments.filter((d) => !machines.some((m) => m.department === d.id)).length;
  return (
    <div className="space-y-4" data-testid="it-home">
      <PageHeader title="Impianto timbrature" subtitle="Area IT" />
      <div className="grid grid-cols-3 gap-3">
        <StatTile label="Macchine" value={machines.length} hint={empty ? `${empty} reparti da codificare` : 'Tutti i reparti'} tone={empty ? 'warning' : 'ok'} />
        <StatTile label="Totem" value={machines.filter((m) => m.totem).length} hint="Uno per macchina" />
        <StatTile label="Tornelli" value={turnstiles.length} hint={turnstiles.length ? 'Ingresso / uscita' : 'Da codificare'} tone={turnstiles.length ? 'ok' : 'warning'} />
      </div>
      <Card title="Configurazione iniziale">
        <ol className="list-decimal space-y-1.5 pl-5 text-sm text-slate-700 dark:text-slate-300">
          <li>In <strong>Macchine e totem</strong> codifica per ogni reparto le macchine con il totem accanto.</li>
          <li>In <strong>Tornelli</strong> codifica i tornelli di ingresso e di uscita.</li>
          <li>In <strong>Utenti</strong> crea il primo account <strong>HR</strong>: sarà l’HR a creare caporeparto, capoturno, manager e lavoratori.</li>
        </ol>
      </Card>
      <PageTiles
        onOpen={onOpen}
        tiles={[
          { id: IT_MACHINES, label: 'Macchine e totem', icon: '🏭', desc: 'Per reparto: codice macchina e del suo totem', badge: empty },
          { id: IT_TURNSTILES, label: 'Tornelli', icon: '🚪', desc: 'Ingresso e uscita dallo stabilimento', badge: turnstiles.length ? 0 : 1 },
          { id: IT_USERS, label: 'Utenti', icon: '🔑', desc: 'Account HR e IT' },
        ]}
      />
    </div>
  );
}

/** Elenco di macchine (di un reparto) o di tornelli, con aggiunta, modifica, fuori servizio ed eliminazione */
function DeviceList({ kind, department, items, empty }: { kind: DeviceKind; department?: DepartmentId; items: Device[]; empty: string }) {
  const run = useApp((s) => s.run);
  const [editing, setEditing] = useState<Device | 'new' | null>(null);
  const machine = kind === 'MACCHINA';
  const remove = (d: Device) => {
    if (window.confirm(`Eliminare ${d.code}${d.totem ? ` e il suo totem ${d.totem}` : ''} dall'elenco?`)) void run(() => api.removeDevice(d.id));
  };
  return (
    <div className="space-y-3">
      <Button className="w-full" onClick={() => setEditing('new')} data-testid="add-device">
        {machine ? '+ Nuova macchina con totem' : '+ Nuovo tornello'}
      </Button>
      {items.length === 0 ? (
        <EmptyState>{empty}</EmptyState>
      ) : (
        items.map((d) => (
          <section key={d.id} data-testid={`device-${d.code}`} className={`rounded-2xl border bg-white p-4 shadow-sm dark:bg-slate-900 ${d.active ? 'border-slate-200 dark:border-slate-800' : 'border-rose-300 dark:border-rose-800'}`}>
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <p className="font-mono text-sm font-semibold">{d.code}</p>
                {d.name && <p className="text-xs text-slate-500">{d.name}</p>}
              </div>
              <Badge tone={d.active ? 'green' : 'red'}>{d.active ? 'Attivo' : 'Fuori servizio'}</Badge>
            </div>
            <dl className="mt-2 space-y-1 text-sm">
              {machine ? (
                <div className="flex justify-between gap-2"><dt className="text-slate-500">Totem</dt><dd className="font-mono">{d.totem}</dd></div>
              ) : (
                <div className="flex justify-between gap-2"><dt className="text-slate-500">Passaggio</dt><dd>{DIRECTION_LABEL[d.direction ?? 'INGRESSO_USCITA']}</dd></div>
              )}
            </dl>
            <div className="mt-3 grid grid-cols-3 gap-2">
              <Button size="sm" variant="secondary" onClick={() => setEditing(d)} data-testid={`edit-${d.code}`}>Modifica</Button>
              <Button size="sm" variant="secondary" onClick={() => void run(() => api.updateDevice(d.id, { active: !d.active }))} data-testid={`toggle-${d.code}`}>
                {d.active ? 'Fuori servizio' : 'Riattiva'}
              </Button>
              <Button size="sm" variant="danger" onClick={() => remove(d)} data-testid={`delete-${d.code}`}>Elimina</Button>
            </div>
          </section>
        ))
      )}
      <DeviceModal kind={kind} department={department} device={editing === 'new' ? undefined : (editing ?? undefined)} open={editing !== null} onClose={() => setEditing(null)} />
    </div>
  );
}

function DeviceModal({ kind, department, device, open, onClose }: { kind: DeviceKind; department?: DepartmentId; device?: Device; open: boolean; onClose: () => void }) {
  const run = useApp((s) => s.run);
  const departments = useApp((s) => s.departments);
  const machine = kind === 'MACCHINA';
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [totem, setTotem] = useState('');
  const [dept, setDept] = useState<DepartmentId | undefined>(department);
  const [direction, setDirection] = useState<TurnstileDirection>('INGRESSO');
  const [busy, setBusy] = useState(false);
  const [loaded, setLoaded] = useState<string | null>(null);

  // apertura: valori del dispositivo da modificare o campi vuoti
  const key = open ? (device?.id ?? 'new') : null;
  if (key !== loaded) {
    setLoaded(key);
    setCode(device?.code ?? '');
    setName(device?.name ?? '');
    setTotem(device?.totem ?? '');
    setDept(device?.department ?? department);
    setDirection(device?.direction ?? 'INGRESSO');
  }

  const c = normalizeDeviceCode(code);
  const t = normalizeDeviceCode(totem);
  const codeOk = DEVICE_CODE_PATTERN.test(c);
  const totemOk = !machine || (DEVICE_CODE_PATTERN.test(t) && t !== c);
  const save = async () => {
    if (!codeOk || !totemOk) return;
    setBusy(true);
    const body = machine ? { code: c, name: name.trim(), totem: t, department: dept } : { code: c, name: name.trim(), direction };
    const ok = await run(() => (device ? api.updateDevice(device.id, body) : api.addDevice({ kind, ...body })));
    setBusy(false);
    if (ok) onClose();
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={device ? `Modifica ${device.code}` : machine ? 'Nuova macchina' : 'Nuovo tornello'}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>Annulla</Button>
          <Button onClick={() => void save()} disabled={busy || !codeOk || !totemOk} data-testid="device-save">{device ? 'Salva' : 'Codifica'}</Button>
        </>
      }
    >
      <Field label={machine ? 'Codice macchina' : 'Codice tornello'} hint={code && !codeOk ? '2–40 caratteri tra lettere, numeri, punto, trattino' : 'Lo stesso scritto sull’etichetta'}>
        {(id) => <input id={id} name="device-code" className={`${inputCls} font-mono uppercase`} value={code} placeholder={machine ? 'PRESSA-HF-01' : 'TORNELLO-NORD'} onChange={(e) => setCode(e.target.value)} />}
      </Field>
      <Field label="Descrizione (facoltativa)">
        {(id) => <input id={id} name="device-name" className={inputCls} value={name} maxLength={80} placeholder={machine ? 'Pressa idraulica 400 t' : 'Ingresso operai lato nord'} onChange={(e) => setName(e.target.value)} />}
      </Field>
      {machine ? (
        <>
          <Field label="Codice del totem accanto alla macchina" hint={totem && !totemOk ? 'Codice diverso da quello della macchina, 2–40 caratteri' : 'Il totem legge il QR del lavoratore: 2° check in postazione'}>
            {(id) => (
              <div className="flex gap-2">
                <input id={id} name="device-totem" className={`${inputCls} font-mono uppercase`} value={totem} placeholder="TOTEM-PRESSA-HF-01" onChange={(e) => setTotem(e.target.value)} />
                {c && !totem && <Button size="sm" variant="secondary" onClick={() => setTotem(`TOTEM-${c}`)}>Proponi</Button>}
              </div>
            )}
          </Field>
          {device && (
            <Field label="Reparto">
              {(id) => (
                <select id={id} name="device-department" className={inputCls} value={dept} onChange={(e) => setDept(e.target.value as DepartmentId)}>
                  {departments.map((d) => <option key={d.id}>{d.id}</option>)}
                </select>
              )}
            </Field>
          )}
        </>
      ) : (
        <Field label="Passaggio">
          {(id) => (
            <select id={id} name="device-direction" className={inputCls} value={direction} onChange={(e) => setDirection(e.target.value as TurnstileDirection)}>
              {TURNSTILE_DIRECTIONS.map((d) => <option key={d} value={d}>{DIRECTION_LABEL[d]}</option>)}
            </select>
          )}
        </Field>
      )}
    </Modal>
  );
}
