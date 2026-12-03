// ---------------------------------------------------------------------------
// Servizi applicativi: unico punto in cui lo stato viene modificato.
// Ogni operazione gira in una transazione SQLite e riusa le regole pure di src/domain.
// ---------------------------------------------------------------------------
import { BALANCE_FOR_LEAVE, SHIFTS } from '../src/domain/constants';
import { checkAbsenceThreshold, detectOvertime, leaveHours } from '../src/domain/rules';
import type {
  EmployeeInput,
  JustificationInput,
  LeaveDecisionInput,
  LeaveInput,
  Notice,
  ScanInput,
  ShiftInput,
} from '../src/domain/api';
import type { AttendanceRecord, Employee, Justification, LeaveRequest, OvertimeDecision, ScanEvent, WeekPlan } from '../src/domain/types';
import { nowHHMM, rangesOverlap, toISODate, uid } from '../src/lib/dates';
import { repo, transaction, type Db } from './db';

export type Clock = () => Date;

/** Errore applicativo con stato HTTP e messaggio per l'utente */
export class AppError extends Error {
  constructor(
    public status: number,
    public title: string,
    public detail?: string,
  ) {
    super(detail ? `${title}: ${detail}` : title);
  }
}

export interface ServiceResult<T = unknown> {
  notice: Notice;
  result?: T;
}

const notFound = (what: string) => new AppError(404, `${what} non trovato`);

export function createServices(db: Db, clock: Clock) {
  const today = () => toISODate(clock());
  const nowIso = () => clock().toISOString();

  const getEmployee = (id: string): Employee => {
    const e = repo.employee(db, id);
    if (!e) throw notFound('Lavoratore');
    return e;
  };

  return {
    submitLeave(input: LeaveInput): ServiceResult<LeaveRequest> {
      return transaction(db, () => {
        const employee = getEmployee(input.employeeId);
        const dept = repo.department(db, employee.department);
        if (!dept) throw notFound('Reparto');
        if (input.endDate < input.startDate)
          throw new AppError(400, 'Date non valide', 'La data di fine deve essere uguale o successiva alla data di inizio.');
        const hours = leaveHours(input.startDate, input.endDate);
        const balanceKey = BALANCE_FOR_LEAVE[input.type];
        if (balanceKey && employee.balances[balanceKey] < hours)
          throw new AppError(422, 'Saldo insufficiente', `Richieste ${hours}h di ${input.type}, disponibili ${employee.balances[balanceKey]}h.`);

        // Regola critica del 10%: calcolata sui dati committati, dentro la stessa transazione
        const check = checkAbsenceThreshold(employee, dept, repo.employees(db), repo.requests(db), today());
        const now = nowIso();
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
        repo.insertRequest(db, request);
        repo.audit(db, check.allowed ? 'leave.submitted' : 'leave.auto_rejected', { id: request.id, employeeId: employee.id, projectedPercent: check.projectedPercent }, now);
        return {
          result: request,
          notice: check.allowed
            ? { kind: 'success', title: 'Richiesta inviata', message: `${input.type}: in attesa di approvazione del caporeparto.` }
            : { kind: 'warning', title: 'Rifiutato (Auto 10%)', message: check.reason },
        };
      });
    },

    decideLeave(id: string, input: LeaveDecisionInput): ServiceResult<LeaveRequest> {
      return transaction(db, () => {
        const req = repo.request(db, id);
        if (!req) throw notFound('Richiesta');
        if (req.status !== 'In attesa') throw new AppError(409, 'Richiesta già decisa', `Stato attuale: ${req.status}.`);
        const now = nowIso();
        if (input.decision === 'Rifiutato') {
          repo.decideRequest(db, id, 'Rifiutato', now, 0, input.reason?.trim() || 'Rifiutata dal Manager');
          repo.audit(db, 'leave.rejected', { id }, now);
          return { result: repo.request(db, id), notice: { kind: 'info', title: 'Richiesta rifiutata' } };
        }
        const employee = getEmployee(req.employeeId);
        const hours = leaveHours(req.startDate, req.endDate);
        const balanceKey = BALANCE_FOR_LEAVE[req.type];
        if (balanceKey && employee.balances[balanceKey] < hours)
          throw new AppError(422, 'Saldo insufficiente', `${employee.name} ha ${employee.balances[balanceKey]}h di ${req.type}, servono ${hours}h.`);
        const coversToday = rangesOverlap(req.startDate, req.endDate, today(), today());
        const updated: Employee = {
          ...employee,
          sicknessHours: req.type === 'Malattia' ? employee.sicknessHours + hours : employee.sicknessHours,
          otherAbsenceHours: req.type !== 'Malattia' ? employee.otherAbsenceHours + hours : employee.otherAbsenceHours,
          balances: balanceKey ? { ...employee.balances, [balanceKey]: employee.balances[balanceKey] - hours } : employee.balances,
          status: coversToday ? (req.type === 'Malattia' ? 'Malattia' : 'Assente / Permesso') : employee.status,
        };
        repo.upsertEmployee(db, updated);
        repo.decideRequest(db, id, 'Approvato', now, hours);
        repo.audit(db, 'leave.approved', { id, hours }, now);
        return {
          result: repo.request(db, id),
          notice: { kind: 'success', title: 'Richiesta approvata', message: `${hours}h di ${req.type} registrate in busta paga.` },
        };
      });
    },

    submitJustification(input: JustificationInput): ServiceResult<Justification> {
      return transaction(db, () => {
        const employee = getEmployee(input.employeeId);
        const dup = repo
          .justifications(db)
          .find((j) => j.employeeId === employee.id && j.date === input.date && j.anomaly === input.anomaly && j.status !== 'Rifiutato');
        if (dup) throw new AppError(409, 'Giustificativa già inviata', `Stato: ${dup.status}.`);
        const j: Justification = {
          id: uid('just'),
          employeeId: employee.id,
          department: employee.department,
          date: input.date,
          anomaly: input.anomaly,
          reason: input.reason,
          actualTime: input.actualTime,
          notes: input.notes.trim(),
          status: 'In attesa',
          createdAt: nowIso(),
        };
        repo.insertJustification(db, j);
        repo.audit(db, 'justification.submitted', { id: j.id }, j.createdAt);
        return { result: j, notice: { kind: 'success', title: 'Giustificativa inviata', message: 'Il caporeparto riceverà la richiesta di sanatoria.' } };
      });
    },

    decideJustification(id: string, decision: 'Approvato' | 'Rifiutato'): ServiceResult<Justification> {
      return transaction(db, () => {
        const j = repo.justification(db, id);
        if (!j) throw notFound('Giustificativa');
        if (j.status !== 'In attesa') throw new AppError(409, 'Giustificativa già decisa', `Stato attuale: ${j.status}.`);
        const now = nowIso();
        if (decision === 'Approvato') {
          const rec: AttendanceRecord = repo.attendanceRecord(db, j.employeeId, j.date) ?? { employeeId: j.employeeId, date: j.date };
          repo.upsertAttendance(db, {
            ...rec,
            ...(j.anomaly === 'Mancata Uscita' ? { turnstileOut: j.actualTime } : { turnstileIn: j.actualTime }),
            justified: true,
          });
        }
        repo.decideJustification(db, id, decision, now);
        repo.audit(db, `justification.${decision === 'Approvato' ? 'approved' : 'rejected'}`, { id }, now);
        return {
          result: repo.justification(db, id),
          notice:
            decision === 'Approvato'
              ? { kind: 'success', title: 'Giustificativa approvata', message: 'Timbratura sanata nel log presenze.' }
              : { kind: 'info', title: 'Giustificativa rifiutata' },
        };
      });
    },

    registerScan(input: ScanInput): ServiceResult<AttendanceRecord> {
      return transaction(db, () => {
        const employee = getEmployee(input.employeeId);
        const now = clock();
        const date = toISODate(now);
        const time = nowHHMM(now);
        const rec: AttendanceRecord = repo.attendanceRecord(db, employee.id, date) ?? { employeeId: employee.id, date };
        let next: AttendanceRecord;
        let notice: Notice;
        if (input.target === 'TORNELLO') {
          next = rec.turnstileIn ? { ...rec, turnstileOut: time } : { ...rec, turnstileIn: time };
          notice = {
            kind: 'success',
            title: 'Timbratura acquisita',
            message: rec.turnstileIn ? `Uscita tornello registrata alle ${time}` : `1° Check — Ingresso tornello alle ${time}`,
          };
        } else {
          const station = input.station || employee.station;
          next = { ...rec, totemIn: time, totemStation: station };
          notice = rec.turnstileIn
            ? { kind: 'success', title: 'Timbratura acquisita', message: `2° Check — Totem ${station} alle ${time}` }
            : { kind: 'warning', title: 'Doppio check incompleto', message: `Check totem ${station} alle ${time} senza ingresso al tornello: verrà segnalata un'anomalia.` };
        }
        repo.upsertAttendance(db, next);
        const scan: ScanEvent = {
          id: uid('scan'),
          employeeId: employee.id,
          target: input.target,
          station: next.totemStation && input.target === 'TOTEM' ? next.totemStation : 'TORNELLO-INGRESSO',
          at: now.toISOString(),
          token: input.token,
        };
        repo.insertScan(db, scan);
        if (input.target === 'TOTEM' && employee.status === 'In Servizio') repo.upsertEmployee(db, { ...employee, status: 'In Turno' });
        return { result: next, notice };
      });
    },

    upsertEmployee(input: EmployeeInput): ServiceResult<Employee> {
      return transaction(db, () => {
        const code = input.code.trim().toUpperCase();
        const name = input.name.trim();
        const existing = input.id ? repo.employee(db, input.id) : undefined;
        if (input.id && !existing) throw notFound('Lavoratore');
        const clash = repo.employees(db).find((e) => e.code === code && e.id !== existing?.id);
        if (clash) throw new AppError(409, 'Matricola duplicata', `${code} è già assegnata a ${clash.name}.`);
        if (!repo.department(db, input.department)) throw notFound('Reparto');

        const employee: Employee = { ...input, code, name, id: existing?.id ?? code.toLowerCase() };
        repo.upsertEmployee(db, employee);
        if (!existing) {
          const plan: WeekPlan = { Lun: 'G', Mar: 'G', Mer: 'G', Gio: 'G', Ven: 'G', Sab: 'R', Dom: 'R' };
          for (const [day, c] of Object.entries(plan)) repo.setShift(db, employee.id, day as keyof WeekPlan, c);
        } else if (existing.department !== employee.department) {
          // le richieste attive seguono il lavoratore nel nuovo reparto
          repo.moveEmployeeRequests(db, employee.id, employee.department);
          repo.moveEmployeeJustifications(db, employee.id, employee.department);
        }
        // la forza lavoro dichiarata non può essere inferiore al personale censito
        const count = repo.employees(db).filter((e) => e.department === employee.department).length;
        const dept = repo.department(db, employee.department);
        if (dept && count > dept.totalEmployees) repo.setDepartmentTotal(db, dept.id, count);
        repo.audit(db, existing ? 'employee.updated' : 'employee.created', { id: employee.id, code }, nowIso());
        return {
          result: employee,
          notice: { kind: 'success', title: existing ? 'Lavoratore aggiornato' : 'Lavoratore aggiunto', message: `${name} (${code}) — ${employee.department}` },
        };
      });
    },

    setShift(input: ShiftInput): ServiceResult {
      return transaction(db, () => {
        getEmployee(input.employeeId);
        repo.setShift(db, input.employeeId, input.day, input.code);
        repo.audit(db, 'shift.set', { ...input }, nowIso());
        return { notice: { kind: 'success', title: 'Turno aggiornato', message: `${input.day}: ${SHIFTS[input.code].label}` } };
      });
    },

    decideOvertime(key: string, decision: 'Approvato' | 'Rifiutato'): ServiceResult<{ key: string; status: OvertimeDecision }> {
      return transaction(db, () => {
        const prev = repo.overtimeDecisionHours(db, key);
        const prevStatus = prev?.status ?? 'In attesa';
        if (prevStatus === decision) throw new AppError(409, `Straordinario già ${decision.toLowerCase()}`);
        const entry = detectOvertime(repo.employees(db), repo.attendance(db), repo.shifts(db), repo.overtimeDecisions(db)).find((o) => o.key === key);
        if (!entry) throw notFound('Straordinario');
        const employee = getEmployee(entry.employeeId);
        // le ore entrano in busta paga solo con l'approvazione e si stornano (stesse ore) se la decisione viene ribaltata
        const delta = decision === 'Approvato' ? entry.extraHours : prevStatus === 'Approvato' ? -(prev?.hours ?? entry.extraHours) : 0;
        repo.upsertEmployee(db, { ...employee, overtimeHours: Math.max(0, employee.overtimeHours + delta) });
        repo.setOvertimeDecision(db, key, decision, decision === 'Approvato' ? entry.extraHours : 0, nowIso());
        repo.audit(db, `overtime.${decision === 'Approvato' ? 'approved' : 'rejected'}`, { key, delta }, nowIso());
        return {
          result: { key, status: decision },
          notice:
            decision === 'Approvato'
              ? { kind: 'success', title: 'Straordinario approvato', message: `+${entry.extraHours}h pagabili in busta paga.` }
              : { kind: 'info', title: 'Straordinario rifiutato', message: delta < 0 ? `Stornate ${-delta}h.` : undefined },
        };
      });
    },
  };
}

export type Services = ReturnType<typeof createServices>;
