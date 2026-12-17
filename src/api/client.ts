// Client HTTP tipizzato verso le API del server WorkShift Pro
import type {
  AuthConfig,
  SetupInput,
  DeviceInput,
  DeviceUpdateInput,
  BiometricDevice,
  BiometricLoginInput,
  BiometricRegisterInput,
  BiometricRegisterOptions,
  ChangePasswordInput,
  DeleteUserInput,
  CreateUserInput,
  DecisionInput,
  DepartmentRolesInput,
  JobRoleInput,
  JobRoleManagerInput,
  LoginInput,
  RegisterInput,
  RegisterResponse,
  PendingRegistrationResponse,
  DeleteAccountInput,
  SafetyRoleInput,
  MeResponse,
  UpdateUserInput,
  UserAccount,
  EmployeeInput,
  ErrorResponse,
  JustificationInput,
  LeaveDecisionInput,
  LeaveInput,
  MutationResponse,
  Notice,
  OnboardingInput,
  ScanInput,
  ShiftInput,
  Snapshot,
} from '../domain/api';
import type { Department, DepartmentId } from '../domain/types';

const BASE = '/api';

export class ApiError extends Error {
  constructor(
    public status: number,
    public notice: Notice,
  ) {
    super(notice.message ? `${notice.title}: ${notice.message}` : notice.title);
  }
}

/** Chiamato quando il server risponde 401 (sessione scaduta o revocata) */
let onUnauthorized: (() => void) | undefined;
export const setUnauthorizedHandler = (fn: () => void) => {
  onUnauthorized = fn;
};

async function request<T>(method: string, path: string, body?: unknown, opts: { silent401?: boolean } = {}): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${BASE}${path}`, {
      method,
      credentials: 'same-origin',
      headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new ApiError(0, { kind: 'error', title: 'Server non raggiungibile', message: 'Controlla la connessione e riprova.' });
  }
  const data = (await res.json().catch(() => null)) as T | ErrorResponse | null;
  if (!res.ok) {
    const notice = (data as ErrorResponse | null)?.notice ?? { kind: 'error', title: `Errore ${res.status}` };
    if (res.status === 401 && !opts.silent401) onUnauthorized?.();
    throw new ApiError(res.status, notice);
  }
  return data as T;
}

const enc = encodeURIComponent;
type Mut = Promise<MutationResponse>;

export const api = {
  // autenticazione
  authConfig: () => request<AuthConfig>('GET', '/auth/config'),
  me: () => request<MeResponse>('GET', '/auth/me', undefined, { silent401: true }),
  login: (b: LoginInput) => request<MeResponse>('POST', '/auth/login', b, { silent401: true }),
  register: (b: RegisterInput) => request<RegisterResponse | PendingRegistrationResponse>('POST', '/auth/register', b, { silent401: true }),
  deleteAccount: (b: DeleteAccountInput) => request<{ ok: true; notice: Notice }>('POST', '/auth/delete-account', b),
  // registrazioni da approvare (HR) e codice aziendale (HR e IT)
  approveRegistration: (id: string): Mut => request('POST', `/registrations/${enc(id)}/approve`, {}),
  rejectRegistration: (id: string): Mut => request('DELETE', `/registrations/${enc(id)}`, {}),
  regenerateCompanyCode: (): Mut => request('POST', '/company-code', {}),
  setup: (b: SetupInput) => request<RegisterResponse>('POST', '/auth/setup', b, { silent401: true }),
  logout: () => request<{ ok: true }>('POST', '/auth/logout', {}),
  changePassword: (b: ChangePasswordInput): Mut => request('POST', '/auth/password', b),
  completeOnboarding: (b: OnboardingInput): Mut => request('POST', '/onboarding', b),
  // account (HR)
  users: () => request<UserAccount[]>('GET', '/users'),
  createUser: (b: CreateUserInput): Mut => request('POST', '/users', b),
  updateUser: (id: string, b: UpdateUserInput): Mut => request('PATCH', `/users/${enc(id)}`, b),
  deleteUser: (id: string, b: DeleteUserInput): Mut => request('DELETE', `/users/${enc(id)}`, b),
  // mansioni e ruoli di sicurezza (HR)
  addSafetyRole: (b: SafetyRoleInput): Mut => request('POST', '/safety-roles', b),
  removeSafetyRole: (name: string): Mut => request('DELETE', `/safety-roles/${enc(name)}`, {}),
  addJobRole: (b: JobRoleInput): Mut => request('POST', '/job-roles', b),
  // dispositivi delle timbrature (IT)
  addDevice: (b: DeviceInput): Mut => request('POST', '/devices', b),
  updateDevice: (id: string, b: DeviceUpdateInput): Mut => request('PATCH', `/devices/${enc(id)}`, b),
  removeDevice: (id: string): Mut => request('DELETE', `/devices/${enc(id)}`, {}),
  setJobRoleManager: (name: string, b: JobRoleManagerInput): Mut => request('PATCH', `/job-roles/${enc(name)}`, b),
  removeJobRole: (name: string): Mut => request('DELETE', `/job-roles/${enc(name)}`, {}),
  setDepartmentRoles: (id: DepartmentId, b: DepartmentRolesInput): Mut => request('PUT', `/departments/${enc(id)}/roles`, b),
  // Face ID / impronta digitale
  biometricDevices: () => request<BiometricDevice[]>('GET', '/auth/biometric'),
  biometricRegisterOptions: () => request<BiometricRegisterOptions>('POST', '/auth/biometric/register-options', {}),
  biometricRegister: (b: BiometricRegisterInput): Mut => request('POST', '/auth/biometric/register', b),
  biometricRemove: (): Mut => request('DELETE', '/auth/biometric', {}),
  biometricLoginOptions: () => request<{ challenge: string }>('POST', '/auth/biometric/login-options', {}),
  biometricLogin: (b: BiometricLoginInput) => request<MeResponse>('POST', '/auth/biometric/login', b, { silent401: true }),

  state: () => request<Snapshot>('GET', '/state'),
  departments: () => request<Department[]>('GET', '/departments'),
  submitLeave: (b: LeaveInput): Mut => request('POST', '/leave-requests', b),
  decideLeave: (id: string, b: LeaveDecisionInput): Mut => request('POST', `/leave-requests/${enc(id)}/decision`, b),
  submitJustification: (b: JustificationInput): Mut => request('POST', '/justifications', b),
  decideJustification: (id: string, b: DecisionInput): Mut => request('POST', `/justifications/${enc(id)}/decision`, b),
  registerScan: (b: ScanInput): Mut => request('POST', '/scans', b),
  createEmployee: (b: EmployeeInput): Mut => request('POST', '/employees', b),
  updateEmployee: (id: string, b: EmployeeInput): Mut => request('PUT', `/employees/${enc(id)}`, b),
  setShift: (b: ShiftInput): Mut => request('PUT', '/shifts', b),
  decideOvertime: (key: string, b: DecisionInput): Mut => request('POST', `/overtime/${enc(key)}/decision`, b),
  resetDemo: (): Mut => request('POST', '/admin/reset', {}),
  // notifiche del lavoratore
  markNotificationsRead: (): Mut => request('POST', '/notifications/read', {}),
  testReminder: (): Mut => request('POST', '/notifications/test-reminder', {}),

  /** Scarica l'export paghe generato dal server */
  async exportPayroll(format: 'csv' | 'json', department: DepartmentId | 'ALL'): Promise<Blob> {
    let res: Response;
    try {
      res = await fetch(`${BASE}/hr/export.${format}?department=${enc(department)}`, { credentials: 'same-origin' });
    } catch {
      throw new ApiError(0, { kind: 'error', title: 'Server non raggiungibile' });
    }
    if (!res.ok) {
      if (res.status === 401) onUnauthorized?.();
      const data = (await res.json().catch(() => null)) as ErrorResponse | null;
      throw new ApiError(res.status, data?.notice ?? { kind: 'error', title: `Export non riuscito (${res.status})` });
    }
    return res.blob();
  },

  /** Stream SSE: chiama onChange con la versione dello stato a ogni modifica */
  subscribe(onChange: (version: number) => void, onStatus: (live: boolean) => void): () => void {
    if (typeof EventSource === 'undefined') return () => {};
    const es = new EventSource(`${BASE}/events`);
    es.addEventListener('open', () => onStatus(true));
    es.addEventListener('error', () => onStatus(false));
    es.addEventListener('change', (e) => {
      onStatus(true);
      try {
        const { version } = JSON.parse((e as MessageEvent<string>).data) as { version: number };
        onChange(version);
      } catch {
        /* evento malformato: ignorato */
      }
    });
    return () => es.close();
  },
};
