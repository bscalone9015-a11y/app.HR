// ---------------------------------------------------------------------------
// Store client: copia locale dello stato del server.
// Le azioni chiamano le API; lo stato si aggiorna dalla risposta e, per le
// modifiche fatte da altri dispositivi, dagli eventi SSE del server.
// ---------------------------------------------------------------------------
import { create } from 'zustand';
import { api, ApiError } from '../api/client';
import type { EmployeeInput, MutationResponse, Notice, Snapshot } from '../domain/api';
import type { DepartmentId, LeaveType, ScanTarget, ShiftCode, WeekDay, AnomalyKind, JustificationReason } from '../domain/types';
import { useToasts } from './toastStore';

export type { EmployeeInput } from '../domain/api';

export interface LeaveFormInput {
  employeeId: string;
  type: LeaveType;
  startDate: string;
  endDate: string;
  notes: string;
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
  /** Carica lo stato e si iscrive agli aggiornamenti live; restituisce la funzione di cleanup */
  init: () => () => void;
  refresh: () => Promise<void>;
  submitLeave: (input: LeaveFormInput) => Promise<boolean>;
  decideLeave: (requestId: string, decision: 'Approvato' | 'Rifiutato', reason?: string) => Promise<boolean>;
  submitJustification: (input: JustificationFormInput) => Promise<boolean>;
  decideJustification: (id: string, decision: 'Approvato' | 'Rifiutato') => Promise<boolean>;
  registerScan: (employeeId: string, target: ScanTarget, token: string, station?: string) => Promise<boolean>;
  upsertEmployee: (input: EmployeeInput) => Promise<boolean>;
  setShift: (employeeId: string, day: WeekDay, code: ShiftCode) => Promise<boolean>;
  decideOvertime: (key: string, decision: 'Approvato' | 'Rifiutato') => Promise<boolean>;
  resetDemo: () => Promise<boolean>;
}

export interface AppState extends Snapshot, AppActions {
  status: 'loading' | 'ready' | 'error';
  error?: string;
  /** Connessione SSE attiva */
  live: boolean;
}

const EMPTY: Snapshot = {
  version: 0,
  departments: [],
  employees: [],
  requests: [],
  justifications: [],
  attendance: {},
  shifts: {},
  overtimeDecisions: {},
  scans: [],
};

const notify = (n?: Notice) => n && useToasts.getState().push(n.kind, n.title, n.message);

export const useApp = create<AppState>()((set, get) => {
  /** Applica uno snapshot solo se più recente di quello attuale (risposte fuori ordine) */
  const apply = (s: Snapshot) => {
    if (s.version >= get().version) set({ ...s, status: 'ready', error: undefined });
  };

  const mutate = async (call: () => Promise<MutationResponse>): Promise<boolean> => {
    try {
      const res = await call();
      apply(res.state);
      notify(res.notice);
      return true;
    } catch (err) {
      notify(err instanceof ApiError ? err.notice : { kind: 'error', title: 'Operazione non riuscita' });
      // lo stato locale potrebbe essere superato: riallineamento
      if (err instanceof ApiError && err.status === 409) void get().refresh();
      return false;
    }
  };

  return {
    ...EMPTY,
    status: 'loading',
    live: false,

    init: () => {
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
        if (get().status !== 'ready')
          set({ status: 'error', error: err instanceof ApiError ? err.message : 'Impossibile caricare i dati' });
      }
    },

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
  };
});

export const selectDepartment = (id: DepartmentId) => (s: AppState) => s.departments.find((d) => d.id === id);
