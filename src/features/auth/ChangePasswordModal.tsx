import { useEffect, useState } from 'react';
import { useApp } from '../../store/appStore';
import { toast } from '../../store/toastStore';
import { Button, Field, inputCls, Modal } from '../../components/ui/primitives';

export function ChangePasswordModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const changePassword = useApp((s) => s.changePassword);
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (open) {
      setCurrent('');
      setNext('');
      setConfirm('');
    }
  }, [open]);

  const save = async () => {
    if (next.length < 8) return toast.error('Password troppo corta', 'Almeno 8 caratteri.');
    if (next !== confirm) return toast.error('Le password non coincidono');
    setBusy(true);
    const ok = await changePassword(current, next);
    setBusy(false);
    if (ok) onClose();
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Cambia password"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>Annulla</Button>
          <Button onClick={() => void save()} disabled={busy || !current || !next}>{busy ? 'Salvataggio…' : 'Aggiorna password'}</Button>
        </>
      }
    >
      <Field label="Password attuale">{(id) => <input id={id} type="password" autoComplete="current-password" className={inputCls} value={current} onChange={(e) => setCurrent(e.target.value)} />}</Field>
      <Field label="Nuova password" hint="Almeno 8 caratteri">{(id) => <input id={id} type="password" autoComplete="new-password" className={inputCls} value={next} onChange={(e) => setNext(e.target.value)} />}</Field>
      <Field label="Conferma nuova password">{(id) => <input id={id} type="password" autoComplete="new-password" className={inputCls} value={confirm} onChange={(e) => setConfirm(e.target.value)} />}</Field>
    </Modal>
  );
}
