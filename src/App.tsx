import { useEffect, useState } from 'react';
import { Toaster } from './components/ui/Toaster';
import { Badge, Button, cx } from './components/ui/primitives';
import { can, ROLE_LABEL } from './domain/permissions';
import { BiometricOffer, BiometricSettings } from './features/auth/BiometricSettings';
import { ChangePasswordModal } from './features/auth/ChangePasswordModal';
import { LoginPage } from './features/auth/LoginPage';
import { NotificationBell } from './features/notifications/NotificationBell';
import { EmployeeView, isPersonalPage } from './features/employee/EmployeeView';
import { ManagerView } from './features/manager/ManagerView';
import { biometricName } from './lib/biometric';
import { usePage } from './lib/usePage';
import { OnboardingWizard } from './features/onboarding/OnboardingWizard';
import { BottomDock, type DockItem } from './components/BottomDock';
import { managedEmployees } from './domain/hierarchy';
import { useApp } from './store/appStore';

type View = 'manage' | 'employee';

function Splash({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-50 p-6 dark:bg-slate-950 dark:text-slate-100">
      <div className="max-w-sm text-center">
        <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-2xl bg-brand-600 text-xl font-bold text-white">W</div>
        {children}
      </div>
    </div>
  );
}

export default function App() {
  const auth = useApp((s) => s.auth);
  const bootstrap = useApp((s) => s.bootstrap);

  useEffect(() => {
    void bootstrap();
  }, [bootstrap]);

  return (
    <>
      {auth === 'checking' ? (
        <Splash><p className="text-sm text-slate-600 dark:text-slate-400" role="status">Verifica della sessione…</p></Splash>
      ) : auth === 'anonymous' ? (
        <LoginPage />
      ) : (
        <Workspace />
      )}
      <Toaster />
    </>
  );
}

/** Area riservata: contenuti e funzioni in base al ruolo dell'utente */
function Workspace() {
  const user = useApp((s) => s.user);
  const status = useApp((s) => s.status);
  const error = useApp((s) => s.error);
  const live = useApp((s) => s.live);
  const employees = useApp((s) => s.employees);
  const connect = useApp((s) => s.connect);
  const refresh = useApp((s) => s.refresh);
  const logout = useApp((s) => s.logout);
  const resetDemo = useApp((s) => s.resetDemo);
  const demo = useApp((s) => s.authConfig?.demo ?? false);
  const [view, setView] = useState<View>('manage');
  const [viewAs, setViewAs] = useState('');
  const [pwdOpen, setPwdOpen] = useState(false);
  const [bioOpen, setBioOpen] = useState(false);
  const [page, go] = usePage();
  const jobRoles = useApp((s) => s.jobRoles);
  const requests = useApp((s) => s.requests);
  const justifications = useApp((s) => s.justifications);

  useEffect(() => connect(), [connect, user?.id]);

  if (!user) return null;
  const isEmployee = user.role === 'DIPENDENTE';
  const isHr = user.role === 'HR';
  // HR può aprire la vista dipendente di chiunque (con la gestione delle timbrature QR)
  const employeeId = isEmployee ? user.employeeId ?? '' : employees.some((e) => e.id === viewAs) ? viewAs : employees[0]?.id ?? '';
  const showEmployee = isEmployee || (isHr && view === 'employee');

  if (status !== 'ready')
    return (
      <Splash>
        {status === 'loading' ? (
          <p className="text-sm text-slate-600 dark:text-slate-400" role="status">Caricamento dati…</p>
        ) : (
          <div role="alert">
            <p className="font-semibold">Server non raggiungibile</p>
            <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">{error}</p>
            <Button className="mt-4" onClick={() => void refresh()}>Riprova</Button>
          </div>
        )}
      </Splash>
    );

  // primo accesso: questionario iniziale prima di entrare nell'app
  if (!user.onboarded) return <OnboardingWizard user={user} />;

  // barra in basso: le pagine più usate per ruolo, con il QR lavoratore al centro
  const teamIds = new Set(managedEmployees(jobRoles, employees, user.employeeId).map((e) => e.id));
  const teamPending = requests.filter((r) => teamIds.has(r.employeeId) && r.status === 'In attesa').length
    + justifications.filter((j) => teamIds.has(j.employeeId) && j.status === 'In attesa').length;
  const leadPending = requests.filter((r) => r.status === 'In attesa' && r.department === user.department).length
    + justifications.filter((j) => j.status === 'In attesa' && j.department === user.department).length;
  const hrManage = isHr && view === 'manage';
  const dockItems: DockItem[] = isHr
    ? hrManage
      ? [
          { id: null, label: 'Home', icon: 'home' },
          { id: 'approvals', label: 'Permessi', icon: 'check' },
          { id: 'users', label: 'Utenti', icon: 'key' },
          { id: 'assignments', label: 'Mansioni', icon: 'badge' },
        ]
      : [
          { id: null, label: 'Home', icon: 'home' },
          { id: 'me-ferie', label: 'Ferie', icon: 'calendar' },
          { id: 'me-turni', label: 'Turni', icon: 'clock' },
          { id: 'me-profilo', label: 'Profilo', icon: 'user' },
        ]
    : isEmployee
      ? [
          { id: null, label: 'Home', icon: 'home' },
          { id: 'me-ferie', label: 'Ferie', icon: 'calendar' },
          teamIds.size ? { id: 'me-squadra', label: 'Squadra', icon: 'users', badge: teamPending } : { id: 'me-turni', label: 'Turni', icon: 'clock' },
          { id: 'me-profilo', label: 'Profilo', icon: 'user' },
        ]
      : [
          { id: null, label: 'Home', icon: 'home' },
          { id: 'approvals', label: 'Permessi', icon: 'check', badge: leadPending },
          { id: 'me-ferie', label: 'Ferie', icon: 'calendar' },
          { id: 'me-profilo', label: 'Profilo', icon: 'user' },
        ];
  // HR in gestione non ha un badge personale: il QR apre la postazione di lettura delle timbrature
  const dockCenter = hrManage ? { id: 'scans', label: 'Timbrature QR' } : { id: 'me-badge', label: 'QR lavoratore: badge per le timbrature' };

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 dark:text-slate-100">
      <header className="sticky top-0 z-30 border-b border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3">
          <div className="flex items-center gap-2">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-brand-600 font-bold text-white">W</div>
            <div className="leading-tight">
              <p className="font-semibold">WorkShift Pro</p>
              <p className="text-[11px] text-slate-500">{user.department ?? (isHr ? 'Tutti i reparti' : 'Area personale')}</p>
            </div>
          </div>
          <div className="ml-auto flex flex-wrap items-center gap-2">
            {isHr && (
              <div className="inline-flex rounded-lg bg-slate-100 p-0.5 dark:bg-slate-800" role="tablist" aria-label="Vista">
                {(['manage', 'employee'] as const).map((v) => (
                  <button key={v} role="tab" type="button" aria-selected={view === v} data-testid={`view-${v}`} onClick={() => { setView(v); go(null); }} className={cx('rounded-md px-3 py-1.5 text-sm', view === v ? 'bg-white font-semibold shadow dark:bg-slate-900' : 'text-slate-600 dark:text-slate-400')}>
                    {v === 'manage' ? 'Gestione' : 'Vista dipendente'}
                  </button>
                ))}
              </div>
            )}
            {isHr && view === 'employee' && (
              <select aria-label="Lavoratore" data-testid="employee-select" className="max-w-[12rem] rounded-lg border-0 bg-white py-1.5 pl-2 pr-8 text-sm ring-1 ring-inset ring-slate-300 dark:bg-slate-800 dark:ring-slate-700" value={employeeId} onChange={(e) => setViewAs(e.target.value)}>
                {employees.map((e) => <option key={e.id} value={e.id}>{e.name} · {e.code}</option>)}
              </select>
            )}
            <span data-testid="live-status" title={live ? 'Aggiornamenti in tempo reale attivi' : 'Riconnessione in corso'} className={cx('inline-flex items-center gap-1.5 rounded-full px-2 py-1 text-xs font-medium', live ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-900/40 dark:text-emerald-300' : 'bg-amber-50 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300')}>
              <span aria-hidden className={cx('h-2 w-2 rounded-full', live ? 'bg-emerald-500' : 'bg-amber-500')} />
              {live ? 'Live' : 'Offline'}
            </span>
            {user.employeeId && <NotificationBell employeeId={user.employeeId} />}
            <UserMenu
              name={user.displayName}
              role={ROLE_LABEL[user.role]}
              onPassword={() => setPwdOpen(true)}
              onBiometric={() => setBioOpen(true)}
              onLogout={() => void logout()}
              onReset={demo && can(user, 'demo.reset') ? () => window.confirm('Ripristinare i dati demo? Tutte le modifiche salvate andranno perse.') && void resetDemo() : undefined}
            />
          </div>
        </div>
      </header>
      <main className="mx-auto max-w-7xl px-4 pb-28 pt-5">
        <BiometricOffer />
        {showEmployee ? (
          <EmployeeView employeeId={employeeId} canSimulateScans={can(user, 'scans.manage')} page={page} onOpen={go} />
        ) : user.employeeId && isPersonalPage(page) ? (
          // caporeparto e capoturno: anche loro timbrano al tornello e chiedono ferie/permessi
          <EmployeeView employeeId={user.employeeId} page={page} onOpen={go} />
        ) : (
          <div className="space-y-6">
            {!page && user.employeeId && <EmployeeView employeeId={user.employeeId} onOpen={go} title="La mia area" />}
            <ManagerView user={user} page={page} onOpen={go} />
          </div>
        )}
      </main>
      <BottomDock items={dockItems} center={dockCenter} page={page} onOpen={go} />
      <ChangePasswordModal open={pwdOpen} onClose={() => setPwdOpen(false)} />
      <BiometricSettings open={bioOpen} onClose={() => setBioOpen(false)} />
    </div>
  );
}

function UserMenu({ name, role, onPassword, onBiometric, onLogout, onReset }: { name: string; role: string; onPassword: () => void; onBiometric: () => void; onLogout: () => void; onReset?: () => void }) {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!open) return;
    const close = () => setOpen(false);
    window.addEventListener('click', close);
    return () => window.removeEventListener('click', close);
  }, [open]);
  return (
    <div className="relative">
      <button type="button" data-testid="user-menu" aria-haspopup="menu" aria-expanded={open} onClick={(e) => { e.stopPropagation(); setOpen((o) => !o); }} className="flex items-center gap-2 rounded-lg px-2 py-1 text-left hover:bg-slate-100 dark:hover:bg-slate-800">
        <span className="hidden max-w-[10rem] truncate text-sm font-medium sm:inline">{name}</span>
        <Badge tone={role === 'HR' ? 'violet' : role === 'Caporeparto' ? 'blue' : role === 'Capoturno' ? 'amber' : 'slate'}>{role}</Badge>
        <span aria-hidden className="text-xs text-slate-400">▾</span>
      </button>
      {open && (
        <div role="menu" className="absolute right-0 z-40 mt-1 w-52 overflow-hidden rounded-xl border border-slate-200 bg-white py-1 text-sm shadow-lg dark:border-slate-700 dark:bg-slate-900">
          <p className="truncate px-3 py-2 text-xs text-slate-500 sm:hidden">{name}</p>
          <button role="menuitem" type="button" onClick={onPassword} className="block w-full px-3 py-2 text-left hover:bg-slate-50 dark:hover:bg-slate-800">Cambia password</button>
          <button role="menuitem" type="button" data-testid="menu-biometric" onClick={onBiometric} className="block w-full px-3 py-2 text-left hover:bg-slate-50 dark:hover:bg-slate-800">{biometricName()}</button>
          {onReset && <button role="menuitem" type="button" onClick={onReset} className="block w-full px-3 py-2 text-left hover:bg-slate-50 dark:hover:bg-slate-800">Reset dati demo</button>}
          <button role="menuitem" type="button" data-testid="logout" onClick={onLogout} className="block w-full px-3 py-2 text-left text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/40">Esci</button>
        </div>
      )}
    </div>
  );
}
