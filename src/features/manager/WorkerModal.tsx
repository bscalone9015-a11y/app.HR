import { useEffect, useState } from 'react';
import { JOB_ROLE_PENDING } from '../../domain/constants';
import { jobRoleOptions } from '../../domain/hierarchy';
import { DEPARTMENT_IDS, EMPLOYEE_STATUSES, type Department, type DepartmentId, type Employee, type EmployeeStatus } from '../../domain/types';
import { can, type SessionUser } from '../../domain/permissions';
import { useApp, type EmployeeInput } from '../../store/appStore';
import { Badge, Button, cx, Field, inputCls, Modal } from '../../components/ui/primitives';
import { EMAIL_ERROR, isValidEmail, isValidPhone, joinName, PHONE_ERROR, PHONE_PREFIXES, splitName, splitPhone } from '../../domain/contacts';
import { formatDateTime, todayISO } from '../../lib/dates';
import { liveStationOf } from '../../domain/rules';

const blank = (dept: Department, nextCode: string, assigns: boolean): EmployeeInput => ({
  code: nextCode,
  name: '',
  department: dept.id,
  // la mansione la affida l'HR: chi aggiunge dal reparto lascia "da assegnare"
  role: assigns ? (dept.roles[0] ?? JOB_ROLE_PENDING) : JOB_ROLE_PENDING,
  station: '',
  certs: [],
  status: 'In Servizio',
  monthlyHours: 168,
  sicknessHours: 0,
  otherAbsenceHours: 0,
  overtimeHours: 0,
  balances: { vacationHours: 160, rolHours: 72, law104Hours: 0 },
});

export function WorkerModal({ open, onClose, department, editing, user }: {
  open: boolean;
  onClose: () => void;
  department: Department;
  editing: Employee | null;
  user: SessionUser;
}) {
  // dati paga e spostamenti tra reparti sono di competenza HR
  const payrollEditable = can(user, 'payroll.edit');
  const anyDepartment = can(user, 'departments.all');
  // mansione e ruoli di sicurezza (antincendio, primo soccorso…) li affida solo l'HR
  const assigns = can(user, 'assignments.manage');
  const safetyRoles = useApp((s) => s.safetyRoles);
  const jobRoles = useApp((s) => s.jobRoles);
  const upsert = useApp((s) => s.upsertEmployee);
  const employees = useApp((s) => s.employees);
  const departments = useApp((s) => s.departments);
  const attendance = useApp((s) => s.attendance);
  const [form, setForm] = useState<EmployeeInput>(() => blank(department, '', assigns));
  // dati personali: nome e cognome separati, cellulare con prefisso
  const [firstName, setFirstName] = useState('');
  const [lastName, setLastName] = useState('');
  const [prefix, setPrefix] = useState('+39');
  const [number, setNumber] = useState('');
  const [email, setEmail] = useState('');
  const [tried, setTried] = useState(false);

  useEffect(() => {
    if (!open) return;
    setTried(false);
    if (editing) {
      setForm({ ...editing, certs: [...editing.certs] });
      const n = splitName(editing.name);
      const p = splitPhone(editing.phone);
      setFirstName(n.firstName); setLastName(n.lastName); setPrefix(p.prefix); setNumber(editing.phone ? p.number : ''); setEmail(editing.email ?? '');
    } else {
      const max = employees.reduce((m, e) => Math.max(m, Number(e.code.replace(/\D/g, '')) || 0), 89000);
      setForm(blank(department, `EMP-${max + 1}`, assigns));
      setFirstName(''); setLastName(''); setPrefix('+39'); setNumber(''); setEmail('');
    }
    // si ricarica solo all'apertura o cambiando lavoratore
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, editing?.id]);

  const phone = number.trim() ? `${prefix}${number.replace(/\s/g, '')}` : '';
  const phoneOk = !phone || isValidPhone(phone);
  const emailOk = !email.trim() || isValidEmail(email);
  const nameOk = firstName.trim() !== '' && lastName.trim() !== '';

  const live = editing ? liveStationOf(editing.id, attendance, todayISO()) : undefined;
  const dept = departments.find((d) => d.id === form.department) ?? department;
  const roleOptions = [JOB_ROLE_PENDING, ...jobRoleOptions(jobRoles, dept.roles, form.role).filter((r) => r !== JOB_ROLE_PENDING)];
  const manager = jobRoles.find((r) => r.name === form.role)?.manager;
  const set = <K extends keyof EmployeeInput>(k: K, v: EmployeeInput[K]) => setForm((f) => ({ ...f, [k]: v }));
  const toggleCert = (c: string) => set('certs', form.certs.includes(c) ? form.certs.filter((x) => x !== c) : [...form.certs, c]);

  const [busy, setBusy] = useState(false);
  const save = async () => {
    if (busy) return;
    setTried(true);
    if (!nameOk || !phoneOk || !emailOk) return;
    setBusy(true);
    const ok = await upsert({ ...form, name: joinName(firstName, lastName), phone: phone || undefined, email: email.trim() || undefined });
    setBusy(false);
    if (ok) onClose();
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={editing ? `Scheda di ${editing.name}` : 'Nuovo lavoratore'}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>Annulla</Button>
          <Button onClick={save} disabled={busy} data-testid="save-worker">{busy ? 'Salvataggio…' : 'Salva'}</Button>
        </>
      }
    >
      <section className="space-y-3" data-testid="worker-personal">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h4 className="text-xs font-semibold uppercase tracking-wide text-slate-500">Dati personali</h4>
          {editing && (editing.onboardedAt ? <Badge tone="green">Questionario compilato {formatDateTime(editing.onboardedAt)}</Badge> : <Badge tone="amber">Questionario da compilare</Badge>)}
        </div>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Field label="Nome" hint={tried && !firstName.trim() ? 'Obbligatorio' : undefined}>{(id) => <input id={id} name="firstName" autoCapitalize="words" className={inputCls} value={firstName} onChange={(e) => setFirstName(e.target.value)} />}</Field>
          <Field label="Cognome" hint={tried && !lastName.trim() ? 'Obbligatorio' : undefined}>{(id) => <input id={id} name="lastName" autoCapitalize="words" className={inputCls} value={lastName} onChange={(e) => setLastName(e.target.value)} />}</Field>
          <Field label="Cellulare" hint={tried && !phoneOk ? PHONE_ERROR : undefined}>
            {(id) => (
              <div className="flex gap-2">
                <select aria-label="Prefisso" className={cx(inputCls.replace('block w-full', 'block'), 'w-24 shrink-0')} value={prefix} onChange={(e) => setPrefix(e.target.value)}>
                  {PHONE_PREFIXES.map((p) => <option key={p}>{p}</option>)}
                </select>
                <input id={id} name="worker-phone" type="tel" inputMode="tel" placeholder="333 123 4567" className={cx(inputCls, 'min-w-0 flex-1')} value={number} onChange={(e) => setNumber(e.target.value.replace(/[^\d\s]/g, ''))} />
              </div>
            )}
          </Field>
          <Field label="E-mail" hint={tried && !emailOk ? EMAIL_ERROR : undefined}>{(id) => <input id={id} name="worker-email" type="email" inputMode="email" autoCapitalize="none" className={inputCls} value={email} onChange={(e) => setEmail(e.target.value)} />}</Field>
        </div>
        {editing && (editing.phone || editing.email) && (
          <div className="flex flex-wrap gap-2">
            {editing.phone && <a className="rounded-lg bg-emerald-50 px-3 py-1.5 text-sm font-medium text-emerald-800 dark:bg-emerald-900/30 dark:text-emerald-200" href={`tel:${editing.phone}`} data-testid="call-worker">📞 Chiama</a>}
            {editing.phone && <a className="rounded-lg bg-emerald-50 px-3 py-1.5 text-sm font-medium text-emerald-800 dark:bg-emerald-900/30 dark:text-emerald-200" href={`https://wa.me/${editing.phone.replace(/^\+/, '')}`} target="_blank" rel="noreferrer">💬 WhatsApp</a>}
            {editing.email && <a className="rounded-lg bg-sky-50 px-3 py-1.5 text-sm font-medium text-sky-800 dark:bg-sky-900/30 dark:text-sky-200" href={`mailto:${editing.email}`}>✉️ Scrivi</a>}
          </div>
        )}
      </section>
      <h4 className="text-xs font-semibold uppercase tracking-wide text-slate-500">Lavoro</h4>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Field label="Matricola">{(id) => <input id={id} name="code" className={`${inputCls} font-mono`} value={form.code} onChange={(e) => set('code', e.target.value)} />}</Field>
        <Field label="Reparto">
          {(id) => (
            <select id={id} className={inputCls} disabled={!anyDepartment} value={form.department} onChange={(e) => {
              const d = departments.find((x) => x.id === e.target.value);
              // cambiando reparto la mansione resta (l'HR può sceglierne un'altra)
              setForm((f) => ({ ...f, department: e.target.value as DepartmentId, role: f.role || (d?.roles[0] ?? JOB_ROLE_PENDING), station: '' }));
            }}>
              {(anyDepartment ? DEPARTMENT_IDS : [department.id]).map((d) => <option key={d}>{d}</option>)}
            </select>
          )}
        </Field>
        <Field label="Stato operativo">
          {(id) => (
            <select id={id} name="status" className={inputCls} value={form.status} onChange={(e) => set('status', e.target.value as EmployeeStatus)}>
              {EMPLOYEE_STATUSES.map((s) => <option key={s}>{s}</option>)}
            </select>
          )}
        </Field>
        <Field label="Mansione" hint={assigns ? (manager ? `Gestita da: ${manager}` : 'Scegli dall’elenco (le aggiungi in Mansioni & Ruoli)') : 'La affida l’ufficio HR'}>
          {(id) =>
            assigns ? (
              // menu vero (non suggerimenti): sull'iPhone le proposte di un campo di testo non compaiono
              <select id={id} name="jobRole" className={inputCls} value={form.role} onChange={(e) => set('role', e.target.value)} data-testid="worker-role">
                {roleOptions.map((r) => <option key={r} value={r}>{r}</option>)}
              </select>
            ) : (
              <p id={id} className="rounded-lg bg-slate-100 px-3 py-2 text-sm dark:bg-slate-800" data-testid="worker-role-readonly">{form.role || JOB_ROLE_PENDING}</p>
            )
          }
        </Field>
        <Field label="Macchina" hint="Assegnata dalla scansione del QR al totem">
          {(id) => (
            <p id={id} className="rounded-lg bg-slate-100 px-3 py-2 text-sm dark:bg-slate-800" data-testid="worker-machine">
              {live ? (
                <span className="text-emerald-700 dark:text-emerald-400">● in macchina <span className="font-mono">{live.station}</span> dalle {live.since}</span>
              ) : form.station ? (
                <span>ultima: <span className="font-mono">{form.station}</span></span>
              ) : (
                <span className="text-slate-500">nessun QR al totem</span>
              )}
            </p>
          )}
        </Field>
        {payrollEditable && (
          <>
        <Field label="Ore contrattuali / mese">{(id) => <input id={id} type="number" min={0} className={inputCls} value={form.monthlyHours} onChange={(e) => set('monthlyHours', Math.max(0, Number(e.target.value)))} />}</Field>
        <Field label="Ore malattia">{(id) => <input id={id} type="number" min={0} className={inputCls} value={form.sicknessHours} onChange={(e) => set('sicknessHours', Math.max(0, Number(e.target.value)))} />}</Field>
          </>
        )}
      </div>
      {!payrollEditable && <p className="text-xs text-slate-500">Ore contrattuali, malattia, saldi e straordinari sono gestiti da HR.</p>}
      <div data-testid="worker-safety-roles">
        <p className="mb-1.5 text-xs font-medium text-slate-600">Ruoli di sicurezza e abilitazioni</p>
        {assigns ? (
          <div className="flex flex-wrap gap-1.5">
            {safetyRoles.map((c) => {
              const on = form.certs.includes(c);
              return (
                <button key={c} type="button" aria-pressed={on} onClick={() => toggleCert(c)} className={cx('rounded-full px-2.5 py-1 text-xs ring-1 ring-inset transition', on ? 'bg-sky-600 text-white ring-sky-600' : 'bg-white text-slate-600 ring-slate-300 hover:bg-slate-50 dark:bg-slate-800 dark:text-slate-300 dark:ring-slate-700')}>
                  {on ? '✓ ' : ''}{c}
                </button>
              );
            })}
          </div>
        ) : (
          <div className="flex flex-wrap items-center gap-1.5">
            {form.certs.length ? form.certs.map((c) => <Badge key={c} tone="blue">{c}</Badge>) : <span className="text-sm text-slate-500">Nessuno</span>}
            <span className="text-xs text-slate-500">· li affida l’ufficio HR</span>
          </div>
        )}
      </div>
    </Modal>
  );
}
