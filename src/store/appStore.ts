// ---------------------------------------------------------------------------
// Store applicativo (Zustand + persistenza localStorage).
// Unico punto in cui lo stato viene mutato: la UI chiama solo queste azioni.
// ---------------------------------------------------------------------------
import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';
import { BALANCE_FOR_LEAVE, SHIFTS } from '../domain/constants';
import { checkAbsenceThreshold, detectOvertime, leaveHours } from '../domain/rules';
import { buildSeed, type SeedData } from '../domain/seed';
import type {
  AnomalyKind,
  AttendanceRecord,
  DepartmentId,
  Employee,
  JustificationReason,
  LeaveRequest,
  LeaveType,
  OvertimeDecision,
  ScanEvent,
  ScanTarget,
  ShiftCode,
  WeekDay,
} from '../domain/types';
import { nowHHMM, rangesOverlap, todayISO, uid } from '../lib/dates';
import { toast } from './toastStore';

export interface AppData extends SeedData {
  overtimeDecisions: Record<string, OvertimeDecision>;
  scans: ScanEvent[];
}

export interface LeaveInput {
  employeeId: string;
  type: LeaveType;
  startDate: string;
  endDate: string;
  notes: string;
}

export interface JustificationInput {
  employeeId: string;
  date: string;
  anomaly: AnomalyKind;
  reason: JustificationReason;
  actualTime: string;
  notes: string;
}

export type EmployeeInput = Omit<Employee, 'id'> & { id?: string };

interface AppActions {
  submitLeave: (input: LeaveInput) => LeaveRequest | null;
  decideLeave: (requestId: string, decision: 'Approvato' | 'Rifiutato', reason?: string) => void;
  submitJustification: (input: JustificationInput) => boolean;
  decideJustification: (id: string, decision: 'Approvato' | 'Rifiutato') => void;
  registerScan: (employeeId: string, target: ScanTarget, token: string, station?: string) => void;
  upsertEmployee: (input: EmployeeInput) => boolean;
  setShift: (employeeId: string, day: WeekDay, code: ShiftCode) => void;
  decideOvertime: (key: string, decision: 'Approvato' | 'Rifiutato') => void;
  resetDemo: () => void;
}

export type AppState = AppData & AppActions;

const freshData = (): AppData => ({ ...buildSeed(todayISO()), overtimeDecisions: {}, scans: [] });

const mapEmployee = (list: Employee[], id: string, fn: (e: Employee) => Employee) =>
  list.map((e) => (e.id === id ? fn(e) : e));

export const useApp = create<AppState>()(
  persist(
    (set, get) => ({
      ...freshData(),

      submitLeave: (input) => {
        const s = get();
        const employee = s.employees.find((e) => e.id === input.employeeId);
        const dept = employee && s.departments.find((d) => d.id === employee.department);
        if (!employee || !dept) {
          toast.error('Lavoratore non trovato');
          return null;
        }
        if (!input.startDate || !input.endDate || input.endDate < input.startDate) {
          toast.error('Date non valide', 'La data di fine deve essere uguale o successiva alla data di inizio.');
          return null;
        }
        const hours = leaveHours(input.startDate, input.endDate);
        const balanceKey = BALANCE_FOR_LEAVE[input.type];
        if (balanceKey && employee.balances[balanceKey] < hours) {
          toast.error('Saldo insufficiente', `Richieste ${hours}h di ${input.type}, disponibili ${employee.balances[balanceKey]}h.`);
          return null;
        }
        const today = todayISO();
        const check = checkAbsenceThreshold(employee, dept, s.employees, s.requests, today);
        const now = new Date().toISOString();
        const request: LeaveRequest = {
          id: uid('req'),
          employeeId: employee.id,
          department: employee.department,
          type: input.type,
          startDate: input.startDate,
          endDate: input.endDate,
          notes: input.notes.trim(),
          status: check.allowed ? 'In attesa' : 'Rifiutato (Auto 10%)',
          createdAt: now,
          decidedAt: check.allowed ? undefined : now,
          reason: check.reason,
          hours: 0, // nessuna ora in busta paga finché non approvata
        };
        set({ requests: [request, ...s.requests] });
        if (check.allowed) toast.success('Richiesta inviata', `${input.type}: in attesa di approvazione del caporeparto.`);
        else toast.warning('Rifiutato (Auto 10%)', check.reason);
        return request;
      },

      decideLeave: (requestId, decision, reason) => {
        const s = get();
        const req = s.requests.find((r) => r.id === requestId);
        if (!req || req.status !== 'In attesa') return;
        const now = new Date().toISOString();
        if (decision === 'Rifiutato') {
          set({
            requests: s.requests.map((r) =>
              r.id === requestId ? { ...r, status: 'Rifiutato', decidedAt: now, reason: reason || 'Rifiutata dal Manager' } : r,
            ),
          });
          toast.info('Richiesta rifiutata');
          return;
        }
        const hours = leaveHours(req.startDate, req.endDate);
        const balanceKey = BALANCE_FOR_LEAVE[req.type];
        const today = todayISO();
        const coversToday = rangesOverlap(req.startDate, req.endDate, today, today);
        set({
          requests: s.requests.map((r) => (r.id === requestId ? { ...r, status: 'Approvato', decidedAt: now, hours } : r)),
          employees: mapEmployee(s.employees, req.employeeId, (e) => ({
            ...e,
            sicknessHours: req.type === 'Malattia' ? e.sicknessHours + hours : e.sicknessHours,
            otherAbsenceHours: req.type !== 'Malattia' ? e.otherAbsenceHours + hours : e.otherAbsenceHours,
            balances: balanceKey ? { ...e.balances, [balanceKey]: Math.max(0, e.balances[balanceKey] - hours) } : e.balances,
            status: coversToday ? (req.type === 'Malattia' ? 'Malattia' : 'Assente / Permesso') : e.status,
          })),
        });
        toast.success('Richiesta approvata', `${hours}h di ${req.type} registrate in busta paga.`);
      },

      submitJustification: (input) => {
        const s = get();
        const employee = s.employees.find((e) => e.id === input.employeeId);
        if (!employee) return false;
        if (!/^\d{2}:\d{2}$/.test(input.actualTime)) {
          toast.error('Orario effettivo mancante', 'Indica l’orario reale di ingresso/uscita.');
          return false;
        }
        set({
          justifications: [
            {
              id: uid('just'),
              employeeId: employee.id,
              department: employee.department,
              date: input.date,
              anomaly: input.anomaly,
              reason: input.reason,
              actualTime: input.actualTime,
              notes: input.notes.trim(),
              status: 'In attesa',
              createdAt: new Date().toISOString(),
            },
            ...s.justifications,
          ],
        });
        toast.success('Giustificativa inviata', 'Il caporeparto riceverà la richiesta di sanatoria.');
        return true;
      },

      decideJustification: (id, decision) => {
        const s = get();
        const j = s.justifications.find((x) => x.id === id);
        if (!j || j.status !== 'In attesa') return;
        const key = `${j.employeeId}|${j.date}`;
        const attendance = { ...s.attendance };
        if (decision === 'Approvato') {
          const rec: AttendanceRecord = attendance[key] ?? { employeeId: j.employeeId, date: j.date };
          attendance[key] = {
            ...rec,
            ...(j.anomaly === 'Mancata Uscita' ? { turnstileOut: j.actualTime } : { turnstileIn: j.actualTime }),
            justified: true,
          };
        }
        set({
          attendance,
          justifications: s.justifications.map((x) =>
            x.id === id ? { ...x, status: decision, decidedAt: new Date().toISOString() } : x,
          ),
        });
        if (decision === 'Approvato') toast.success('Giustificativa approvata', 'Timbratura sanata nel log presenze.');
        else toast.info('Giustificativa rifiutata');
      },

      registerScan: (employeeId, target, token, station) => {
        const s = get();
        const employee = s.employees.find((e) => e.id === employeeId);
        if (!employee) return;
        const today = todayISO();
        const key = `${employeeId}|${today}`;
        const time = nowHHMM();
        const rec: AttendanceRecord = s.attendance[key] ?? { employeeId, date: today };
        let next: AttendanceRecord;
        let label: string;
        if (target === 'TORNELLO') {
          if (!rec.turnstileIn) {
            next = { ...rec, turnstileIn: time };
            label = `1° Check — Ingresso tornello alle ${time}`;
          } else {
            next = { ...rec, turnstileOut: time };
            label = `Uscita tornello registrata alle ${time}`;
          }
        } else {
          next = { ...rec, totemIn: time, totemStation: station || employee.station };
          label = `2° Check — Totem ${station || employee.station} alle ${time}`;
          if (!rec.turnstileIn) toast.warning('Doppio check incompleto', 'Check totem senza ingresso al tornello: verrà segnalata un’anomalia.');
        }
        set({
          attendance: { ...s.attendance, [key]: next },
          scans: [
            { id: uid('scan'), employeeId, target, station: next.totemStation ?? 'TORNELLO-INGRESSO', at: new Date().toISOString(), token },
            ...s.scans,
          ].slice(0, 50),
          employees: mapEmployee(s.employees, employeeId, (e) =>
            e.status === 'In Servizio' && target === 'TOTEM' ? { ...e, status: 'In Turno' } : e,
          ),
        });
        toast.success('Timbratura acquisita', label);
      },

      upsertEmployee: (input) => {
        const s = get();
        const code = input.code.trim().toUpperCase();
        const name = input.name.trim();
        if (!name || !/^EMP-\d{3,}$/.test(code)) {
          toast.error('Dati non validi', 'Nome obbligatorio e matricola nel formato EMP-12345.');
          return false;
        }
        if (s.employees.some((e) => e.code === code && e.id !== input.id)) {
          toast.error('Matricola duplicata', `${code} è già assegnata a un altro lavoratore.`);
          return false;
        }
        const isNew = !input.id || !s.employees.some((e) => e.id === input.id);
        const employee: Employee = { ...input, code, name, id: isNew ? code.toLowerCase() : (input.id as string) };
        const employees = isNew ? [...s.employees, employee] : mapEmployee(s.employees, employee.id, () => employee);
        // la forza lavoro dichiarata non può essere inferiore al personale censito
        const departments = s.departments.map((d) => {
          const count = employees.filter((e) => e.department === d.id).length;
          return count > d.totalEmployees ? { ...d, totalEmployees: count } : d;
        });
        const shifts = isNew
          ? {
              ...s.shifts,
              [employee.id]: { Lun: 'G', Mar: 'G', Mer: 'G', Gio: 'G', Ven: 'G', Sab: 'R', Dom: 'R' } as const,
            }
          : s.shifts;
        // se il lavoratore cambia reparto, le richieste attive seguono il nuovo reparto
        const requests = s.requests.map((r) => (r.employeeId === employee.id ? { ...r, department: employee.department } : r));
        set({ employees, departments, shifts, requests });
        toast.success(isNew ? 'Lavoratore aggiunto' : 'Lavoratore aggiornato', `${name} (${code}) — ${employee.department}`);
        return true;
      },

      setShift: (employeeId, day, code) => {
        const s = get();
        set({ shifts: { ...s.shifts, [employeeId]: { ...s.shifts[employeeId], [day]: code } } });
        toast.success('Turno aggiornato', `${day}: ${SHIFTS[code].label}`);
      },

      decideOvertime: (key, decision) => {
        const s = get();
        const prev = s.overtimeDecisions[key] ?? 'In attesa';
        if (prev === decision) return;
        // stessa regola usata dalla UI per il rilevamento
        const entry = detectOvertime(s.employees, s.attendance, s.shifts, s.overtimeDecisions).find((o) => o.key === key);
        if (!entry) return;
        // le ore entrano in busta paga solo con l'approvazione (e si stornano se la decisione viene ribaltata)
        const delta =
          decision === 'Approvato' ? entry.extraHours : prev === 'Approvato' ? -entry.extraHours : 0;
        set({
          overtimeDecisions: { ...s.overtimeDecisions, [key]: decision },
          employees: mapEmployee(s.employees, entry.employeeId, (e) => ({
            ...e,
            overtimeHours: Math.max(0, e.overtimeHours + delta),
          })),
        });
        if (decision === 'Approvato') toast.success('Straordinario approvato', `+${entry.extraHours}h pagabili in busta paga.`);
        else toast.info('Straordinario rifiutato', prev === 'Approvato' ? `Stornate ${entry.extraHours}h.` : undefined);
      },

      resetDemo: () => {
        set(freshData());
        toast.info('Dati demo ripristinati');
      },
    }),
    {
      name: 'workshift-pro-v1',
      version: 1,
      storage: createJSONStorage(() => localStorage),
      partialize: ({ departments, employees, requests, justifications, attendance, shifts, overtimeDecisions, scans }) => ({
        departments,
        employees,
        requests,
        justifications,
        attendance,
        shifts,
        overtimeDecisions,
        scans,
      }),
    },
  ),
);

export const selectDepartment = (id: DepartmentId) => (s: AppState) => s.departments.find((d) => d.id === id);
