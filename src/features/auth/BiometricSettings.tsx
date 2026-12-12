import { useCallback, useEffect, useState } from 'react';
import { api, ApiError } from '../../api/client';
import { Button, Modal } from '../../components/ui/primitives';
import type { BiometricDevice } from '../../domain/api';
import { biometricAvailable, biometricErrorMessage, biometricName, createBiometricKey, rememberBiometricUser } from '../../lib/biometric';
import { isNativeApp, native, nativeInfo, takeCredentials } from '../../lib/native';
import { formatDateTime } from '../../lib/dates';
import { useApp } from '../../store/appStore';
import { toast } from '../../store/toastStore';
import { FaceIdIcon } from './LoginPage';

/** Attiva la passkey del dispositivo: Face ID / impronta al posto della password */
async function enroll(run: ReturnType<typeof useApp.getState>['run'], displayName: string): Promise<boolean> {
  // app Android / iOS: credenziali nel portachiavi del telefono, sbloccate da Face ID / impronta
  if (isNativeApp()) {
    const creds = takeCredentials();
    if (!creds) {
      toast.info('Serve la password', 'Esci ed entra con la password, poi attiva l\'accesso biometrico.');
      return false;
    }
    try {
      await native.bioEnable(creds.username, creds.password, displayName);
      rememberBiometricUser(displayName);
      toast.success(`${biometricName()} attivato`, 'Dal prossimo accesso entri senza password.');
      return true;
    } catch (err) {
      toast.error('Attivazione non riuscita', err instanceof Error ? err.message : undefined);
      return false;
    }
  }
  try {
    const options = await api.biometricRegisterOptions();
    const key = await createBiometricKey(options);
    const ok = await run(() => api.biometricRegister(key));
    if (ok) rememberBiometricUser(displayName);
    return ok;
  } catch (err) {
    if (err instanceof ApiError) toast.error(err.notice.title, err.notice.message);
    else toast.error('Attivazione non riuscita', biometricErrorMessage(err));
    return false;
  }
}

/** Menu utente › Face ID / impronta */
export function BiometricSettings({ open, onClose }: { open: boolean; onClose: () => void }) {
  const run = useApp((s) => s.run);
  const user = useApp((s) => s.user);
  const [devices, setDevices] = useState<BiometricDevice[] | null>(null);
  const [available, setAvailable] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    if (isNativeApp()) {
      void native.bioStatus().then(
        (s) => setDevices(s.enrolled ? [{ id: 'native', label: nativeInfo()?.platform === 'ios' ? 'Questo iPhone' : 'Questo telefono Android', createdAt: s.enabledAt ?? new Date().toISOString() } as BiometricDevice] : []),
        () => setDevices([]),
      );
      return;
    }
    void api.biometricDevices().then(setDevices, () => setDevices([]));
  }, []);
  useEffect(() => {
    if (!open) return;
    load();
    void biometricAvailable().then(setAvailable);
  }, [open, load]);

  const activate = async () => {
    if (!user) return;
    setBusy(true);
    if (await enroll(run, user.displayName)) load();
    setBusy(false);
  };
  const remove = async () => {
    setBusy(true);
    if (isNativeApp() ? await native.bioDisable().then(() => true, () => false) : await run(() => api.biometricRemove())) {
      rememberBiometricUser(null);
      load();
    }
    setBusy(false);
  };

  return (
    <Modal open={open} onClose={onClose} title={biometricName()}>
      <div className="flex items-start gap-3" data-testid="biometric-settings">
        <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-brand-50 text-brand-700 dark:bg-sky-900/40 dark:text-sky-300"><FaceIdIcon /></span>
        <p className="text-sm text-slate-600 dark:text-slate-300">
          {isNativeApp()
            ? `Accedi con ${biometricName()}, senza digitare la password. Le credenziali restano cifrate nel portachiavi del telefono e si sbloccano solo con ${biometricName()}.`
            : "Accedi guardando il telefono o appoggiando il dito, senza digitare la password. Il volto e l'impronta restano sul dispositivo: all'app arriva solo una firma digitale."}
        </p>
      </div>
      {devices === null ? (
        <p className="text-sm text-slate-500">Caricamento…</p>
      ) : devices.length === 0 ? (
        <p className="rounded-xl bg-slate-50 px-3 py-2 text-sm text-slate-600 dark:bg-slate-800/60 dark:text-slate-300">Nessun dispositivo attivo.</p>
      ) : (
        <ul className="divide-y divide-slate-100 rounded-xl border border-slate-200 text-sm dark:divide-slate-800 dark:border-slate-700" data-testid="biometric-devices">
          {devices.map((d) => (
            <li key={d.id} className="flex items-center justify-between gap-2 px-3 py-2">
              <span className="font-medium">{d.label}</span>
              <span className="text-xs text-slate-500">{d.lastUsedAt ? `ultimo accesso ${formatDateTime(d.lastUsedAt)}` : `attivato ${formatDateTime(d.createdAt)}`}</span>
            </li>
          ))}
        </ul>
      )}
      {available === false && (
        <p className="rounded-xl bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:bg-amber-950/40 dark:text-amber-200" data-testid="biometric-unavailable">
          {isNativeApp()
            ? `${biometricName()} non è configurato su questo telefono: attivalo nelle impostazioni del telefono e riapri l'app.`
            : "Su questo dispositivo o in questa pagina Face ID / impronta non sono disponibili. Apri l'app dal suo indirizzo (HTTPS) su un telefono con sblocco biometrico attivo."}
        </p>
      )}
      <div className="flex flex-wrap justify-end gap-2">
        {devices && devices.length > 0 && <Button variant="danger" onClick={() => void remove()} disabled={busy}>{isNativeApp() ? 'Disattiva su questo telefono' : 'Disattiva su tutti i dispositivi'}</Button>}
        <Button onClick={() => void activate()} disabled={busy || !available} data-testid="biometric-activate">
          {busy ? 'Attendere…' : 'Attiva su questo dispositivo'}
        </Button>
      </div>
    </Modal>
  );
}

const DISMISS_KEY = 'wsp-biometric-offer-dismissed';

/** Dopo un accesso con password: proposta di attivare Face ID / impronta, se il dispositivo li ha */
export function BiometricOffer() {
  const run = useApp((s) => s.run);
  const user = useApp((s) => s.user);
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let dismissed = false;
    try {
      dismissed = localStorage.getItem(DISMISS_KEY) === user?.id;
    } catch {
      /* archiviazione non disponibile */
    }
    if (dismissed || !user) return;
    let alive = true;
    void biometricAvailable().then(async (ok) => {
      if (!ok || !alive) return;
      if (isNativeApp()) {
        const s = await native.bioStatus().catch(() => null);
        if (alive && s && !s.enrolled && takeCredentials()) setShow(true);
        return;
      }
      const list = await api.biometricDevices().catch(() => null);
      if (alive && list && list.length === 0) setShow(true);
    });
    return () => {
      alive = false;
    };
  }, [user]);

  if (!show || !user) return null;
  const dismiss = () => {
    try {
      localStorage.setItem(DISMISS_KEY, user.id);
    } catch {
      /* archiviazione non disponibile */
    }
    setShow(false);
  };
  return (
    <div className="mb-4 flex flex-wrap items-center gap-3 rounded-2xl border border-brand-100 bg-brand-50 p-3 text-sm dark:border-sky-900 dark:bg-sky-950/40" data-testid="biometric-offer">
      <span className="text-brand-700 dark:text-sky-300"><FaceIdIcon /></span>
      <p className="min-w-0 flex-1">La prossima volta accedi con <strong>{biometricName()}</strong>, senza password.</p>
      <div className="flex gap-2">
        <Button size="sm" variant="ghost" onClick={dismiss}>Non ora</Button>
        <Button
          size="sm"
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            if (await enroll(run, user.displayName)) setShow(false);
            setBusy(false);
          }}
        >
          Attiva
        </Button>
      </div>
    </div>
  );
}
