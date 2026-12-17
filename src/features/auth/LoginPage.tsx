import { useEffect, useState, type FormEvent } from 'react';
import { biometricAvailable, biometricName, biometricUser } from '../../lib/biometric';
import { isNativeApp, native } from '../../lib/native';
import { ROLE_LABEL, type Role } from '../../domain/permissions';
import { useApp } from '../../store/appStore';
import { Badge, Button, Field, inputCls } from '../../components/ui/primitives';
import { RegisterPage } from './RegisterPage';
import { SetupPage } from './SetupPage';
import { AppLogo } from '../../components/AppLogo';

const ROLE_HINT: Record<Role, string> = {
  DIPENDENTE: 'Profilo, richieste e turni personali',
  CAPOREPARTO: 'Approvazioni, turni e listone del reparto',
  CAPOTURNO: 'Come il caporeparto, ma giustifica solo ritardi e straordinari (niente permessi)',
  HR: 'Accesso completo: timbrature QR, paghe, account',
  MANAGER: 'Vede tutti i reparti in sola lettura; decide solo per gli impiegati d’ufficio',
  IT: 'Macchine, totem e tornelli delle timbrature; account HR e IT',
};
const ROLE_TONE = { DIPENDENTE: 'slate', CAPOTURNO: 'amber', CAPOREPARTO: 'blue', HR: 'violet', MANAGER: 'green', IT: 'red' } as const;

export function LoginPage() {
  const login = useApp((s) => s.login);
  const loginBiometric = useApp((s) => s.loginBiometric);
  const config = useApp((s) => s.authConfig);
  const [bio, setBio] = useState(false);
  const [lastBioUser, setLastBioUser] = useState(biometricUser);
  useEffect(() => {
    void biometricAvailable().then(setBio);
    // nell'app Android / iOS l'attivazione è salvata nel portachiavi del telefono:
    // la memoria della pagina può non saperlo, quindi chiediamo al telefono
    if (isNativeApp())
      void native.bioStatus().then(
        (s) => setLastBioUser(s.enrolled ? (s.username ?? biometricUser() ?? 'attivo su questo telefono') : null),
        () => undefined,
      );
  }, []);
  const bioLogin = async () => {
    if (busy) return;
    setBusy(true);
    await loginBiometric();
    setBusy(false);
  };
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [registering, setRegistering] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    await login(username, password);
    setBusy(false);
  };

  const fill = (u: string) => {
    setUsername(u);
    if (config?.demoPassword) setPassword(config.demoPassword);
  };

  const accounts = config?.demoAccounts ?? [];
  const byRole = (r: Role) => accounts.filter((a) => a.role === r);

  if (config?.setup) return <SetupPage />;
  if (registering && config?.registration) return <RegisterPage onBack={() => setRegistering(false)} />;

  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-slate-50 px-4 py-10 dark:bg-slate-950 dark:text-slate-100">
      <div className="w-full max-w-sm">
        <div className="mb-6 flex items-center gap-3">
          <AppLogo className="h-11 w-11" />
          <div>
            <h1 className="text-lg font-semibold">WorkShift Pro</h1>
            <p className="text-sm text-slate-500">Accedi con le tue credenziali aziendali</p>
          </div>
        </div>
        {bio && (
          <div className="mb-4 rounded-2xl border border-slate-200 bg-white p-5 text-center shadow-sm dark:border-slate-800 dark:bg-slate-900" data-testid="biometric-login">
            <button
              type="button"
              onClick={() => void bioLogin()}
              disabled={busy}
              data-testid="biometric-login-button"
              className="mx-auto flex w-full items-center justify-center gap-3 rounded-xl bg-brand-600 px-4 py-3.5 text-base font-semibold text-white shadow-sm transition hover:bg-brand-700 disabled:opacity-60"
            >
              <FaceIdIcon />
              Accedi con {biometricName()}
            </button>
            <p className="mt-2 text-xs text-slate-500">
              {lastBioUser ? `Ultimo accesso biometrico: ${lastBioUser}` : 'Attivalo dal menu utente dopo il primo accesso con password.'}
            </p>
          </div>
        )}
        <form onSubmit={submit} className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900" data-testid="login-form">
          <Field label="Matricola, nome utente o email">
            {(id) => <input id={id} name="username" autoComplete="username" autoCapitalize="none" spellCheck={false} required className={inputCls} value={username} onChange={(e) => setUsername(e.target.value)} placeholder="es. emp-89421" />}
          </Field>
          <Field label="Password">
            {(id) => <input id={id} name="password" type="password" autoComplete="current-password" required className={inputCls} value={password} onChange={(e) => setPassword(e.target.value)} />}
          </Field>
          <Button type="submit" className="w-full" disabled={busy || !username || !password} data-testid="login-submit">
            {busy ? 'Accesso…' : 'Accedi'}
          </Button>
        </form>

        {config?.registration && (
          <div className="mt-4 rounded-2xl border border-slate-200 bg-white p-4 text-center shadow-sm dark:border-slate-800 dark:bg-slate-900">
            <p className="text-sm font-medium">Sei un nuovo lavoratore?</p>
            <p className="mb-3 text-xs text-slate-500">
              {config?.approval
                ? 'Ti serve il codice aziendale dell’ufficio HR: dopo la registrazione l’HR approva la richiesta.'
                : 'Crea il tuo account e scegli il reparto: mansione e ruoli te li assegna l’ufficio HR.'}
            </p>
            <Button type="button" variant="secondary" className="w-full" onClick={() => setRegistering(true)} data-testid="register-open">
              Registrati
            </Button>
          </div>
        )}

        {config?.demo && accounts.length > 0 && (
          <div className="mt-6 rounded-2xl border border-dashed border-slate-300 p-4 dark:border-slate-700" data-testid="demo-accounts">
            <p className="text-sm font-semibold">Account demo</p>
            <p className="mb-3 text-xs text-slate-500">
              Password per tutti: <code className="rounded bg-slate-100 px-1 py-0.5 dark:bg-slate-800">{config.demoPassword}</code>. Tocca un account per compilare il form.
            </p>
            {(['IT', 'HR', 'MANAGER', 'CAPOREPARTO', 'CAPOTURNO', 'DIPENDENTE'] as const).map((role) => {
              const list = byRole(role);
              if (!list.length) return null;
              const shown = role === 'DIPENDENTE' ? list.slice(0, 4) : list;
              return (
                <div key={role} className="mb-3 last:mb-0">
                  <div className="mb-1 flex items-center gap-2">
                    <Badge tone={ROLE_TONE[role]}>{ROLE_LABEL[role]}</Badge>
                    <span className="text-[11px] text-slate-500">{ROLE_HINT[role]}</span>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {shown.map((a) => (
                      <button key={a.username} type="button" onClick={() => fill(a.username)} title={a.detail} className="rounded-lg bg-white px-2 py-1 font-mono text-xs ring-1 ring-inset ring-slate-300 hover:bg-slate-50 dark:bg-slate-800 dark:ring-slate-700">
                        {a.username}
                      </button>
                    ))}
                    {list.length > shown.length && <span className="self-center text-[11px] text-slate-500">+{list.length - shown.length} (matricola in minuscolo)</span>}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}

/** Icona viso/impronta per il pulsante di accesso biometrico */
export function FaceIdIcon({ className = 'h-6 w-6' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" className={className} aria-hidden>
      <path d="M4 8V6a2 2 0 0 1 2-2h2M16 4h2a2 2 0 0 1 2 2v2M20 16v2a2 2 0 0 1-2 2h-2M8 20H6a2 2 0 0 1-2-2v-2" />
      <path d="M9 9.5v1M15 9.5v1M12 9.5v3.5h-1M9.5 15.5c1.5 1.2 3.5 1.2 5 0" />
    </svg>
  );
}
