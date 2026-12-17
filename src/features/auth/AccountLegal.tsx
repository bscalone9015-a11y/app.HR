import { useEffect, useState } from 'react';
import { Button, Field, inputCls, Modal } from '../../components/ui/primitives';
import { privacySections, PRIVACY_UPDATED } from '../../domain/privacy';
import { useApp } from '../../store/appStore';

/** Informativa privacy dentro l'app (App Store e Play Store chiedono che sia raggiungibile dall'app) */
export function PrivacyModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const company = useApp((s) => s.authConfig?.company);
  return (
    <Modal open={open} onClose={onClose} title="Informativa privacy" footer={<Button onClick={onClose}>Ho capito</Button>}>
      <div className="max-h-[60vh] space-y-3 overflow-y-auto pr-1 text-sm" data-testid="privacy-text">
        <p className="text-xs text-slate-500">Aggiornata il {PRIVACY_UPDATED}</p>
        {privacySections(company).map((s) => (
          <section key={s.title}>
            <h3 className="font-semibold">{s.title}</h3>
            {s.paragraphs.map((p) => <p key={p} className="mt-1 text-slate-600 dark:text-slate-300">{p}</p>)}
          </section>
        ))}
      </div>
    </Modal>
  );
}

/**
 * Elimina il proprio account (obbligatorio per gli store): conferma con la password.
 * Sparisce l'accesso; la scheda di lavoro resta all'ufficio HR per gli obblighi di legge.
 */
export function DeleteAccountModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const deleteAccount = useApp((s) => s.deleteAccount);
  const hasEmployee = useApp((s) => !!s.user?.employeeId);
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (open) setPassword('');
  }, [open]);

  const remove = async () => {
    setBusy(true);
    const ok = await deleteAccount(password);
    setBusy(false);
    if (ok) onClose();
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Elimina account"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>Annulla</Button>
          <Button variant="danger" onClick={() => void remove()} disabled={busy || !password} data-testid="confirm-delete-account">
            {busy ? 'Eliminazione…' : 'Elimina il mio account'}
          </Button>
        </>
      }
    >
      <p className="text-sm">
        Il tuo account viene cancellato subito: password, accessi aperti e Face ID / impronta. Non potrai più entrare in WorkShift Pro con questi dati.
      </p>
      {hasEmployee && (
        <p className="rounded-xl bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:bg-amber-950/40 dark:text-amber-200">
          La tua scheda di lavoro (matricola, presenze, turni, buste paga) resta all’ufficio HR, che deve conservarla per legge.
        </p>
      )}
      <Field label="Scrivi la tua password per confermare">
        {(id) => <input id={id} type="password" autoComplete="current-password" className={inputCls} value={password} onChange={(e) => setPassword(e.target.value)} data-testid="delete-account-password" />}
      </Field>
    </Modal>
  );
}
