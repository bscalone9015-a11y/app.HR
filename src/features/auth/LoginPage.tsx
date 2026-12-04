import { useState, type FormEvent } from 'react';
import { ROLE_LABEL, type Role } from '../../domain/permissions';
import { useApp } from '../../store/appStore';
import { Badge, Button, Field, inputCls } from '../../components/ui/primitives';

const ROLE_HINT: Record<Role, string> = {
  DIPENDENTE: 'Profilo, richieste e turni personali',
  CAPOREPARTO: 'Approvazioni, turni e listone del reparto',
  CAPOTURNO: 'Come il caporeparto, ma giustifica solo ritardi e straordinari (niente permessi)',
  HR: 'Accesso completo: timbrature QR, paghe, account',
};
const ROLE_TONE = { DIPENDENTE: 'slate', CAPOTURNO: 'amber', CAPOREPARTO: 'blue', HR: 'violet' } as const;

export function LoginPage() {
  const login = useApp((s) => s.login);
  const config = useApp((s) => s.authConfig);
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);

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

  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-slate-50 px-4 py-10 dark:bg-slate-950 dark:text-slate-100">
      <div className="w-full max-w-sm">
        <div className="mb-6 flex items-center gap-3">
          <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-brand-600 text-lg font-bold text-white">W</div>
          <div>
            <h1 className="text-lg font-semibold">WorkShift Pro</h1>
            <p className="text-sm text-slate-500">Accedi con le tue credenziali aziendali</p>
          </div>
        </div>
        <form onSubmit={submit} className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm dark:border-slate-800 dark:bg-slate-900" data-testid="login-form">
          <Field label="Nome utente o matricola">
            {(id) => <input id={id} name="username" autoComplete="username" autoCapitalize="none" spellCheck={false} required className={inputCls} value={username} onChange={(e) => setUsername(e.target.value)} placeholder="es. emp-89421" />}
          </Field>
          <Field label="Password">
            {(id) => <input id={id} name="password" type="password" autoComplete="current-password" required className={inputCls} value={password} onChange={(e) => setPassword(e.target.value)} />}
          </Field>
          <Button type="submit" className="w-full" disabled={busy || !username || !password} data-testid="login-submit">
            {busy ? 'Accesso…' : 'Accedi'}
          </Button>
        </form>

        {config?.demo && accounts.length > 0 && (
          <div className="mt-6 rounded-2xl border border-dashed border-slate-300 p-4 dark:border-slate-700" data-testid="demo-accounts">
            <p className="text-sm font-semibold">Account demo</p>
            <p className="mb-3 text-xs text-slate-500">
              Password per tutti: <code className="rounded bg-slate-100 px-1 py-0.5 dark:bg-slate-800">{config.demoPassword}</code>. Tocca un account per compilare il form.
            </p>
            {(['HR', 'CAPOREPARTO', 'CAPOTURNO', 'DIPENDENTE'] as const).map((role) => {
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
