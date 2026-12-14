import { useState } from 'react';
import { PhoneAnswer, QuestionFlow, ChoiceAnswer, Summary, TextAnswer, type Question } from '../../components/QuestionFlow';
import { Button } from '../../components/ui/primitives';
import { EMAIL_ERROR, isValidEmail, isValidPhone, joinName, PHONE_ERROR } from '../../domain/contacts';
import type { DepartmentId } from '../../domain/types';
import { useApp } from '../../store/appStore';

/**
 * Registrazione di un nuovo lavoratore, una domanda alla volta. Tutti entrano come lavoratori:
 * l'unica scelta è il reparto, che aggiorna il listone. Mansione e ruoli (antincendio, primo
 * soccorso, carrellista…) li affida poi l'ufficio HR. Email e telefono identificano l'account:
 * non possono essere già usati da un altro.
 */
export function RegisterPage({ onBack }: { onBack: () => void }) {
  const register = useApp((s) => s.register);
  const departments = useApp((s) => s.authConfig?.departments ?? []);
  const [firstName, setFirstName] = useState('');
  const [lastName, setLastName] = useState('');
  const [prefix, setPrefix] = useState('+39');
  const [number, setNumber] = useState('');
  const [email, setEmail] = useState('');
  const [department, setDepartment] = useState<DepartmentId | undefined>();
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);

  const phone = `${prefix}${number.replace(/\s/g, '')}`;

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
      hint: 'Potrai usarla per accedere, insieme alla matricola',
      valid: isValidEmail(email),
      error: EMAIL_ERROR,
      render: () => <TextAnswer name="email" type="email" inputMode="email" autoComplete="email" autoCapitalize="none" placeholder="nome@azienda.it" value={email} onValue={setEmail} />,
    },
    {
      id: 'department',
      title: 'In quale reparto lavori?',
      hint: 'Entrerai nel listone del reparto. Mansione e ruoli te li assegna l’ufficio HR',
      valid: !!department,
      error: 'Seleziona il tuo reparto.',
      render: (advance) => (
        <ChoiceAnswer name="department" value={department} onPick={setDepartment} advance={advance} choices={departments.map((d) => ({ value: d, label: d }))} />
      ),
    },
    {
      id: 'password',
      title: 'Scegli una password',
      hint: 'Almeno 8 caratteri',
      valid: password.length >= 8,
      error: 'La password deve avere almeno 8 caratteri.',
      render: () => <TextAnswer name="new-password" type="password" autoComplete="new-password" placeholder="Password" value={password} onValue={setPassword} />,
    },
    {
      id: 'confirm',
      title: 'Ripeti la password',
      valid: confirm === password,
      error: 'Le due password non coincidono.',
      render: () => <TextAnswer name="confirm-password" type="password" autoComplete="new-password" placeholder="Ripeti la password" value={confirm} onValue={setConfirm} />,
    },
    {
      id: 'summary',
      title: 'È tutto corretto?',
      hint: 'Se qualcosa non va torna indietro e correggi',
      valid: true,
      render: () => (
        <Summary
          rows={[
            { label: 'Nome', value: joinName(firstName, lastName) },
            { label: 'Cellulare', value: `${prefix} ${number.trim()}` },
            { label: 'E-mail', value: email.trim() },
            { label: 'Reparto', value: department ?? '—' },
            { label: 'Profilo', value: 'Lavoratore' },
            { label: 'Mansione e ruoli', value: <span className="text-slate-500">assegnati dall’ufficio HR</span> },
            { label: 'Matricola', value: <span className="text-slate-500">assegnata alla registrazione</span> },
          ]}
        />
      ),
    },
  ];

  const submit = async () => {
    if (!department) return;
    setBusy(true);
    await register({ firstName, lastName, phone, email: email.trim(), department, password });
    setBusy(false);
  };

  return (
    <div className="min-h-screen bg-slate-50 px-4 py-6 dark:bg-slate-950 dark:text-slate-100" data-testid="register">
      <div className="mx-auto max-w-lg">
        <header className="mb-6 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-brand-600 text-lg font-bold text-white">W</div>
            <div>
              <h1 className="font-semibold leading-tight">Registrati come nuovo lavoratore</h1>
              <p className="text-xs text-slate-500">Un account per persona · ci vuole un minuto</p>
            </div>
          </div>
          <Button size="sm" variant="secondary" onClick={onBack} data-testid="register-back">Ho già un account</Button>
        </header>
        <QuestionFlow questions={questions} onSubmit={() => void submit()} submitLabel="Crea il mio account" busy={busy} />
      </div>
    </div>
  );
}
