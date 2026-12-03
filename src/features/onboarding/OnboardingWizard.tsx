import { useEffect, useMemo, useState } from 'react';
import { api } from '../../api/client';
import { ChoiceAnswer, MultiChoiceAnswer, PhoneAnswer, QuestionFlow, Summary, TextAnswer, type Question } from '../../components/QuestionFlow';
import { Badge, Button, cx, inputCls } from '../../components/ui/primitives';
import type { NewOperatorInput, OnboardingInput } from '../../domain/api';
import { CERTIFICATIONS } from '../../domain/constants';
import { EMAIL_ERROR, isValidEmail, isValidPhone, joinName, PHONE_ERROR, splitName, splitPhone } from '../../domain/contacts';
import { ROLE_LABEL, type SessionUser } from '../../domain/permissions';
import type { Department, DepartmentId } from '../../domain/types';
import { useApp } from '../../store/appStore';

const emptyOperator = (department?: Department): NewOperatorInput => ({
  code: '',
  name: '',
  role: department?.roles[0] ?? '',
  station: department?.stations[0] ?? '',
});

/**
 * Questionario del primo accesso, una domanda alla volta: nome, cognome, cellulare, e-mail
 * per tutti; reparto, mansione, postazione e abilitazioni per il dipendente (aggiornano il listone);
 * verifica del listone e operatori mancanti per il caporeparto.
 */
export function OnboardingWizard({ user }: { user: SessionUser }) {
  const employees = useApp((s) => s.employees);
  const complete = useApp((s) => s.completeOnboarding);
  const logout = useApp((s) => s.logout);
  const me = employees.find((e) => e.id === user.employeeId);
  const isEmployee = user.role === 'DIPENDENTE';
  const isLead = user.role === 'CAPOREPARTO';

  const initialName = splitName(me?.name ?? user.displayName);
  const initialPhone = splitPhone(user.phone ?? me?.phone);
  const [firstName, setFirstName] = useState(initialName.firstName);
  const [lastName, setLastName] = useState(initialName.lastName);
  const [prefix, setPrefix] = useState(initialPhone.prefix);
  const [number, setNumber] = useState(initialPhone.number);
  const [email, setEmail] = useState(user.email ?? me?.email ?? '');
  const [department, setDepartment] = useState<DepartmentId | undefined>(me?.department);
  const [jobRole, setJobRole] = useState(me?.role ?? '');
  const [station, setStation] = useState(me?.station ?? '');
  const [certs, setCerts] = useState<string[]>(me?.certs ?? []);
  const [rosterAnswer, setRosterAnswer] = useState<'complete' | 'missing' | undefined>();
  const [newOps, setNewOps] = useState<NewOperatorInput[]>([]);
  const [departments, setDepartments] = useState<Department[]>([]);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    void api.departments().then(setDepartments, () => setDepartments(useApp.getState().departments));
  }, []);

  const phone = `${prefix}${number.replace(/\s/g, '')}`;
  const name = joinName(firstName, lastName);
  const dept = departments.find((d) => d.id === (isEmployee ? department : user.department));
  const roster = useMemo(() => employees.filter((e) => e.department === user.department), [employees, user.department]);
  /** Mansioni / postazioni proposte: quelle del reparto, più quella attuale se diversa */
  const options = (list: string[] = [], current?: string) => (current && department === me?.department && !list.includes(current) ? [current, ...list] : list);
  const codeTaken = (code: string) => employees.some((e) => e.code === code.trim().toUpperCase());
  const opsValid = newOps.length > 0 && newOps.every((o) => /^EMP-\d{3,10}$/i.test(o.code.trim()) && !codeTaken(o.code) && o.name.trim().length >= 2 && o.role && o.station) && new Set(newOps.map((o) => o.code.trim().toUpperCase())).size === newOps.length;

  const pickDepartment = (id: DepartmentId) => {
    const d = departments.find((x) => x.id === id);
    setDepartment(id);
    // mansione e postazione restano solo se esistono anche nel nuovo reparto
    const keep = id === me?.department;
    setJobRole((r) => (keep || d?.roles.includes(r) ? r : ''));
    setStation((s) => (keep || d?.stations.includes(s) ? s : ''));
  };

  const questions: Question[] = [
    {
      id: 'firstName',
      title: 'Come ti chiami?',
      hint: 'Scrivi il tuo nome',
      valid: firstName.trim().length >= 1,
      error: 'Inserisci il tuo nome.',
      render: () => <TextAnswer name="firstName" autoComplete="given-name" autoCapitalize="words" placeholder="Nome" value={firstName} onValue={setFirstName} />,
    },
    {
      id: 'lastName',
      title: `Qual è il tuo cognome${firstName.trim() ? `, ${joinName(firstName, '')}` : ''}?`,
      valid: lastName.trim().length >= 1,
      error: 'Inserisci il tuo cognome.',
      render: () => <TextAnswer name="lastName" autoComplete="family-name" autoCapitalize="words" placeholder="Cognome" value={lastName} onValue={setLastName} />,
    },
    {
      id: 'phone',
      title: 'Inserisci il numero di cellulare',
      hint: 'Il prefisso +39 è già impostato: scrivi solo il numero',
      valid: isValidPhone(phone) && number.replace(/\D/g, '').length >= 6,
      error: PHONE_ERROR,
      render: () => <PhoneAnswer prefix={prefix} number={number} onPrefix={setPrefix} onNumber={setNumber} />,
    },
    {
      id: 'email',
      title: 'Inserisci il tuo indirizzo e-mail',
      valid: isValidEmail(email),
      error: EMAIL_ERROR,
      render: () => <TextAnswer name="email" type="email" inputMode="email" autoComplete="email" autoCapitalize="none" placeholder="nome@azienda.it" value={email} onValue={setEmail} />,
    },
  ];

  if (isEmployee) {
    questions.push(
      {
        id: 'department',
        title: 'A quale reparto sei stato assegnato?',
        hint: 'Il listone del reparto si aggiorna con la tua scelta',
        valid: !!department,
        error: 'Seleziona il tuo reparto.',
        render: (advance) => (
          <ChoiceAnswer
            name="department"
            value={department}
            onPick={pickDepartment}
            advance={advance}
            choices={departments.map((d) => ({ value: d.id, label: d.id, detail: `Caporeparto ${d.lead}` }))}
          />
        ),
      },
      {
        id: 'jobRole',
        title: 'Qual è la tua mansione?',
        valid: !!jobRole,
        error: 'Seleziona la tua mansione.',
        render: (advance) => <ChoiceAnswer name="jobRole" value={jobRole} onPick={setJobRole} advance={advance} choices={options(dept?.roles, me?.role).map((r) => ({ value: r, label: r }))} />,
      },
      {
        id: 'station',
        title: 'In quale postazione lavori?',
        valid: !!station,
        error: 'Seleziona la tua postazione.',
        render: (advance) => <ChoiceAnswer name="station" value={station} onPick={setStation} advance={advance} choices={options(dept?.stations, me?.station).map((s) => ({ value: s, label: s }))} />,
      },
      {
        id: 'certs',
        title: 'Hai abilitazioni o patentini?',
        hint: 'Seleziona tutti quelli che hai, poi premi Avanti',
        valid: true,
        render: () => <MultiChoiceAnswer options={CERTIFICATIONS} values={certs} onChange={setCerts} noneLabel="Nessuna" />,
      },
    );
  }

  if (isLead) {
    questions.push({
      id: 'roster',
      title: `Il listone del reparto ${user.department} è completo?`,
      hint: `Ci sono ${roster.length} operatori censiti`,
      valid: !!rosterAnswer,
      error: 'Rispondi per proseguire.',
      render: (advance) => (
        <div className="space-y-3">
          <ul className="max-h-48 divide-y divide-slate-100 overflow-y-auto rounded-xl border border-slate-200 text-sm dark:divide-slate-800 dark:border-slate-700" data-testid="onboarding-roster">
            {roster.map((e) => (
              <li key={e.id} className="flex items-center justify-between gap-2 px-3 py-2">
                <span className="min-w-0 truncate"><span className="font-medium">{e.name}</span> <span className="text-xs text-slate-500">· {e.role}</span></span>
                <span className="shrink-0 font-mono text-xs text-slate-500">{e.code}</span>
              </li>
            ))}
          </ul>
          <ChoiceAnswer
            name="roster"
            value={rosterAnswer}
            onPick={(v) => {
              setRosterAnswer(v);
              if (v === 'missing' && newOps.length === 0) setNewOps([emptyOperator(dept)]);
              if (v === 'complete') setNewOps([]);
            }}
            advance={advance}
            choices={[
              { value: 'complete', label: 'Sì, è completo' },
              { value: 'missing', label: 'No, mancano degli operatori', detail: 'Li aggiungi nella prossima domanda' },
            ]}
          />
        </div>
      ),
    });
    if (rosterAnswer === 'missing')
      questions.push({
        id: 'newOperators',
        title: 'Chi manca nel listone?',
        hint: 'Per ogni operatore: matricola, nome e cognome, mansione e postazione',
        valid: opsValid,
        error: 'Completa matricola (EMP-12345, non già presente) e nome di ogni operatore.',
        render: () => (
          <div className="space-y-2">
            {newOps.map((o, i) => {
              const upd = (patch: Partial<NewOperatorInput>) => setNewOps(newOps.map((x, j) => (j === i ? { ...x, ...patch } : x)));
              const taken = o.code.trim() !== '' && codeTaken(o.code);
              return (
                <div key={i} className="grid grid-cols-2 gap-2 rounded-xl border border-slate-200 p-2 dark:border-slate-700" data-testid="new-operator">
                  <input aria-label="Matricola" name="op-code" className={cx(inputCls, 'font-mono', taken && 'ring-rose-500')} placeholder="EMP-12345" value={o.code} onChange={(e) => upd({ code: e.target.value.toUpperCase() })} />
                  <input aria-label="Nome e cognome" name="op-name" className={inputCls} placeholder="Nome e cognome" value={o.name} onChange={(e) => upd({ name: e.target.value })} />
                  <select aria-label="Mansione" className={inputCls} value={o.role} onChange={(e) => upd({ role: e.target.value })}>
                    {(dept?.roles ?? []).map((r) => <option key={r}>{r}</option>)}
                  </select>
                  <select aria-label="Postazione" className={inputCls} value={o.station} onChange={(e) => upd({ station: e.target.value })}>
                    {(dept?.stations ?? []).map((s) => <option key={s}>{s}</option>)}
                  </select>
                  {taken && <p className="col-span-2 text-xs text-rose-600">Matricola già presente nel listone.</p>}
                  {newOps.length > 1 && <button type="button" className="col-span-2 text-left text-xs text-rose-600" onClick={() => setNewOps(newOps.filter((_, j) => j !== i))}>Rimuovi</button>}
                </div>
              );
            })}
            <Button type="button" size="sm" variant="secondary" data-testid="add-operator" onClick={() => setNewOps([...newOps, emptyOperator(dept)])}>+ Un altro operatore</Button>
          </div>
        ),
      });
  }

  questions.push({
    id: 'summary',
    title: 'È tutto corretto?',
    hint: 'Se qualcosa non va torna indietro e correggi',
    valid: true,
    render: () => (
      <Summary
        rows={[
          { label: 'Nome', value: name },
          { label: 'Cellulare', value: `${prefix} ${number.trim()}` },
          { label: 'E-mail', value: email.trim() },
          ...(isEmployee
            ? [
                { label: 'Reparto', value: department ?? '—' },
                { label: 'Mansione', value: jobRole },
                { label: 'Postazione', value: <span className="font-mono">{station}</span> },
                { label: 'Abilitazioni', value: certs.length ? <span className="flex flex-wrap justify-end gap-1">{certs.map((c) => <Badge key={c} tone="blue">{c}</Badge>)}</span> : 'Nessuna' },
              ]
            : []),
          ...(isLead ? [{ label: 'Listone', value: newOps.length ? `${roster.length} operatori + ${newOps.length} da aggiungere` : `${roster.length} operatori, completo` }] : []),
        ]}
      />
    ),
  });

  const submit = async () => {
    setBusy(true);
    const body: OnboardingInput = {
      firstName,
      lastName,
      phone,
      email: email.trim(),
      profile: isEmployee && department ? { department, role: jobRole, station, certs } : undefined,
      newOperators: isLead ? newOps.map((o) => ({ ...o, code: o.code.trim().toUpperCase(), name: o.name.trim() })) : undefined,
    };
    await complete(body);
    setBusy(false);
  };

  return (
    <div className="min-h-screen bg-slate-50 px-4 py-6 dark:bg-slate-950 dark:text-slate-100" data-testid="onboarding">
      <div className="mx-auto max-w-lg">
        <header className="mb-6 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-brand-600 text-lg font-bold text-white">W</div>
            <div>
              <h1 className="font-semibold leading-tight">Benvenuto in WorkShift Pro</h1>
              <p className="text-xs text-slate-500">Primo accesso · {ROLE_LABEL[user.role]} · ci vuole un minuto</p>
            </div>
          </div>
          <Button size="sm" variant="secondary" onClick={() => void logout()}>Esci</Button>
        </header>
        <QuestionFlow questions={questions} onSubmit={() => void submit()} submitLabel="Conferma e inizia" busy={busy} />
      </div>
    </div>
  );
}
