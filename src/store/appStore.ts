// ---------------------------------------------------------------------------
// Store client: sessione utente + copia locale dello stato visibile all'utente.
// Le azioni chiamano le API; lo stato si aggiorna dalla risposta e, per le
// modifiche fatte da altri dispositivi, dagli eventi SSE del server.
// ---------------------------------------------------------------------------
import { create } from 'zustand';
import { biometricErrorMessage, rememberBiometricUser, signInWithBiometric } from '../lib/biometric';
import { isNativeApp, native, rememberCredentials } from '../lib/native';
import { api, ApiError, setUnauthorizedHandler } from '../api/client';
import type { AuthConfig, EmployeeInput, MutationResponse, Notice, OnboardingInput, RegisterInput, SetupInput, Snapshot } from '../domain/api';
import type { SessionUser } from '../domain/permissions';
import type { AnomalyKind, DepartmentId, JustificationReason, LeaveType, PartialMode, ScanTarget, ShiftCode, WeekDay } from '../domain/types';
import { showSystemNotification } from '../lib/systemNotify';
import { useToasts } from './toastStore';

export type { EmployeeInput } from '../domain/api';

export interface LeaveFormInput {
  employeeId: string;
  type: LeaveType;
  startDate: string;
  endDate: string;
  notes: string;
  /** Permesso a ore (un solo giorno) */
  partial?: { mode: PartialMode; hours: number };
}

export interface JustificationFormInput {
  employeeId: string;
  date: string;
  anomaly: AnomalyKind;
  reason: JustificationReason;
  actualTime: string;
  notes: string;
}

interface AppActions {
  /** Verifica la sessione esistente (cookie) e carica la configurazione del login */
  bootstrap: () => Promise<void>;
  login: (username: string, password: string) => Promise<boolean>;
  /** Registrazione di un nuovo lavoratore: entra subito con la nuova matricola */
  /** true: dentro subito (demo) · 'pending': in attesa dell'approvazione HR · false: errore */
  register: (input: RegisterInput) => Promise<boolean | 'pending'>;
  /** Elimina il proprio account (conferma con la password) ed esce */
  deleteAccount: (password: string) => Promise<boolean>;
  /** Primo avvio della versione ufficiale: crea l'account IT ed entra */
  setup: (input: SetupInput) => Promise<boolean>;
  /** Accesso con Face ID / impronta (passkey del dispositivo) */
  loginBiometric: () => Promise<boolean>;
  logout: () => Promise<void>;
  changePassword: (currentPassword: string, newPassword: string) => Promise<boolean>;
  /** Carica lo stato e si iscrive agli aggiornamenti live; restituisce la funzione di cleanup */
  connect: () => () => void;
  refresh: () => Promise<void>;
  /** Esegue una mutazione generica (es. gestione account) applicando stato e notifica */
  run: (call: () => Promise<MutationResponse>) => Promise<boolean>;
  submitLeave: (input: LeaveFormInput) => Promise<boolean>;
  decideLeave: (requestId: string, decision: 'Approvato' | 'Rifiutato', reason?: string) => Promise<boolean>;
  submitJustification: (input: JustificationFormInput) => Promise<boolean>;
  decideJustification: (id: string, decision: 'Approvato' | 'Rifiutato') => Promise<boolean>;
  registerScan: (employeeId: string, target: ScanTarget, token: string, station?: string) => Promise<boolean>;
  upsertEmployee: (input: EmployeeInput) => Promise<boolean>;
  setShift: (employeeId: string, day: WeekDay, code: ShiftCode) => Promise<boolean>;
  decideOvertime: (key: string, decision: 'Approvato' | 'Rifiutato') => Promise<boolean>;
  resetDemo: () => Promise<boolean>;
  markNotificationsRead: () => Promise<boolean>;
  testReminder: () => Promise<boolean>;
  /** Questionario del primo accesso: aggiorna contatti, listone e utente corrente */
  completeOnboarding: (input: OnboardingInput) => Promise<boolean>;
}

export interface AppState extends Snapshot, AppActions {
  /** checking: verifica sessione · anonymous: login richiesto · authenticated: dentro */
  auth: 'checking' | 'anonymous' | 'authenticated';
  user: SessionUser | null;
  authConfig: AuthConfig | null;
  /** Stato del caricamento dati dopo il login */
  status: 'loading' | 'ready' | 'error';
  error?: string;
  /** Connessione SSE attiva */
  live: boolean;
}

const EMPTY: Snapshot = {
  version: 0,
  stats: { absenteeism: {}, calendar: {} },
  departments: [],
  employees: [],
  requests: [],
  justifications: [],
  attendance: {},
  shifts: {},
  overtimeDecisions: {},
  scans: [],
  safetyRoles: [],
  jobRoles: [],
  devices: [],
  notifications: [],
};

const notify = (n?: Notice) => n && useToasts.getState().push(n.kind, n.title, n.message);

export const useApp = create<AppState>()((set, get) => {
  /** Applica uno snapshot solo se più recente di quello attuale (risposte fuori ordine) */
  const apply = (s: Snapshot, opts: { announce?: boolean } = { announce: true }) => {
    if (s.version < get().version) return;
    // notifiche nuove arrivate da aggiornamenti live (non al primo caricamento)
    if (opts.announce && get().status === 'ready') {
      const known = new Set(get().notifications.map((n) => n.id));
      for (const n of s.notifications)
        if (!known.has(n.id) && !n.readAt) {
          useToasts.getState().push(n.kind === 'rifiuto' ? 'warning' : 'info', n.title, n.message);
          showSystemNotification(n.title, n.message, n.id);
        }
    }
    set({ ...s, status: 'ready', error: undefined });
  };

  const signedOut = (notice?: Notice) => {
    if (get().auth === 'anonymous') return;
    set({ ...EMPTY, auth: 'anonymous', user: null, status: 'loading', live: false });
    notify(notice);
    void api.authConfig().then((authConfig) => set({ authConfig }), () => undefined);
  };
  setUnauthorizedHandler(() => signedOut({ kind: 'warning', title: 'Sessione scaduta', message: 'Accedi di nuovo per continuare.' }));

  const mutate = async (call: () => Promise<MutationResponse>): Promise<boolean> => {
    try {
      const res = await call();
      // l'esito dell'azione appena fatta è già nel messaggio: non si ripete come notifica
      apply(res.state, { announce: false });
      notify(res.notice);
      return true;
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) return false; // gestito da signedOut
      notify(err instanceof ApiError ? err.notice : { kind: 'error', title: 'Operazione non riuscita' });
      // lo stato locale potrebbe essere superato: riallineamento
      if (err instanceof ApiError && err.status === 409) void get().refresh();
      return false;
    }
  };

  return {
    ...EMPTY,
    auth: 'checking',
    user: null,
    authConfig: null,
    status: 'loading',
    live: false,

    bootstrap: async () => {
      const [me, cfg] = await Promise.allSettled([api.me(), api.authConfig()]);
      const authConfig = cfg.status === 'fulfilled' ? cfg.value : null;
      if (me.status === 'fulfilled') set({ auth: 'authenticated', user: me.value.user, authConfig });
      else set({ auth: 'anonymous', user: null, authConfig, error: me.reason instanceof ApiError && me.reason.status === 0 ? me.reason.message : undefined });
    },

    login: async (username, password) => {
      try {
        const { user } = await api.login({ username, password });
        rememberCredentials(username, password);
        set({ ...EMPTY, auth: 'authenticated', user, status: 'loading' });
        notify({ kind: 'success', title: `Benvenuto, ${user.displayName}` });
        return true;
      } catch (err) {
        notify(err instanceof ApiError ? err.notice : { kind: 'error', title: 'Accesso non riuscito' });
        return false;
      }
    },

    register: async (input) => {
      try {
        const res = await api.register(input);
        // in attesa dell'HR: lo dice già la schermata di conferma
        if ('pending' in res) return 'pending';
        notify(res.notice);
        // nell'app: le credenziali restano sul telefono per Face ID / impronta
        rememberCredentials(res.user.username, input.password);
        set({ ...EMPTY, auth: 'authenticated', user: res.user, status: 'loading' });
        return true;
      } catch (err) {
        notify(err instanceof ApiError ? err.notice : { kind: 'error', title: 'Registrazione non riuscita' });
        return false;
      }
    },

    setup: async (input) => {
      try {
        const { user, notice } = await api.setup(input);
        rememberCredentials(user.username, input.password);
        set({ ...EMPTY, auth: 'authenticated', user, status: 'loading', authConfig: { ...get().authConfig!, setup: false } });
        notify(notice);
        return true;
      } catch (err) {
        notify(err instanceof ApiError ? err.notice : { kind: 'error', title: 'Configurazione non riuscita' });
        return false;
      }
    },

    loginBiometric: async () => {
      // app Android / iOS: Face ID / impronta sblocca le credenziali dal portachiavi del telefono
      if (isNativeApp()) {
        let creds: { username: string; password: string };
        try {
          creds = await native.bioUnlock();
        } catch (err) {
          notify({ kind: 'error', title: 'Accesso biometrico non riuscito', message: err instanceof Error ? err.message : undefined });
          return false;
        }
        return get().login(creds.username, creds.password);
      }
      try {
        const { challenge } = await api.biometricLoginOptions();
        const signed = await signInWithBiometric(challenge);
        const { user } = await api.biometricLogin(signed);
        rememberBiometricUser(user.displayName);
        set({ ...EMPTY, auth: 'authenticated', user, status: 'loading' });
        notify({ kind: 'success', title: `Benvenuto, ${user.displayName}` });
        return true;
      } catch (err) {
        notify(err instanceof ApiError ? err.notice : { kind: 'error', title: 'Accesso biometrico non riuscito', message: biometricErrorMessage(err) });
        return false;
      }
    },

    logout: async () => {
      try {
        await api.logout();
      } catch {
        /* la sessione locale viene comunque chiusa */
      }
      signedOut({ kind: 'info', title: 'Disconnesso' });
    },

    deleteAccount: async (password) => {
      try {
        const { notice } = await api.deleteAccount({ password });
        // nell'app: via anche la password salvata per Face ID / impronta
        if (isNativeApp()) await native.bioDisable().catch(() => null);
        signedOut(notice);
        return true;
      } catch (err) {
        notify(err instanceof ApiError ? err.notice : { kind: 'error', title: 'Eliminazione non riuscita' });
        return false;
      }
    },

    changePassword: async (currentPassword, newPassword) => {
      const ok = await mutate(() => api.changePassword({ currentPassword, newPassword }));
      // nell'app: la password salvata per Face ID non vale più, si riattiva con quella nuova
      if (ok && isNativeApp()) {
        const status = await native.bioStatus().catch(() => null);
        if (status?.enrolled) {
          await native.bioDisable().catch(() => null);
          rememberBiometricUser(null);
          notify({ kind: 'info', title: `${status.label} disattivato`, message: 'Riattivalo dal menu utente: userà la nuova password.' });
        }
      }
      return ok;
    },

    connect: () => {
      void get().refresh();
      return api.subscribe(
        (version) => {
          if (version > get().version) void get().refresh();
        },
        (live) => set({ live }),
      );
    },

    refresh: async () => {
      try {
        apply(await api.state());
      } catch (err) {
        if (err instanceof ApiError && err.status === 401) return;
        if (get().status !== 'ready')
          set({ status: 'error', error: err instanceof ApiError ? err.message : 'Impossibile caricare i dati' });
      }
    },

    run: (call) => mutate(call),
    submitLeave: (input) => mutate(() => api.submitLeave(input)),
    decideLeave: (id, decision, reason) => mutate(() => api.decideLeave(id, { decision, reason })),
    submitJustification: (input) => mutate(() => api.submitJustification(input)),
    decideJustification: (id, decision) => mutate(() => api.decideJustification(id, { decision })),
    registerScan: (employeeId, target, token, station) => mutate(() => api.registerScan({ employeeId, target, token, station })),
    upsertEmployee: (input) =>
      mutate(() => {
        const { id, ...body } = input;
        return id ? api.updateEmployee(id, { ...body, id }) : api.createEmployee(body);
      }),
    setShift: (employeeId, day, code) => mutate(() => api.setShift({ employeeId, day, code })),
    decideOvertime: (key, decision) => mutate(() => api.decideOvertime(key, { decision })),
    resetDemo: () => mutate(() => api.resetDemo()),
    // segna come lette senza mostrare messaggi
    markNotificationsRead: async () => {
      try {
        apply((await api.markNotificationsRead()).state, { announce: false });
        return true;
      } catch {
        return false;
      }
    },
    testReminder: () => mutate(() => api.testReminder()),
    completeOnboarding: async (input) => {
      let user: SessionUser | undefined;
      const ok = await mutate(async () => {
        const res = await api.completeOnboarding(input);
        user = res.result as SessionUser;
        return res;
      });
      if (ok && user) set({ user });
      return ok;
    },
  };
});

export const selectDepartment = (id: DepartmentId) => (s: AppState) => s.departments.find((d) => d.id === id);

