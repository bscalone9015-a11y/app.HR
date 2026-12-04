import { useEffect, useState } from 'react';
import { api } from '../../api/client';
import { ChoiceAnswer, MultiChoiceAnswer, PhoneAnswer, QuestionFlow, Summary, TextAnswer, type Question } from '../../components/QuestionFlow';
import { Badge, Button } from '../../components/ui/primitives';
import type { OnboardingInput } from '../../domain/api';
import { CERTIFICATIONS } from '../../domain/constants';
import { EMAIL_ERROR, isValidEmail, isValidPhone, joinName, PHONE_ERROR, splitName, splitPhone } from '../../domain/contacts';
import { isDeptLead, ROLE_LABEL, type SessionUser } from '../../domain/permissions';
import type { Department, DepartmentId } from '../../domain/types';
import { useApp } from '../../store/appStore';

/**
 * Questionario del primo accesso, una domanda alla volta: nome, cognome, cellulare, e-mail
 * per tutti; reparto, mansione e abilitazioni per il dipendente (la postazione la assegna il QR del totem) (aggiornano il listone);
 * reparto di assegnazione per caporeparto e capoturno.
 */
export function OnboardingWizard({ user }: { user: SessionUser }) {
  const employees = useApp((s) => s.employees);
  const complete = useApp((s) => s.completeOnboarding);
  const logout = useApp((s) => s.logout);
  const me = employees.find((e) => e.id === user.employeeId);
  const isEmployee = user.role === 'DIPENDENTE';
  const isLead = isDeptLead(user.role);

  const initialName = splitName(me?.name ?? user.displayName);
  const initialPhone = splitPhone(user.phone ?? me?.phone);
  const [firstName, setFirstName] = useState(initialName.firstName);
  const [lastName, setLastName] = useState(initialName.lastName);
  const [prefix, setPrefix] = useState(initialPhone.prefix);
  const [number, setNumber] = useState(initialPhone.number);
  const [email, setEmail] = useState(user.email ?? me?.email ?? '');
  const [department, setDepartment] = useState<DepartmentId | undefined>(me?.department ?? user.department);
  const [jobRole, setJobRole] = useState(me?.role ?? '');
  const [certs, setCerts] = useState<string[]>(me?.certs ?? []);
  const [departments, setDepartments] = useState<Department[]>([]);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    void api.departments().then(setDepartments, () => setDepartments(useApp.getState().departments));
  }, []);

  const phone = `${prefix}${number.replace(/\s/g, '')}`;
  const name = joinName(firstName, lastName);
  const dept = departments.find((d) => d.id === department);
  /** Mansioni / postazioni proposte: quelle del reparto, più quella attuale se diversa */
  const options = (list: string[] = [], current?: string) => (current && department === me?.department && !list.includes(current) ? [current, ...list] : list);

  const pickDepartment = (id: DepartmentId) => {
    const d = departments.find((x) => x.id === id);
    setDepartment(id);
    // mansione e postazione restano solo se esistono anche nel nuovo reparto
    const keep = id === me?.department;
    setJobRole((r) => (keep || d?.roles.includes(r) ? r : ''));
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
        hint: 'La macchina su cui lavori la registra il totem quando scansioni il tuo QR',
        valid: !!jobRole,
        error: 'Seleziona la tua mansione.',
        render: (advance) => <ChoiceAnswer name="jobRole" value={jobRole} onPick={setJobRole} advance={advance} choices={options(dept?.roles, me?.role).map((r) => ({ value: r, label: r }))} />,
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
      id: 'leadDepartment',
      title: 'A quale reparto sei assegnato?',
      hint: user.role === 'CAPOREPARTO' ? 'Il listone del reparto scelto ti indicherà come caporeparto' : 'Vedrai il listone, i turni e le macchine del reparto scelto',
      valid: !!department,
      error: 'Seleziona il tuo reparto.',
      render: (advance) => (
        <ChoiceAnswer
          name="department"
          value={department}
          onPick={setDepartment}
          advance={advance}
          choices={departments.map((d) => ({
            value: d.id,
            label: d.id,
            detail: `${employees.filter((e) => e.department === d.id).length} operatori · caporeparto ${d.lead}`,
          }))}
        />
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
                { label: 'Macchina', value: <span className="text-slate-500">assegnata dal QR del totem</span> },
                { label: 'Abilitazioni', value: certs.length ? <span className="flex flex-wrap justify-end gap-1">{certs.map((c) => <Badge key={c} tone="blue">{c}</Badge>)}</span> : 'Nessuna' },
              ]
            : []),
          ...(isLead ? [{ label: 'Reparto', value: department ?? '—' }, { label: 'Ruolo', value: ROLE_LABEL[user.role] }] : []),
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
      profile: isEmployee && department ? { department, role: jobRole, certs } : undefined,
      department: isLead ? department : undefined,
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
