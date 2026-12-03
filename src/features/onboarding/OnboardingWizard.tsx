import { useEffect, useMemo, useState } from 'react';
import { api } from '../../api/client';
import { Badge, Button, Card, cx, Field, inputCls } from '../../components/ui/primitives';
import type { NewOperatorInput, OnboardingInput, OnboardingProfile } from '../../domain/api';
import { CERTIFICATIONS } from '../../domain/constants';
import { EMAIL_ERROR, isValidEmail, isValidPhone, normalizePhone, PHONE_ERROR } from '../../domain/contacts';
import { ROLE_LABEL, type SessionUser } from '../../domain/permissions';
import type { Department, DepartmentId } from '../../domain/types';
import { useApp } from '../../store/appStore';

type Step = 'contacts' | 'profile' | 'roster' | 'confirm';

const STEP_LABEL: Record<Step, string> = {
  contacts: 'Contatti',
  profile: 'I tuoi dati',
  roster: 'Listone reparto',
  confirm: 'Conferma',
};

const emptyOperator = (department?: Department): NewOperatorInput => ({
  code: '',
  name: '',
  role: department?.roles[0] ?? '',
  station: department?.stations[0] ?? '',
});

/**
 * Questionario iniziale, al primo accesso dopo l'installazione: contatti obbligatori
 * per tutti, conferma dei dati del listone per il dipendente, verifica del listone
 * del reparto per il caporeparto. Le risposte aggiornano il listone del personale.
 */
export function OnboardingWizard({ user }: { user: SessionUser }) {
  const employees = useApp((s) => s.employees);
  const complete = useApp((s) => s.completeOnboarding);
  const logout = useApp((s) => s.logout);
  const me = employees.find((e) => e.id === user.employeeId);

  const steps: Step[] = user.role === 'DIPENDENTE' ? ['contacts', 'profile', 'confirm'] : user.role === 'CAPOREPARTO' ? ['contacts', 'roster', 'confirm'] : ['contacts', 'confirm'];
  const [step, setStep] = useState<Step>('contacts');
  const [phone, setPhone] = useState(user.phone ?? me?.phone ?? '');
  const [email, setEmail] = useState(user.email ?? me?.email ?? '');
  const [touched, setTouched] = useState(false);
  const [departments, setDepartments] = useState<Department[]>([]);
  const [profile, setProfile] = useState<OnboardingProfile | null>(null);
  const [rosterOk, setRosterOk] = useState(false);
  const [newOps, setNewOps] = useState<NewOperatorInput[]>([]);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    void api.departments().then(setDepartments, () => setDepartments(useApp.getState().departments));
  }, []);
  useEffect(() => {
    if (me && !profile) setProfile({ name: me.name, department: me.department, role: me.role, station: me.station, certs: [...me.certs] });
  }, [me, profile]);

  const index = steps.indexOf(step);
  const phoneOk = isValidPhone(phone);
  const emailOk = isValidEmail(email);
  const dept = departments.find((d) => d.id === (profile?.department ?? user.department));
  const roster = useMemo(() => employees.filter((e) => e.department === user.department), [employees, user.department]);
  const opsValid = newOps.every((o) => /^EMP-\d{3,10}$/i.test(o.code.trim()) && o.name.trim().length >= 2 && o.role && o.station);
  const codeTaken = (code: string) => employees.some((e) => e.code === code.trim().toUpperCase());

  const canNext =
    step === 'contacts' ? phoneOk && emailOk : step === 'profile' ? !!profile && profile.name.trim().length >= 2 && !!profile.role && !!profile.station : step === 'roster' ? rosterOk && opsValid && !newOps.some((o) => codeTaken(o.code)) : true;

  const next = () => {
    setTouched(true);
    if (!canNext) return;
    setTouched(false);
    setStep(steps[index + 1] ?? step);
  };

  const submit = async () => {
    setBusy(true);
    const body: OnboardingInput = {
      phone: normalizePhone(phone),
      email: email.trim(),
      profile: user.role === 'DIPENDENTE' && profile ? profile : undefined,
      newOperators: user.role === 'CAPOREPARTO' ? newOps.map((o) => ({ ...o, code: o.code.trim().toUpperCase(), name: o.name.trim() })) : undefined,
    };
    await complete(body);
    setBusy(false);
  };

  // reparto scelto dal dipendente: mansione e postazione si riallineano alle opzioni del reparto
  const pickDepartment = (id: DepartmentId) => {
    const d = departments.find((x) => x.id === id);
    setProfile((p) => (p ? { ...p, department: id, role: d?.roles.includes(p.role) ? p.role : d?.roles[0] ?? '', station: d?.stations.includes(p.station) ? p.station : d?.stations[0] ?? '' } : p));
  };
  const withCurrent = (list: string[] = [], current?: string) => (current && !list.includes(current) ? [current, ...list] : list);

  return (
    <div className="min-h-screen bg-slate-50 px-4 py-6 dark:bg-slate-950 dark:text-slate-100" data-testid="onboarding">
      <div className="mx-auto max-w-2xl space-y-4">
        <header className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-brand-600 text-lg font-bold text-white">W</div>
            <div>
              <h1 className="text-lg font-semibold leading-tight">Benvenuto in WorkShift Pro</h1>
              <p className="text-sm text-slate-500">Questionario iniziale · {user.displayName} · {ROLE_LABEL[user.role]}</p>
            </div>
          </div>
          <Button size="sm" variant="secondary" onClick={() => void logout()}>Esci</Button>
        </header>

        <p className="text-sm text-slate-600 dark:text-slate-400">
          Prima di iniziare completa questi passaggi: servono a tenere aggiornato il listone del personale e a contattarti.
          Ci vuole un minuto e si fa solo al primo accesso.
        </p>

        <ol className="flex gap-2" aria-label="Passaggi">
          {steps.map((s, i) => (
            <li key={s} className="flex-1" aria-current={s === step ? 'step' : undefined}>
              <div className={cx('h-1.5 rounded-full', i <= index ? 'bg-brand-600' : 'bg-slate-200 dark:bg-slate-800')} />
              <p className={cx('mt-1 text-xs', s === step ? 'font-semibold text-slate-900 dark:text-slate-100' : 'text-slate-500')}>
                {i + 1}. {STEP_LABEL[s]}
              </p>
            </li>
          ))}
        </ol>

        {step === 'contacts' && (
          <Card title="I tuoi contatti" subtitle="Obbligatori per tutti gli account">
            <div className="space-y-3" data-testid="onboarding-contacts">
              <Field label="Numero di telefono" hint={touched && !phoneOk ? PHONE_ERROR : 'Cellulare, anche con prefisso internazionale'}>
                {(id) => <input id={id} name="phone" type="tel" inputMode="tel" autoComplete="tel" className={cx(inputCls, touched && !phoneOk && 'ring-rose-500')} placeholder="+39 333 1234567" value={phone} onChange={(e) => setPhone(e.target.value)} aria-invalid={touched && !phoneOk} />}
              </Field>
              <Field label="Indirizzo e-mail" hint={touched && !emailOk ? EMAIL_ERROR : undefined}>
                {(id) => <input id={id} name="email" type="email" inputMode="email" autoComplete="email" autoCapitalize="none" className={cx(inputCls, touched && !emailOk && 'ring-rose-500')} placeholder="nome@azienda.it" value={email} onChange={(e) => setEmail(e.target.value)} aria-invalid={touched && !emailOk} />}
              </Field>
            </div>
          </Card>
        )}

        {step === 'profile' && profile && (
          <Card title="I tuoi dati nel listone" subtitle="Controlla e correggi se qualcosa non è aggiornato">
            <div className="space-y-3" data-testid="onboarding-profile">
              <p className="text-sm text-slate-600 dark:text-slate-400">Matricola <span className="font-mono font-semibold">{me?.code}</span></p>
              <Field label="Nome e cognome">{(id) => <input id={id} name="name" className={inputCls} value={profile.name} onChange={(e) => setProfile({ ...profile, name: e.target.value })} />}</Field>
              <Field label="Reparto" hint={profile.department !== me?.department ? `Cambio reparto: ${me?.department} → ${profile.department}` : undefined}>
                {(id) => (
                  <select id={id} name="department" className={inputCls} value={profile.department} onChange={(e) => pickDepartment(e.target.value as DepartmentId)}>
                    {(departments.length ? departments.map((d) => d.id) : [profile.department]).map((d) => <option key={d}>{d}</option>)}
                  </select>
                )}
              </Field>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <Field label="Mansione">
                  {(id) => (
                    <select id={id} name="role" className={inputCls} value={profile.role} onChange={(e) => setProfile({ ...profile, role: e.target.value })}>
                      {withCurrent(dept?.roles, profile.department === me?.department ? me?.role : undefined).map((r) => <option key={r}>{r}</option>)}
                    </select>
                  )}
                </Field>
                <Field label="Postazione">
                  {(id) => (
                    <select id={id} name="station" className={inputCls} value={profile.station} onChange={(e) => setProfile({ ...profile, station: e.target.value })}>
                      {withCurrent(dept?.stations, profile.department === me?.department ? me?.station : undefined).map((s) => <option key={s}>{s}</option>)}
                    </select>
                  )}
                </Field>
              </div>
              <fieldset>
                <legend className="mb-1.5 text-sm font-medium">Abilitazioni e patentini</legend>
                <div className="flex flex-wrap gap-1.5">
                  {CERTIFICATIONS.map((c) => {
                    const on = profile.certs.includes(c);
                    return (
                      <button key={c} type="button" aria-pressed={on} onClick={() => setProfile({ ...profile, certs: on ? profile.certs.filter((x) => x !== c) : [...profile.certs, c] })} className={cx('rounded-full border px-3 py-1 text-xs', on ? 'border-brand-600 bg-brand-600 text-white' : 'border-slate-300 text-slate-600 dark:border-slate-700 dark:text-slate-300')}>
                        {on ? '✓ ' : ''}{c}
                      </button>
                    );
                  })}
                </div>
              </fieldset>
            </div>
          </Card>
        )}

        {step === 'roster' && (
          <Card title={`Listone — ${user.department}`} subtitle={`${roster.length} operatori censiti: verifica che il listone sia completo`}>
            <div className="space-y-3" data-testid="onboarding-roster">
              <ul className="max-h-64 divide-y divide-slate-100 overflow-y-auto rounded-xl border border-slate-200 text-sm dark:divide-slate-800 dark:border-slate-700">
                {roster.map((e) => (
                  <li key={e.id} className="flex items-center justify-between gap-2 px-3 py-2">
                    <span className="min-w-0 truncate"><span className="font-medium">{e.name}</span> <span className="text-xs text-slate-500">· {e.role}</span></span>
                    <span className="shrink-0 font-mono text-xs text-slate-500">{e.code}</span>
                  </li>
                ))}
              </ul>

              <div>
                <p className="text-sm font-medium">Operatori mancanti</p>
                <p className="text-xs text-slate-500">Aggiungi chi lavora nel reparto ma non compare nell'elenco.</p>
                <div className="mt-2 space-y-2">
                  {newOps.map((o, i) => {
                    const upd = (patch: Partial<NewOperatorInput>) => setNewOps(newOps.map((x, j) => (j === i ? { ...x, ...patch } : x)));
                    const taken = o.code.trim() !== '' && codeTaken(o.code);
                    return (
                      <div key={i} className="grid grid-cols-2 gap-2 rounded-xl border border-slate-200 p-2 dark:border-slate-700 sm:grid-cols-[7rem_1fr_1fr_1fr_auto]" data-testid="new-operator">
                        <input aria-label="Matricola" name="op-code" className={cx(inputCls, 'font-mono', taken && 'ring-rose-500')} placeholder="EMP-12345" value={o.code} onChange={(e) => upd({ code: e.target.value.toUpperCase() })} />
                        <input aria-label="Nome e cognome" name="op-name" className={inputCls} placeholder="Nome e cognome" value={o.name} onChange={(e) => upd({ name: e.target.value })} />
                        <select aria-label="Mansione" className={inputCls} value={o.role} onChange={(e) => upd({ role: e.target.value })}>
                          {(dept?.roles ?? []).map((r) => <option key={r}>{r}</option>)}
                        </select>
                        <select aria-label="Postazione" className={inputCls} value={o.station} onChange={(e) => upd({ station: e.target.value })}>
                          {(dept?.stations ?? []).map((s) => <option key={s}>{s}</option>)}
                        </select>
                        <Button size="sm" variant="secondary" aria-label="Rimuovi" onClick={() => setNewOps(newOps.filter((_, j) => j !== i))}>✕</Button>
                        {taken && <p className="col-span-full text-xs text-rose-600">Matricola già presente nel listone.</p>}
                      </div>
                    );
                  })}
                  <Button size="sm" variant="secondary" data-testid="add-operator" onClick={() => setNewOps([...newOps, emptyOperator(dept)])}>+ Aggiungi operatore</Button>
                </div>
              </div>

              <label className="flex items-start gap-2 rounded-xl bg-slate-100 p-3 text-sm dark:bg-slate-800">
                <input type="checkbox" className="mt-0.5 h-4 w-4" checked={rosterOk} onChange={(e) => setRosterOk(e.target.checked)} data-testid="roster-confirm" />
                <span>Confermo che il listone del reparto, con le aggiunte, è completo ({roster.length + newOps.length} operatori).</span>
              </label>
              {touched && !opsValid && <p className="text-xs text-rose-600">Completa matricola (EMP-12345) e nome di ogni nuovo operatore.</p>}
            </div>
          </Card>
        )}

        {step === 'confirm' && (
          <Card title="Riepilogo" subtitle="Controlla e invia">
            <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-sm" data-testid="onboarding-summary">
              <dt className="text-slate-500">Telefono</dt><dd className="font-medium">{normalizePhone(phone)}</dd>
              <dt className="text-slate-500">E-mail</dt><dd className="break-all font-medium">{email.trim()}</dd>
              {user.role === 'DIPENDENTE' && profile && (
                <>
                  <dt className="text-slate-500">Nome</dt><dd className="font-medium">{profile.name}</dd>
                  <dt className="text-slate-500">Reparto</dt><dd className="font-medium">{profile.department}</dd>
                  <dt className="text-slate-500">Mansione</dt><dd className="font-medium">{profile.role} · <span className="font-mono text-xs">{profile.station}</span></dd>
                  <dt className="text-slate-500">Abilitazioni</dt><dd className="flex flex-wrap gap-1">{profile.certs.length ? profile.certs.map((c) => <Badge key={c} tone="blue">{c}</Badge>) : '—'}</dd>
                </>
              )}
              {user.role === 'CAPOREPARTO' && (
                <>
                  <dt className="text-slate-500">Listone</dt>
                  <dd className="font-medium">{roster.length} operatori{newOps.length ? ` + ${newOps.length} da aggiungere` : ', confermato'}</dd>
                </>
              )}
            </dl>
          </Card>
        )}

        <div className="flex justify-between gap-2">
          <Button variant="secondary" disabled={index === 0 || busy} onClick={() => setStep(steps[index - 1] ?? step)}>Indietro</Button>
          {step === 'confirm' ? (
            <Button onClick={() => void submit()} disabled={busy} data-testid="onboarding-submit">{busy ? 'Invio…' : 'Conferma e inizia'}</Button>
          ) : (
            <Button onClick={next} data-testid="onboarding-next">Avanti</Button>
          )}
        </div>
      </div>
    </div>
  );
}
