import { useCallback, useEffect, useMemo, useState } from 'react';
import { api, ApiError } from '../../api/client';
import type { CreateUserInput, UserAccount } from '../../domain/api';
import { isDeptLead, manageableRoles, needsDepartment, ROLE_LABEL, type Role } from '../../domain/permissions';
import type { DepartmentId } from '../../domain/types';
import { useApp } from '../../store/appStore';
import { jobRoleOptions } from '../../domain/hierarchy';
import { toast } from '../../store/toastStore';
import { Badge, Button, Card, EmptyState, Field, inputCls, Modal, TableWrap, td, th } from '../../components/ui/primitives';
import { formatDateTime } from '../../lib/dates';
import { EMAIL_ERROR, isValidEmail, isValidPhone, joinName, PHONE_ERROR, PHONE_PREFIXES, splitName, splitPhone } from '../../domain/contacts';
import { ChoiceAnswer, PhoneAnswer, QuestionFlow, Summary, TextAnswer, type Question } from '../../components/QuestionFlow';

const ROLE_TONE = { DIPENDENTE: 'slate', CAPOTURNO: 'amber', CAPOREPARTO: 'blue', HR: 'violet', MANAGER: 'green', IT: 'red' } as const;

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
  const [editFor, setEditFor] = useState<UserAccount | null>(null);
  const [deleteFor, setDeleteFor] = useState<UserAccount | null>(null);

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
    <div className="space-y-4">
    <RegistrationRequests onApproved={() => void load()} />
    <CompanyCodeCard />
    <Card
      title="Utenti & Accessi"
      subtitle={users ? `${users.length} account · ${withoutAccount.length} lavoratori senza accesso` : 'Caricamento…'}
      actions={<Button onClick={() => setCreateOpen(true)} data-testid="add-user">+ Nuovo accesso</Button>}
    >
      <div className="mb-3 flex flex-wrap gap-2">
        <select aria-label="Filtro ruolo" className={`${inputCls} w-auto`} value={filter} onChange={(e) => setFilter(e.target.value as Role | 'ALL')}>
          <option value="ALL">Tutti i ruoli</option>
          {manageableRoles(me?.role ?? 'HR').map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}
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
                <td className={`${td} text-xs`}>
                  {u.role === 'IT' ? 'Impianto (macchine, tornelli)' : u.role === 'HR' ? 'Tutti i reparti' : u.role === 'MANAGER' ? 'Tutti i reparti (sola lettura)' : isDeptLead(u.role) ? u.department : (() => {
                    const e = employees.find((x) => x.id === u.employeeId);
                    return e ? <><span className="font-mono">{e.code}</span> · {e.department}</> : '—';
                  })()}
                </td>
                <td className={td}>{u.active ? <Badge tone="green">Attivo</Badge> : <Badge tone="red">Disattivato</Badge>}</td>
                <td className={`${td} text-xs text-slate-500`}>{formatDateTime(u.createdAt)}</td>
                <td className={`${td} text-right`}>
                  <div className="flex justify-end gap-1.5">
                    <Button size="sm" onClick={() => setEditFor(u)} data-testid={`edit-user-${u.username}`}>Modifica</Button>
                    <Button size="sm" variant="secondary" onClick={() => setResetFor(u)}>Reimposta password</Button>
                    <Button size="sm" variant={u.active ? 'danger' : 'success'} disabled={u.id === me?.id} onClick={() => void toggle(u)}>
                      {u.active ? 'Disattiva' : 'Riattiva'}
                    </Button>
                    <Button size="sm" variant="danger" disabled={u.id === me?.id} onClick={() => setDeleteFor(u)} data-testid={`delete-user-${u.username}`}>Elimina</Button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </TableWrap>
      )}
      <CreateUserModal open={createOpen} onClose={() => setCreateOpen(false)} onCreated={() => void load()} candidates={withoutAccount} />
      <ResetPasswordModal user={resetFor} onClose={() => setResetFor(null)} />
      <EditUserModal user={editFor} isMe={editFor?.id === me?.id} onClose={() => setEditFor(null)} onSaved={() => void load()} />
      <DeleteUserModal user={deleteFor} onClose={() => setDeleteFor(null)} onDeleted={() => void load()} />
    </Card>
    </div>
  );
}

/** HR: lavoratori che si sono registrati dall'app e aspettano l'approvazione per entrare nel listone */
function RegistrationRequests({ onApproved }: { onApproved: () => void }) {
  const requests = useApp((s) => s.registrationRequests);
  const run = useApp((s) => s.run);
  const [busy, setBusy] = useState<string | null>(null);
  if (!requests?.length) return null;
  const act = async (id: string, approve: boolean) => {
    setBusy(id);
    const ok = await run(() => (approve ? api.approveRegistration(id) : api.rejectRegistration(id)));
    setBusy(null);
    if (ok && approve) onApproved();
  };
  return (
    <Card title="Registrazioni da approvare" subtitle={`${requests.length} ${requests.length === 1 ? 'lavoratore aspetta' : 'lavoratori aspettano'} il tuo ok per entrare nel listone`}>
      <ul className="divide-y divide-slate-100 dark:divide-slate-800" data-testid="registration-requests">
        {requests.map((r) => (
          <li key={r.id} className="flex flex-wrap items-center justify-between gap-3 py-2.5">
            <div className="min-w-0">
              <p className="font-medium">{joinName(r.firstName, r.lastName)} <Badge tone="blue" className="ml-1">{r.department}</Badge></p>
              <p className="text-xs text-slate-500">{r.email} · {r.phone} · {formatDateTime(r.createdAt)}</p>
            </div>
            <div className="flex gap-1.5">
              <Button size="sm" variant="success" disabled={busy === r.id} onClick={() => void act(r.id, true)} data-testid={`approve-registration-${r.email}`}>Approva</Button>
              <Button size="sm" variant="danger" disabled={busy === r.id} onClick={() => window.confirm(`Rifiutare la registrazione di ${joinName(r.firstName, r.lastName)}?`) && void act(r.id, false)}>Rifiuta</Button>
            </div>
          </li>
        ))}
      </ul>
    </Card>
  );
}

/** HR e IT: codice aziendale da dare ai lavoratori per registrarsi dall'app */
function CompanyCodeCard() {
  const code = useApp((s) => s.companyCode);
  const run = useApp((s) => s.run);
  if (!code) return null;
  const copy = () => void navigator.clipboard?.writeText(code).then(() => toast.success('Codice copiato', code), () => undefined);
  const regenerate = () => {
    if (window.confirm('Creare un nuovo codice aziendale? Il codice attuale smetterà di funzionare per le nuove registrazioni (gli account esistenti non cambiano).'))
      void run(() => api.regenerateCompanyCode());
  };
  return (
    <Card title="Codice aziendale" subtitle="Dallo ai nuovi lavoratori: serve per registrarsi dall'app">
      <div className="flex flex-wrap items-center gap-3">
        <span className="rounded-xl bg-slate-100 px-4 py-2 font-mono text-xl font-semibold tracking-widest dark:bg-slate-800" data-testid="company-code">{code}</span>
        <Button size="sm" variant="secondary" onClick={copy}>Copia</Button>
        <Button size="sm" variant="secondary" onClick={regenerate} data-testid="regenerate-company-code">Nuovo codice</Button>
      </div>
      <p className="mt-2 text-xs text-slate-500">Chi si registra con il codice resta in attesa finché l'ufficio HR non approva la richiesta.</p>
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
  const catalog = useApp((s) => s.jobRoles);
  const employees = useApp((s) => s.employees);
  const allowed = manageableRoles(useApp((s) => s.user?.role) ?? 'HR');
  const [role, setRole] = useState<Role | undefined>();
  const [linked, setLinked] = useState<string | undefined>();
  const [firstName, setFirstName] = useState('');
  const [lastName, setLastName] = useState('');
  const [prefix, setPrefix] = useState('+39');
  const [number, setNumber] = useState('');
  const [email, setEmail] = useState('');
  const [department, setDepartment] = useState<DepartmentId | undefined>();
  const [jobRole, setJobRole] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [round, setRound] = useState(0);

  useEffect(() => {
    if (!open) return;
    setRole(undefined); setLinked(undefined); setFirstName(''); setLastName(''); setPrefix('+39'); setNumber(''); setEmail('');
    setDepartment(undefined); setJobRole(''); setUsername(''); setPassword('');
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
      setFirstName(n.firstName); setLastName(n.lastName); setDepartment(c.department); setJobRole(c.role);
    }
  };
  const pickDepartment = (id: DepartmentId) => {
    const d = departments.find((x) => x.id === id);
    setDepartment(id);
    setJobRole((r) => (d?.roles.includes(r) || linkedEmployee?.department === id ? r : ''));
  };

  const questions: Question[] = [
    {
      id: 'role',
      title: 'Che tipo di accesso vuoi creare?',
      valid: !!role,
      error: 'Scegli il tipo di accesso.',
      render: (advance) => (
        <ChoiceAnswer name="role" value={role} onPick={pickRole} advance={advance} choices={([
          { value: 'DIPENDENTE', label: 'Dipendente', detail: 'Area personale: calendario, richieste, QR, notifiche' },
          { value: 'CAPOREPARTO', label: 'Caporeparto', detail: 'Gestione di un reparto: approvazioni, listone, turni' },
          { value: 'CAPOTURNO', label: 'Capoturno', detail: 'Come il caporeparto, ma giustifica solo ritardi e straordinari: non decide i permessi' },
          { value: 'HR', label: 'HR', detail: 'Tutti i reparti, paghe e accessi' },
          { value: 'MANAGER', label: 'Manager', detail: 'Vede tutto in sola lettura; decide solo per gli impiegati d’ufficio' },
          { value: 'IT', label: 'IT', detail: 'Macchine, totem e tornelli delle timbrature; account HR e IT' },
        ] as const).filter((c) => allowed.includes(c.value))} />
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
  if (role && needsDepartment(role))
    questions.push({
      id: 'department',
      title: 'A quale reparto è stato assegnato?',
      hint: isEmployee ? 'Il listone del reparto viene aggiornato automaticamente' : 'Avrà lo stesso perimetro del caporeparto di quel reparto',
      valid: !!department,
      error: 'Seleziona il reparto.',
      render: (advance) => (
        <ChoiceAnswer name="department" value={department} onPick={pickDepartment} advance={advance}
          choices={departments.map((d) => ({ value: d.id, label: d.id, detail: `${employees.filter((e) => e.department === d.id).length} operatori · caporeparto ${d.lead}` }))} />
      ),
    });
  if (isEmployee)
    questions.push(
      { id: 'jobRole', title: 'Qual è la sua mansione?', hint: 'La macchina la registra il totem alla scansione del QR', valid: !!jobRole, error: 'Seleziona la mansione.', render: (advance) => <ChoiceAnswer name="jobRole" value={jobRole} onPick={setJobRole} advance={advance} choices={jobRoleOptions(catalog, keepCurrent(dept?.roles, linkedEmployee?.role)).map((r) => ({ value: r, label: r, detail: catalog.find((c) => c.name === r)?.manager ? `gestita da ${catalog.find((c) => c.name === r)?.manager}` : undefined }))} /> },
    );
  const effectiveUsername = username.trim() || (isEmployee ? code.toLowerCase() : suggestUsername(firstName, lastName));
  questions.push(
    {
      id: 'credentials',
      title: 'Credenziali di accesso',
      hint: "Comunica nome utente e password iniziale: l'account è già completo, al primo accesso nessun questionario",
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
            ...(role && needsDepartment(role) ? [{ label: isEmployee ? 'Reparto' : 'Reparto gestito', value: department ?? '—' }] : []),
            ...(isEmployee ? [{ label: 'Mansione', value: jobRole }, { label: 'Macchina', value: 'assegnata dal QR del totem' }, { label: 'Matricola', value: <span className="font-mono">{code}</span> }] : []),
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
      department: needsDepartment(role) ? department : undefined,
      employeeId: isEmployee ? linked : undefined,
      jobRole: isEmployee ? jobRole : undefined,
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

/** HR: modifica di un account — dati personali, ruolo, reparto (per il dipendente sposta anche il listone) */
function EditUserModal({ user, isMe, onClose, onSaved }: { user: UserAccount | null; isMe: boolean; onClose: () => void; onSaved: () => void }) {
  const run = useApp((s) => s.run);
  const departments = useApp((s) => s.departments);
  const catalog = useApp((s) => s.jobRoles);
  const employees = useApp((s) => s.employees);
  const allowed = manageableRoles(useApp((s) => s.user?.role) ?? 'HR');
  const employee = employees.find((e) => e.id === user?.employeeId);
  const [firstName, setFirstName] = useState('');
  const [lastName, setLastName] = useState('');
  const [prefix, setPrefix] = useState('+39');
  const [number, setNumber] = useState('');
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<Role>('HR');
  const [department, setDepartment] = useState<DepartmentId | ''>('');
  const [jobRole, setJobRole] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!user) return;
    const n = splitName(employee?.name ?? user.displayName);
    const p = splitPhone(user.phone ?? employee?.phone);
    setFirstName(n.firstName); setLastName(n.lastName); setPrefix(p.prefix); setNumber(p.number);
    setEmail(user.email ?? employee?.email ?? ''); setRole(user.role);
    setDepartment(employee?.department ?? user.department ?? ''); setJobRole(employee?.role ?? '');
  }, [user, employee]);

  if (!user) return null;
  const isEmployee = user.role === 'DIPENDENTE';
  const dept = departments.find((d) => d.id === department);
  const jobRoles = jobRoleOptions(catalog, dept?.roles, employee?.role);
  const phone = `${prefix}${number.replace(/\s/g, '')}`;
  const needsDept = isEmployee || isDeptLead(role);
  const valid = firstName.trim() && lastName.trim() && isValidPhone(phone) && isValidEmail(email) && (!needsDept || department) && (!isEmployee || jobRoles.includes(jobRole));

  const save = async () => {
    setBusy(true);
    const ok = await run(() =>
      api.updateUser(user.id, {
        firstName,
        lastName,
        phone,
        email: email.trim(),
        role: isEmployee ? undefined : role,
        department: needsDept && department ? department : undefined,
        jobRole: isEmployee ? jobRole : undefined,
      }),
    );
    setBusy(false);
    if (ok) {
      onSaved();
      onClose();
    }
  };

  return (
    <Modal
      open
      onClose={onClose}
      title={`Modifica account — ${user.username}`}
      footer={<><Button variant="secondary" onClick={onClose}>Annulla</Button><Button onClick={() => void save()} disabled={!valid || busy} data-testid="save-user">{busy ? 'Salvataggio…' : 'Salva'}</Button></>}
    >
      <div className="grid grid-cols-2 gap-3" data-testid="edit-user">
        <Field label="Nome">{(id) => <input id={id} name="edit-first" className={inputCls} value={firstName} onChange={(e) => setFirstName(e.target.value)} />}</Field>
        <Field label="Cognome">{(id) => <input id={id} name="edit-last" className={inputCls} value={lastName} onChange={(e) => setLastName(e.target.value)} />}</Field>
      </div>
      <Field label="Cellulare">
        {(id) => (
          <div className="flex gap-2">
            <select aria-label="Prefisso" className={`${inputCls.replace('block w-full', 'block')} w-24 shrink-0`} value={prefix} onChange={(e) => setPrefix(e.target.value)}>
              {PHONE_PREFIXES.map((p) => <option key={p}>{p}</option>)}
            </select>
            <input id={id} type="tel" inputMode="tel" className={`${inputCls} min-w-0 flex-1`} value={number} onChange={(e) => setNumber(e.target.value.replace(/[^\d\s]/g, ''))} />
          </div>
        )}
      </Field>
      <Field label="E-mail">{(id) => <input id={id} type="email" className={inputCls} value={email} onChange={(e) => setEmail(e.target.value)} />}</Field>
      {!isEmployee && (
        <Field label="Ruolo" hint={isMe ? 'Non puoi cambiare il tuo ruolo' : 'Il dipendente resta dipendente: per lui crea un nuovo accesso'}>
          {(id) => (
            <select id={id} name="edit-role" className={inputCls} value={role} disabled={isMe} onChange={(e) => setRole(e.target.value as Role)}>
              {(['CAPOTURNO', 'CAPOREPARTO', 'HR', 'MANAGER', 'IT'] as const).filter((r) => allowed.includes(r)).map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}
            </select>
          )}
        </Field>
      )}
      {needsDept && (
        <Field label="Reparto" hint={isEmployee ? 'Cambiando reparto il lavoratore viene spostato nel listone, con le richieste aperte' : undefined}>
          {(id) => (
            <select id={id} name="edit-department" className={inputCls} value={department} onChange={(e) => { setDepartment(e.target.value as DepartmentId); if (isEmployee) setJobRole(''); }}>
              <option value="" disabled>Seleziona…</option>
              {departments.map((d) => <option key={d.id} value={d.id}>{d.id}</option>)}
            </select>
          )}
        </Field>
      )}
      {isEmployee && (
        <Field label="Mansione">
          {(id) => (
            <select id={id} name="edit-jobrole" className={inputCls} value={jobRole} onChange={(e) => setJobRole(e.target.value)}>
              <option value="" disabled>Seleziona…</option>
              {jobRoles.map((r) => <option key={r}>{r}</option>)}
            </select>
          )}
        </Field>
      )}
      {employee && <p className="text-xs text-slate-500">Codice dipendente <span className="font-mono">{employee.code}</span> · non modificabile</p>}
    </Modal>
  );
}

/** HR: eliminazione di un account; per un dimissionario anche l'uscita dal listone */
function DeleteUserModal({ user, onClose, onDeleted }: { user: UserAccount | null; onClose: () => void; onDeleted: () => void }) {
  const run = useApp((s) => s.run);
  const employees = useApp((s) => s.employees);
  const [roster, setRoster] = useState(true);
  const [busy, setBusy] = useState(false);
  useEffect(() => setRoster(true), [user]);
  if (!user) return null;
  const employee = employees.find((e) => e.id === user.employeeId);
  const remove = async () => {
    setBusy(true);
    const ok = await run(() => api.deleteUser(user.id, { removeFromRoster: !!employee && roster }));
    setBusy(false);
    if (ok) {
      onDeleted();
      onClose();
    }
  };
  return (
    <Modal
      open
      onClose={onClose}
      title="Elimina account"
      footer={<><Button variant="secondary" onClick={onClose}>Annulla</Button><Button variant="danger" onClick={() => void remove()} disabled={busy} data-testid="confirm-delete-user">{busy ? 'Eliminazione…' : 'Elimina definitivamente'}</Button></>}
    >
      <p className="text-sm">
        Eliminare l'account <strong>{user.displayName}</strong> (<span className="font-mono">{user.username}</span>, {ROLE_LABEL[user.role]})? Non potrà più accedere,
        nemmeno con Face ID / impronta.
      </p>
      {employee && (
        <label className="flex items-start gap-2 rounded-xl bg-rose-50 px-3 py-2 text-sm text-rose-900 dark:bg-rose-950/40 dark:text-rose-200">
          <input type="checkbox" className="mt-0.5" checked={roster} onChange={(e) => setRoster(e.target.checked)} data-testid="delete-from-roster" />
          <span>
            Dimissionario: togli anche <strong>{employee.name}</strong> ({employee.code}) dal listone {employee.department}, con turni, richieste e timbrature.
          </span>
        </label>
      )}
      <p className="text-xs text-slate-500">L'operazione resta nel registro attività.</p>
    </Modal>
  );
}
