import { useCallback, useEffect, useMemo, useState } from 'react';
import { api, ApiError } from '../../api/client';
import type { CreateUserInput, UserAccount } from '../../domain/api';
import { ROLE_LABEL, ROLES, type Role } from '../../domain/permissions';
import type { DepartmentId } from '../../domain/types';
import { useApp } from '../../store/appStore';
import { toast } from '../../store/toastStore';
import { Badge, Button, Card, EmptyState, Field, inputCls, Modal, TableWrap, td, th } from '../../components/ui/primitives';
import { formatDateTime } from '../../lib/dates';
import { EMAIL_ERROR, isValidEmail, isValidPhone, joinName, PHONE_ERROR, splitName } from '../../domain/contacts';
import { ChoiceAnswer, PhoneAnswer, QuestionFlow, Summary, TextAnswer, type Question } from '../../components/QuestionFlow';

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

/** Suggerimento di nome utente da nome e cognome ("Mario De Rossi" → "mario.derossi") */
const suggestUsername = (first: string, last: string) =>
  [first, last]
    .map((p) => p.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]/g, ''))
    .filter(Boolean)
    .join('.')
    .slice(0, 40);

type Candidate = { id: string; name: string; code: string; department: DepartmentId; role: string; station: string };

/**
 * Nuovo accesso, una domanda alla volta. Per il dipendente il reparto scelto aggiorna
 * subito il listone: nuovo lavoratore con matricola automatica, oppure uno già censito senza accesso.
 */
function CreateUserModal({ open, onClose, onCreated, candidates }: { open: boolean; onClose: () => void; onCreated: () => void; candidates: Candidate[] }) {
  const run = useApp((s) => s.run);
  const departments = useApp((s) => s.departments);
  const employees = useApp((s) => s.employees);
  const [role, setRole] = useState<Role | undefined>();
  const [linked, setLinked] = useState<string | undefined>();
  const [firstName, setFirstName] = useState('');
  const [lastName, setLastName] = useState('');
  const [prefix, setPrefix] = useState('+39');
  const [number, setNumber] = useState('');
  const [email, setEmail] = useState('');
  const [department, setDepartment] = useState<DepartmentId | undefined>();
  const [jobRole, setJobRole] = useState('');
  const [station, setStation] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [round, setRound] = useState(0);

  useEffect(() => {
    if (!open) return;
    setRole(undefined); setLinked(undefined); setFirstName(''); setLastName(''); setPrefix('+39'); setNumber(''); setEmail('');
    setDepartment(undefined); setJobRole(''); setStation(''); setUsername(''); setPassword('');
    setRound((r) => r + 1); // ricomincia dalla prima domanda
  }, [open]);

  const isEmployee = role === 'DIPENDENTE';
  const dept = departments.find((d) => d.id === department);
  const linkedEmployee = candidates.find((c) => c.id === linked);
  const phone = `${prefix}${number.replace(/\s/g, '')}`;
  const nextCode = `EMP-${employees.reduce((m, e) => Math.max(m, Number(e.code.replace(/\D/g, '')) || 0), 89000) + 1}`;
  const code = linkedEmployee?.code ?? nextCode;
  const keepCurrent = (list: string[] = [], current?: string) => (current && linkedEmployee?.department === department && !list.includes(current) ? [current, ...list] : list);

  const pickRole = (r: Role) => {
    setRole(r);
    if (r !== 'DIPENDENTE') setLinked(undefined);
  };
  const pickLinked = (id: string) => {
    const c = candidates.find((x) => x.id === id);
    setLinked(c?.id);
    if (c) {
      const n = splitName(c.name);
      setFirstName(n.firstName); setLastName(n.lastName); setDepartment(c.department); setJobRole(c.role); setStation(c.station);
    }
  };
  const pickDepartment = (id: DepartmentId) => {
    const d = departments.find((x) => x.id === id);
    setDepartment(id);
    setJobRole((r) => (d?.roles.includes(r) || linkedEmployee?.department === id ? r : ''));
    setStation((s) => (d?.stations.includes(s) || linkedEmployee?.department === id ? s : ''));
  };

  const questions: Question[] = [
    {
      id: 'role',
      title: 'Che tipo di accesso vuoi creare?',
      valid: !!role,
      error: 'Scegli il tipo di accesso.',
      render: (advance) => (
        <ChoiceAnswer name="role" value={role} onPick={pickRole} advance={advance} choices={[
          { value: 'DIPENDENTE', label: 'Dipendente', detail: 'Area personale: calendario, richieste, QR, notifiche' },
          { value: 'CAPOREPARTO', label: 'Caporeparto', detail: 'Gestione di un reparto: approvazioni, listone, turni' },
          { value: 'HR', label: 'HR', detail: 'Tutti i reparti, paghe e accessi' },
        ]} />
      ),
    },
  ];
  if (isEmployee && candidates.length)
    questions.push({
      id: 'linked',
      title: 'È già presente nel listone?',
      hint: `${candidates.length} lavoratori del listone non hanno ancora un accesso`,
      valid: true,
      render: (advance) => (
        <ChoiceAnswer name="linked" value={linked ?? 'new'} advance={advance}
          onPick={(v) => (v === 'new' ? setLinked(undefined) : pickLinked(v))}
          choices={[{ value: 'new', label: 'No, è un nuovo lavoratore', detail: `Verrà aggiunto al listone con matricola ${nextCode}` }, ...candidates.map((c) => ({ value: c.id, label: c.name, detail: `${c.code} · ${c.department}` }))]} />
      ),
    });
  questions.push(
    { id: 'firstName', title: 'Come si chiama?', hint: 'Nome', valid: !!firstName.trim(), error: 'Inserisci il nome.', render: () => <TextAnswer name="firstName" autoCapitalize="words" placeholder="Nome" value={firstName} onValue={setFirstName} /> },
    { id: 'lastName', title: 'Qual è il suo cognome?', valid: !!lastName.trim(), error: 'Inserisci il cognome.', render: () => <TextAnswer name="lastName" autoCapitalize="words" placeholder="Cognome" value={lastName} onValue={setLastName} /> },
    { id: 'phone', title: 'Numero di cellulare', hint: 'Il prefisso +39 è già impostato', valid: isValidPhone(phone) && number.replace(/\D/g, '').length >= 6, error: PHONE_ERROR, render: () => <PhoneAnswer prefix={prefix} number={number} onPrefix={setPrefix} onNumber={setNumber} /> },
    { id: 'email', title: 'Indirizzo e-mail', valid: isValidEmail(email), error: EMAIL_ERROR, render: () => <TextAnswer name="email" type="email" inputMode="email" autoCapitalize="none" placeholder="nome@azienda.it" value={email} onValue={setEmail} /> },
  );
  if (role && role !== 'HR')
    questions.push({
      id: 'department',
      title: isEmployee ? 'A quale reparto è stato assegnato?' : 'Quale reparto gestirà?',
      hint: isEmployee ? 'Il listone del reparto viene aggiornato automaticamente' : undefined,
      valid: !!department,
      error: 'Seleziona il reparto.',
      render: (advance) => (
        <ChoiceAnswer name="department" value={department} onPick={pickDepartment} advance={advance}
          choices={departments.map((d) => ({ value: d.id, label: d.id, detail: `${employees.filter((e) => e.department === d.id).length} operatori · caporeparto ${d.lead}` }))} />
      ),
    });
  if (isEmployee)
    questions.push(
      { id: 'jobRole', title: 'Qual è la sua mansione?', valid: !!jobRole, error: 'Seleziona la mansione.', render: (advance) => <ChoiceAnswer name="jobRole" value={jobRole} onPick={setJobRole} advance={advance} choices={keepCurrent(dept?.roles, linkedEmployee?.role).map((r) => ({ value: r, label: r }))} /> },
      { id: 'station', title: 'In quale postazione lavorerà?', valid: !!station, error: 'Seleziona la postazione.', render: (advance) => <ChoiceAnswer name="station" value={station} onPick={setStation} advance={advance} choices={keepCurrent(dept?.stations, linkedEmployee?.station).map((s) => ({ value: s, label: s }))} /> },
    );
  const effectiveUsername = username.trim() || (isEmployee ? code.toLowerCase() : suggestUsername(firstName, lastName));
  questions.push(
    {
      id: 'credentials',
      title: 'Credenziali di accesso',
      hint: "Comunica nome utente e password iniziale: al primo accesso l'utente completa il questionario",
      valid: /^[a-z0-9._-]{3,40}$/.test(effectiveUsername) && password.length >= 8,
      error: 'Nome utente di 3-40 caratteri (lettere minuscole, numeri, punto, trattino) e password di almeno 8 caratteri.',
      render: () => (
        <div className="space-y-3">
          <label className="block text-sm">
            <span className="mb-1 block text-slate-600 dark:text-slate-400">Nome utente</span>
            <TextAnswer name="new-username" autoCapitalize="none" className="font-mono" placeholder={effectiveUsername} value={username} onValue={(v) => setUsername(v.toLowerCase())} />
            <span className="mt-1 block text-xs text-slate-500">Se lo lasci vuoto: <span className="font-mono">{effectiveUsername}</span></span>
          </label>
          <label className="block text-sm">
            <span className="mb-1 block text-slate-600 dark:text-slate-400">Password iniziale</span>
            <TextAnswer name="new-password" type="password" autoComplete="new-password" placeholder="Almeno 8 caratteri" value={password} onValue={setPassword} />
          </label>
        </div>
      ),
    },
    {
      id: 'summary',
      title: 'Confermi il nuovo accesso?',
      valid: true,
      render: () => (
        <div className="space-y-3">
          <Summary rows={[
            { label: 'Accesso', value: role ? ROLE_LABEL[role] : '—' },
            { label: 'Nome', value: joinName(firstName, lastName) },
            { label: 'Cellulare', value: `${prefix} ${number.trim()}` },
            { label: 'E-mail', value: email.trim() },
            ...(role && role !== 'HR' ? [{ label: isEmployee ? 'Reparto' : 'Reparto gestito', value: department ?? '—' }] : []),
            ...(isEmployee ? [{ label: 'Mansione', value: `${jobRole} · ${station}` }, { label: 'Matricola', value: <span className="font-mono">{code}</span> }] : []),
            { label: 'Nome utente', value: <span className="font-mono">{effectiveUsername}</span> },
          ]} />
          {isEmployee && department && (
            <p className="rounded-xl bg-sky-50 px-3 py-2 text-sm text-sky-900 dark:bg-sky-900/30 dark:text-sky-100" data-testid="roster-effect">
              {!linkedEmployee
                ? `Listone ${department}: verrà aggiunto come nuovo operatore (${code}).`
                : linkedEmployee.department !== department
                  ? `Listone: verrà spostato da ${linkedEmployee.department} a ${department}.`
                  : `Listone ${department}: dati aggiornati.`}
            </p>
          )}
        </div>
      ),
    },
  );

  const save = async () => {
    if (!role) return;
    setBusy(true);
    const body: CreateUserInput = {
      role,
      firstName,
      lastName,
      phone,
      email: email.trim(),
      department: role === 'HR' ? undefined : department,
      employeeId: isEmployee ? linked : undefined,
      jobRole: isEmployee ? jobRole : undefined,
      station: isEmployee ? station : undefined,
      username: effectiveUsername,
      password,
    };
    const ok = await run(() => api.createUser(body));
    setBusy(false);
    if (ok) {
      onCreated();
      onClose();
    }
  };

  return (
    <Modal open={open} onClose={onClose} title="Nuovo accesso">
      <QuestionFlow key={round} compact questions={questions} onSubmit={() => void save()} submitLabel="Crea accesso" busy={busy} />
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
