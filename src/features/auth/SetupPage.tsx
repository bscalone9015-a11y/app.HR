import { useState } from 'react';
import { PhoneAnswer, QuestionFlow, Summary, TextAnswer, type Question } from '../../components/QuestionFlow';
import { EMAIL_ERROR, isValidEmail, isValidPhone, joinName, PHONE_ERROR } from '../../domain/contacts';
import { useApp } from '../../store/appStore';

const USERNAME = /^[a-z0-9._-]{3,40}$/;

/**
 * Primo avvio della versione ufficiale: nessun account esiste ancora. Si crea l'account IT,
 * che codifica macchine, totem e tornelli e poi crea il primo account HR. Il server accetta
 * questa configurazione una sola volta, finché il database non ha nessun account.
 */
export function SetupPage() {
  const setup = useApp((s) => s.setup);
  const [firstName, setFirstName] = useState('');
  const [lastName, setLastName] = useState('');
  const [prefix, setPrefix] = useState('+39');
  const [number, setNumber] = useState('');
  const [email, setEmail] = useState('');
  const [username, setUsername] = useState('it.admin');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);

  const phone = `${prefix}${number.replace(/\s/g, '')}`;
  const user = username.trim().toLowerCase();

  const questions: Question[] = [
    {
      id: 'firstName',
      title: 'Chi configura l’app?',
      hint: 'Il nome del responsabile IT',
      valid: firstName.trim().length >= 1,
      error: 'Inserisci il nome.',
      render: () => <TextAnswer name="firstName" autoComplete="given-name" autoCapitalize="words" placeholder="Nome" value={firstName} onValue={setFirstName} />,
    },
    {
      id: 'lastName',
      title: 'Cognome',
      valid: lastName.trim().length >= 1,
      error: 'Inserisci il cognome.',
      render: () => <TextAnswer name="lastName" autoComplete="family-name" autoCapitalize="words" placeholder="Cognome" value={lastName} onValue={setLastName} />,
    },
    {
      id: 'phone',
      title: 'Numero di cellulare',
      hint: 'Il prefisso +39 è già impostato: scrivi solo il numero',
      valid: isValidPhone(phone) && number.replace(/\D/g, '').length >= 6,
      error: PHONE_ERROR,
      render: () => <PhoneAnswer prefix={prefix} number={number} onPrefix={setPrefix} onNumber={setNumber} />,
    },
    {
      id: 'email',
      title: 'Indirizzo e-mail',
      hint: 'Potrai usarla per accedere',
      valid: isValidEmail(email),
      error: EMAIL_ERROR,
      render: () => <TextAnswer name="email" type="email" inputMode="email" autoComplete="email" autoCapitalize="none" placeholder="it@azienda.it" value={email} onValue={setEmail} />,
    },
    {
      id: 'username',
      title: 'Nome utente dell’account IT',
      hint: 'Lettere minuscole, numeri, punto o trattino',
      valid: USERNAME.test(user),
      error: 'Nome utente: 3-40 caratteri tra lettere, numeri, punto, trattino.',
      render: () => <TextAnswer name="username" autoComplete="username" autoCapitalize="none" placeholder="it.admin" value={username} onValue={setUsername} />,
    },
    {
      id: 'password',
      title: 'Scegli una password',
      hint: 'Almeno 8 caratteri: è l’account con cui si configura tutta l’app',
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
      hint: 'Dopo potrai codificare macchine, totem e tornelli e creare il primo account HR',
      valid: true,
      render: () => (
        <Summary
          rows={[
            { label: 'Nome', value: joinName(firstName, lastName) },
            { label: 'Cellulare', value: `${prefix} ${number.trim()}` },
            { label: 'E-mail', value: email.trim() },
            { label: 'Nome utente', value: user },
            { label: 'Profilo', value: 'IT' },
          ]}
        />
      ),
    },
  ];

  const submit = async () => {
    setBusy(true);
    await setup({ firstName, lastName, phone, email: email.trim(), username: user, password });
    setBusy(false);
  };

  return (
    <div className="min-h-screen bg-slate-50 px-4 py-6 dark:bg-slate-950 dark:text-slate-100" data-testid="setup">
      <div className="mx-auto max-w-lg">
        <header className="mb-6 flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-brand-600 text-lg font-bold text-white">W</div>
          <div>
            <h1 className="font-semibold leading-tight">Configurazione iniziale</h1>
            <p className="text-xs text-slate-500">Nessun account ancora: crea l’account IT</p>
          </div>
        </header>
        <QuestionFlow questions={questions} onSubmit={() => void submit()} submitLabel="Crea l’account IT" busy={busy} />
      </div>
    </div>
  );
}
