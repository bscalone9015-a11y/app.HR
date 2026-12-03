import { useCallback, useEffect, useMemo, useState } from 'react';
import { api, ApiError } from '../../api/client';
import type { CreateUserInput, UserAccount } from '../../domain/api';
import { ROLE_LABEL, ROLES, type Role } from '../../domain/permissions';
import { DEPARTMENT_IDS, type DepartmentId } from '../../domain/types';
import { useApp } from '../../store/appStore';
import { toast } from '../../store/toastStore';
import { Badge, Button, Card, EmptyState, Field, inputCls, Modal, TableWrap, td, th } from '../../components/ui/primitives';
import { formatDateTime } from '../../lib/dates';
import { EMAIL_ERROR, isValidEmail, isValidPhone, PHONE_ERROR } from '../../domain/contacts';

const ROLE_TONE = { DIPENDENTE: 'slate', CAPOREPARTO: 'blue', HR: 'violet' } as const;

/** HR: gestione account e accessi */
export function UsersPanel() {
  const employees = useApp((s) => s.employees);
  const run = useApp((s) => s.run);
  const me = useApp((s) => s.user);
  const [users, setUsers] = useState<UserAccount[] | null>(null);
  const [filter, setFilter] = useState<Role | 'ALL'>('ALL');
  const [q, setQ] = useState('');
  const [createOpen, setCreateOpen] = useState(false);
  const [resetFor, setResetFor] = useState<UserAccount | null>(null);

  const load = useCallback(async () => {
    try {
      setUsers(await api.users());
    } catch (err) {
      if (err instanceof ApiError && err.status !== 401) toast.error(err.notice.title, err.notice.message);
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  const nameOf = (id?: string) => employees.find((e) => e.id === id)?.name;
  const shown = useMemo(
    () =>
      (users ?? []).filter(
        (u) => (filter === 'ALL' || u.role === filter) && `${u.username} ${u.displayName} ${u.department ?? ''}`.toLowerCase().includes(q.toLowerCase()),
      ),
    [users, filter, q],
  );
  const withoutAccount = employees.filter((e) => !(users ?? []).some((u) => u.employeeId === e.id));

  const toggle = async (u: UserAccount) => {
    if (await run(() => api.updateUser(u.id, { active: !u.active }))) void load();
  };

  return (
    <Card
      title="Utenti & Accessi"
      subtitle={users ? `${users.length} account · ${withoutAccount.length} lavoratori senza accesso` : 'Caricamento…'}
      actions={<Button onClick={() => setCreateOpen(true)} data-testid="add-user">+ Nuovo accesso</Button>}
    >
      <div className="mb-3 flex flex-wrap gap-2">
        <select aria-label="Filtro ruolo" className={`${inputCls} w-auto`} value={filter} onChange={(e) => setFilter(e.target.value as Role | 'ALL')}>
          <option value="ALL">Tutti i ruoli</option>
          {ROLES.map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}
        </select>
        <input aria-label="Cerca account" className={`${inputCls} sm:max-w-xs`} placeholder="Cerca utente, nome, reparto…" value={q} onChange={(e) => setQ(e.target.value)} />
      </div>
      {!users ? null : shown.length === 0 ? (
        <EmptyState>Nessun account trovato.</EmptyState>
      ) : (
        <TableWrap>
          <thead><tr><th className={th}>Utente</th><th className={th}>Nome</th><th className={th}>Contatti</th><th className={th}>Ruolo</th><th className={th}>Perimetro</th><th className={th}>Stato</th><th className={th}>Creato</th><th className={th} /></tr></thead>
          <tbody className="divide-y divide-slate-100 dark:divide-slate-800" data-testid="users-table">
            {shown.map((u) => (
              <tr key={u.id} className={u.active ? '' : 'opacity-60'}>
                <td className={`${td} font-mono text-xs`}>{u.username}</td>
                <td className={td}>
                  {u.displayName}
                  {!u.onboarded && <Badge tone="amber" className="ml-2">questionario da compilare</Badge>}
                </td>
                <td className={`${td} text-xs`}>
                  {u.phone || u.email ? (
                    <>
                      {u.phone && <a className="block text-brand-700 hover:underline dark:text-sky-300" href={`tel:${u.phone}`}>{u.phone}</a>}
                      {u.email && <a className="block text-brand-700 hover:underline dark:text-sky-300" href={`mailto:${u.email}`}>{u.email}</a>}
                    </>
                  ) : (
                    <span className="text-slate-400">—</span>
                  )}
                </td>
                <td className={td}><Badge tone={ROLE_TONE[u.role]}>{ROLE_LABEL[u.role]}</Badge></td>
                <td className={`${td} text-xs`}>{u.role === 'HR' ? 'Tutti i reparti' : u.role === 'CAPOREPARTO' ? u.department : nameOf(u.employeeId) ?? '—'}</td>
                <td className={td}>{u.active ? <Badge tone="green">Attivo</Badge> : <Badge tone="red">Disattivato</Badge>}</td>
                <td className={`${td} text-xs text-slate-500`}>{formatDateTime(u.createdAt)}</td>
                <td className={`${td} text-right`}>
                  <div className="flex justify-end gap-1.5">
                    <Button size="sm" variant="secondary" onClick={() => setResetFor(u)}>Reimposta password</Button>
                    <Button size="sm" variant={u.active ? 'danger' : 'success'} disabled={u.id === me?.id} onClick={() => void toggle(u)}>
                      {u.active ? 'Disattiva' : 'Riattiva'}
                    </Button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </TableWrap>
      )}
      <CreateUserModal open={createOpen} onClose={() => setCreateOpen(false)} onCreated={() => void load()} candidates={withoutAccount} />
      <ResetPasswordModal user={resetFor} onClose={() => setResetFor(null)} />
    </Card>
  );
}

function CreateUserModal({ open, onClose, onCreated, candidates }: { open: boolean; onClose: () => void; onCreated: () => void; candidates: { id: string; name: string; code: string; department: DepartmentId }[] }) {
  const run = useApp((s) => s.run);
  const blank = (): CreateUserInput => ({ username: '', displayName: '', password: '', phone: '', email: '', role: 'DIPENDENTE', employeeId: candidates[0]?.id, department: DEPARTMENT_IDS[0] });
  const [form, setForm] = useState<CreateUserInput>(blank);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (open) setForm(blank());
    // il form si azzera solo all'apertura
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const set = <K extends keyof CreateUserInput>(k: K, v: CreateUserInput[K]) => setForm((f) => ({ ...f, [k]: v }));
  const pickEmployee = (id: string) => {
    const e = candidates.find((c) => c.id === id);
    setForm((f) => ({ ...f, employeeId: id, username: f.username || (e?.code.toLowerCase() ?? ''), displayName: e?.name ?? f.displayName }));
  };

  const [touched, setTouched] = useState(false);
  useEffect(() => setTouched(false), [open]);
  const phoneOk = isValidPhone(form.phone);
  const emailOk = isValidEmail(form.email);
  const save = async () => {
    setTouched(true);
    if (!phoneOk || !emailOk) return;
    setBusy(true);
    const body: CreateUserInput = {
      ...form,
      employeeId: form.role === 'DIPENDENTE' ? form.employeeId : undefined,
      department: form.role === 'CAPOREPARTO' ? form.department : undefined,
    };
    const ok = await run(() => api.createUser(body));
    setBusy(false);
    if (ok) {
      onCreated();
      onClose();
    }
  };

  return (
    <Modal open={open} onClose={onClose} title="Nuovo accesso" footer={<><Button variant="secondary" onClick={onClose}>Annulla</Button><Button onClick={() => void save()} disabled={busy} data-testid="save-user">{busy ? 'Creazione…' : 'Crea accesso'}</Button></>}>
      <Field label="Ruolo">
        {(id) => (
          <select id={id} className={inputCls} value={form.role} onChange={(e) => set('role', e.target.value as Role)}>
            {ROLES.map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}
          </select>
        )}
      </Field>
      {form.role === 'DIPENDENTE' && (
        <Field label="Lavoratore collegato" hint={candidates.length ? undefined : 'Tutti i lavoratori hanno già un accesso.'}>
          {(id) => (
            <select id={id} className={inputCls} value={form.employeeId ?? ''} onChange={(e) => pickEmployee(e.target.value)}>
              {candidates.map((e) => <option key={e.id} value={e.id}>{e.name} · {e.code} · {e.department}</option>)}
            </select>
          )}
        </Field>
      )}
      {form.role === 'CAPOREPARTO' && (
        <Field label="Reparto gestito">
          {(id) => (
            <select id={id} className={inputCls} value={form.department} onChange={(e) => set('department', e.target.value as DepartmentId)}>
              {DEPARTMENT_IDS.map((d) => <option key={d}>{d}</option>)}
            </select>
          )}
        </Field>
      )}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Field label="Nome utente" hint="Minuscole, numeri, punto o trattino">{(id) => <input id={id} name="new-username" autoCapitalize="none" className={`${inputCls} font-mono`} value={form.username} onChange={(e) => set('username', e.target.value.toLowerCase())} />}</Field>
        <Field label="Nome visualizzato">{(id) => <input id={id} className={inputCls} value={form.displayName} onChange={(e) => set('displayName', e.target.value)} />}</Field>
      </div>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Field label="Telefono (obbligatorio)" hint={touched && !phoneOk ? PHONE_ERROR : undefined}>
          {(id) => <input id={id} name="new-phone" type="tel" inputMode="tel" placeholder="+39 333 1234567" aria-invalid={touched && !phoneOk} className={inputCls} value={form.phone} onChange={(e) => set('phone', e.target.value)} />}
        </Field>
        <Field label="E-mail (obbligatoria)" hint={touched && !emailOk ? EMAIL_ERROR : undefined}>
          {(id) => <input id={id} name="new-email" type="email" inputMode="email" autoCapitalize="none" placeholder="nome@azienda.it" aria-invalid={touched && !emailOk} className={inputCls} value={form.email} onChange={(e) => set('email', e.target.value)} />}
        </Field>
      </div>
      <Field label="Password iniziale" hint="Almeno 8 caratteri: comunicala all'utente, che potrà cambiarla dal menu">
        {(id) => <input id={id} name="new-password" type="password" autoComplete="new-password" className={inputCls} value={form.password} onChange={(e) => set('password', e.target.value)} />}
      </Field>
    </Modal>
  );
}

function ResetPasswordModal({ user, onClose }: { user: UserAccount | null; onClose: () => void }) {
  const run = useApp((s) => s.run);
  const [password, setPassword] = useState('');
  useEffect(() => setPassword(''), [user]);
  const save = async () => {
    if (!user) return;
    if (await run(() => api.updateUser(user.id, { password }))) onClose();
  };
  return (
    <Modal open={user !== null} onClose={onClose} title={`Reimposta password — ${user?.username ?? ''}`} footer={<><Button variant="secondary" onClick={onClose}>Annulla</Button><Button onClick={() => void save()} disabled={password.length < 8}>Reimposta</Button></>}>
      <p className="text-sm text-slate-600 dark:text-slate-400">Le sessioni aperte di {user?.displayName} verranno chiuse.</p>
      <Field label="Nuova password" hint="Almeno 8 caratteri">{(id) => <input id={id} type="password" autoComplete="new-password" className={inputCls} value={password} onChange={(e) => setPassword(e.target.value)} />}</Field>
    </Modal>
  );
}
