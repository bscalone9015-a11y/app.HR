// Client HTTP tipizzato verso le API del server WorkShift Pro
import type {
  DecisionInput,
  EmployeeInput,
  ErrorResponse,
  JustificationInput,
  LeaveDecisionInput,
  LeaveInput,
  MutationResponse,
  Notice,
  ScanInput,
  ShiftInput,
  Snapshot,
} from '../domain/api';
import type { DepartmentId } from '../domain/types';

const BASE = '/api';

export class ApiError extends Error {
  constructor(
    public status: number,
    public notice: Notice,
  ) {
    super(notice.message ? `${notice.title}: ${notice.message}` : notice.title);
  }
}

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`${BASE}${path}`, {
      method,
      headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new ApiError(0, { kind: 'error', title: 'Server non raggiungibile', message: 'Controlla la connessione e riprova.' });
  }
  const data = (await res.json().catch(() => null)) as T | ErrorResponse | null;
  if (!res.ok) {
    const notice = (data as ErrorResponse | null)?.notice ?? { kind: 'error', title: `Errore ${res.status}` };
    throw new ApiError(res.status, notice);
  }
  return data as T;
}

const enc = encodeURIComponent;
type Mut = Promise<MutationResponse>;

export const api = {
  state: () => request<Snapshot>('GET', '/state'),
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

  /** Scarica l'export paghe generato dal server */
  async exportPayroll(format: 'csv' | 'json', department: DepartmentId | 'ALL'): Promise<Blob> {
    let res: Response;
    try {
      res = await fetch(`${BASE}/hr/export.${format}?department=${enc(department)}`);
    } catch {
      throw new ApiError(0, { kind: 'error', title: 'Server non raggiungibile' });
    }
    if (!res.ok) {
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
