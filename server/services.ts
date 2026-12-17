// ---------------------------------------------------------------------------
// Servizi applicativi: unico punto in cui lo stato viene modificato.
// Ogni operazione riceve l'utente che la esegue (actor), verifica permessi e
// perimetro, gira in una transazione SQLite e riusa le regole pure di src/domain.
// ---------------------------------------------------------------------------
import { randomInt, randomUUID } from 'node:crypto';
import { BALANCE_FOR_LEAVE, HOURLY_LEAVES, JOB_ROLE_PENDING, REMINDER_MINUTES, SHIFTS } from '../src/domain/constants';
import { can, canAccessDepartment, canActOnEmployee, isDeptLead, isViewer, manageableRoles, managerActsOn, ROLE_LABEL, type Capability, type Role, type SessionUser } from '../src/domain/permissions';
import { DIRECTION_LABEL, type Device } from '../src/domain/devices';
import {
  absenceStart,
  checkAbsenceThreshold,
  checkNotice,
  detectOvertime,
  dueShiftReminder,
  isWeekday,
  leaveHours,
  nextShiftReminder,
  partialLabel,
  partialLeaveWindow,
  requestHours,
  type ShiftReminder,
} from '../src/domain/rules';
import type {
  BiometricDevice,
  BiometricLoginInput,
  BiometricRegisterInput,
  BiometricRegisterOptions,
  ChangePasswordInput,
  CreateUserInput,
  DeleteAccountInput,
  DeleteUserInput,
  DepartmentRolesInput,
  EmployeeInput,
  JobRoleInput,
  JobRoleManagerInput,
  JustificationInput,
  LeaveDecisionInput,
  LeaveInput,
  Notice,
  OnboardingInput,
  RegisterInput,
  SetupInput,
  DeviceInput,
  DeviceUpdateInput,
  SafetyRoleInput,
  ScanInput,
  ShiftInput,
  UpdateUserInput,
  UserAccount,
} from '../src/domain/api';
import type { AttendanceRecord, DepartmentId, Employee, Justification, LeaveRequest, NotificationKind, OvertimeDecision, ScanEvent, WeekPlan } from '../src/domain/types';
import { formatDate, nowHHMM, rangesOverlap, toISODate, uid, weekDayOf } from '../src/lib/dates';
import { joinName } from '../src/domain/contacts';
import { createsCycle, roleManages } from '../src/domain/hierarchy';
import { hashPassword, toSessionUser, verifyPassword } from './auth';
import { linkLeadEmployee, nextEmployeeCodeIn, PAYROLL_DEFAULTS } from './leads';
import { BiometricError, ChallengeStore, toB64url, verifyAssertion, verifyRegistration } from './biometric';
import { COMPANY_CODE_KEY, repo, transaction, type Db, type RegistrationRecord, type UserRecord } from './db';

/** Codice aziendale: 8 caratteri senza quelli che si confondono (0/O, 1/I/L), es. "K7QM-4XPA" */
const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export const newCompanyCode = () => {
  const c = Array.from({ length: 8 }, () => CODE_ALPHABET[randomInt(CODE_ALPHABET.length)]).join('');
  return `${c.slice(0, 4)}-${c.slice(4)}`;
};
const sameCode = (a: string, b: string) => a.toUpperCase().replace(/[^A-Z0-9]/g, '') === b.toUpperCase().replace(/[^A-Z0-9]/g, '');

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

const reminderTitle = (_r: ShiftReminder) => `Il tuo turno inizia tra ${REMINDER_MINUTES} minuti`;
const reminderMessage = (station: string, r: ShiftReminder) =>
  `${SHIFTS[r.code].label} ${SHIFTS[r.code].start}–${SHIFTS[r.code].end}, ${formatDate(r.date)} · postazione ${station}. Ricorda il doppio check: tornello e totem.`;

const notFound = (what: string) => new AppError(404, `${what} non trovato`);
const forbidden = (detail = 'Il tuo profilo non è abilitato a questa funzione.') => new AppError(403, 'Operazione non consentita', detail);


export const toAccount = (u: UserRecord): UserAccount => ({
  id: u.id,
  username: u.username,
  displayName: u.displayName,
  role: u.role,
  employeeId: u.employeeId,
  department: u.department,
  phone: u.phone,
  email: u.email,
  onboarded: !!u.onboardedAt,
  active: u.active,
  createdAt: u.createdAt,
});

/** Errori di verifica biometrica come errori applicativi */
const bio = <T>(fn: () => T, status = 400): T => {
  try {
    return fn();
  } catch (e) {
    if (e instanceof BiometricError) throw new AppError(status, 'Accesso biometrico non riuscito', e.message);
    throw e;
  }
};

export function createServices(db: Db, clock: Clock) {
  const challenges = new ChallengeStore();
  const today = () => toISODate(clock());
  const nowIso = () => clock().toISOString();

  const getEmployee = async (id: string): Promise<Employee> => {
    const e = await repo.employee(db, id);
    if (!e) throw notFound('Lavoratore');
    return e;
  };
  const requireCap = (actor: SessionUser, cap: Capability) => {
    if (!can(actor, cap)) throw forbidden();
  };
  /** Notifica al lavoratore (centro notifiche dell'app) */
  /**
   * Sana la timbratura dopo l'approvazione: per mancata uscita/ingresso registra l'orario dichiarato;
   * per un ritardo l'ingresso resta quello del tornello, viene solo giustificato.
   */
  const sanateAttendance = async (j: Justification) => {
    if (j.anomaly === 'Ritardo') return;
    const rec: AttendanceRecord = await repo.attendanceRecord(db, j.employeeId, j.date) ?? { employeeId: j.employeeId, date: j.date };
    await repo.upsertAttendance(db, {
      ...rec,
      ...(j.anomaly === 'Mancata Uscita' ? { turnstileOut: j.actualTime } : { turnstileIn: j.actualTime }),
      justified: true,
    });
  };
  /** Nessuno decide le proprie richieste: quelle del capo le decide chi sta sopra (caporeparto o HR) */
  const requireNotSelf = (actor: SessionUser, employeeId: string) => {
    if (actor.employeeId && actor.employeeId === employeeId)
      throw forbidden(actor.role === 'CAPOTURNO' ? 'Le tue richieste le decide il caporeparto.' : "Le tue richieste le decide l'ufficio HR.");
  };

  const notify = async (employeeId: string, kind: NotificationKind, title: string, message: string, dedupeKey?: string) =>
    await repo.insertNotification(db, { id: uid('ntf'), employeeId, kind, title, message, createdAt: nowIso() }, dedupeKey);

  const requireEmployee = (actor: SessionUser, e: Employee) => {
    if (!canActOnEmployee(actor, e)) throw forbidden('Il lavoratore non rientra nel tuo perimetro.');
  };
  const requireDepartment = (actor: SessionUser, dept: DepartmentId) => {
    if (!canAccessDepartment(actor, dept)) throw forbidden('Il reparto non rientra nel tuo perimetro.');
  };

  /** L'IT gestisce solo gli account HR e IT */
  const requireManageableRole = (actor: SessionUser, role: Role) => {
    if (!manageableRoles(actor.role).includes(role)) throw forbidden(`Non puoi gestire account ${ROLE_LABEL[role]}.`);
  };

  /** Codici unici tra tutte le macchine, i totem e i tornelli */
  const requireFreeCodes = async (d: Device) => {
    const codes = [d.code, d.totem].filter((c): c is string => !!c).map((c) => c.toUpperCase());
    if (d.totem && d.totem.toUpperCase() === d.code.toUpperCase()) throw new AppError(409, 'Codici uguali', 'La macchina e il suo totem vogliono due codici diversi.');
    for (const other of await repo.devices(db)) {
      if (other.id === d.id) continue;
      const taken = [other.code, other.totem].filter((c): c is string => !!c).map((c) => c.toUpperCase());
      const clash = codes.find((c) => taken.includes(c));
      if (clash) throw new AppError(409, 'Codice già in uso', `${clash} è già assegnato a ${other.code}.`);
    }
  };

  /** Le postazioni del reparto (scelte nel badge QR e al totem) sono le sue macchine attive */
  const syncStations = async (department?: DepartmentId) => {
    if (!department) return;
    const codes = (await repo.devices(db)).filter((x) => x.kind === 'MACCHINA' && x.active && x.department === department).map((x) => x.code);
    await repo.setDepartmentStations(db, department, codes);
  };

  /**
   * Chi decide permessi e giustificative: l'HR, il capo del reparto (secondo il suo profilo) e chi ha una
   * mansione più in alto nella gerarchia (es. il Responsabile Manutenzione per i manutentori).
   */
  const requireDecider = async (actor: SessionUser, cap: Capability, employeeId: string, department: DepartmentId) => {
    if (can(actor, cap) && canAccessDepartment(actor, department)) return;
    const manager = actor.employeeId ? await repo.employee(db, actor.employeeId) : undefined;
    const target = await repo.employee(db, employeeId);
    // i manager (sola lettura) decidono soltanto per gli impiegati d'ufficio
    if (target && managerActsOn(actor, target)) return;
    if (isViewer(actor.role)) throw forbidden('Sola lettura: i manager possono intervenire solo sugli impiegati d’ufficio.');
    if (manager && target && roleManages(await repo.jobRoles(db), manager.role, target.role)) return;
    throw forbidden('Il lavoratore non rientra nel tuo perimetro: lo gestisce il suo responsabile o l’ufficio HR.');
  };

  /**
   * Account univoci: email e telefono non possono appartenere a un altro account
   * (chi si registra due volte, o con i dati di un collega, viene fermato qui).
   */
  const requireUniqueContacts = async (contacts: { email?: string; phone?: string }, exceptUserId?: string) => {
    const others = (await repo.users(db)).filter((u) => u.id !== exceptUserId);
    if (contacts.email && others.some((u) => u.email?.toLowerCase() === contacts.email!.toLowerCase()))
      throw new AppError(409, 'Email già registrata', "Esiste già un account con questa email: accedi con i tuoi dati o rivolgiti all'ufficio HR.");
    if (contacts.phone && others.some((u) => u.phone === contacts.phone))
      throw new AppError(409, 'Telefono già registrato', "Esiste già un account con questo numero di telefono: accedi con i tuoi dati o rivolgiti all'ufficio HR.");
    // anche chi aspetta l'approvazione HR occupa email e telefono
    const pending = await repo.registrationRequests(db);
    if (contacts.email && pending.some((r) => r.email.toLowerCase() === contacts.email!.toLowerCase()))
      throw new AppError(409, 'Registrazione già inviata', "Con questa email c'è già una richiesta in attesa: l'ufficio HR deve approvarla.");
    if (contacts.phone && pending.some((r) => r.phone === contacts.phone))
      throw new AppError(409, 'Registrazione già inviata', "Con questo numero c'è già una richiesta in attesa: l'ufficio HR deve approvarla.");
  };
  /** Codice aziendale della versione ufficiale (creato alla prima richiesta) */
  const companyCode = async () => {
    const known = await repo.setting(db, COMPANY_CODE_KEY);
    if (known) return known;
    const code = newCompanyCode();
    await repo.setSetting(db, COMPANY_CODE_KEY, code);
    return code;
  };

  /** Crea l'account e la scheda nel listone di un nuovo lavoratore (dentro una transazione) */
  const createWorker = async (input: Omit<RegistrationRecord, 'id' | 'createdAt'>) => {
    const dept = await repo.department(db, input.department);
    if (!dept) throw notFound('Reparto');
    const now = nowIso();
    const displayName = joinName(input.firstName, input.lastName);
    const code = await nextEmployeeCode();
    const employee: Employee = {
      id: code.toLowerCase(),
      code,
      name: displayName,
      department: dept.id,
      role: JOB_ROLE_PENDING,
      station: '',
      certs: [],
      status: 'In Servizio',
      ...PAYROLL_DEFAULTS,
      phone: input.phone,
      email: input.email,
      onboardedAt: now,
    };
    await writeEmployee(employee);
    const username = code.toLowerCase();
    if (await repo.userByUsername(db, username)) throw new AppError(409, 'Nome utente già in uso', username);
    const user: UserRecord = {
      id: `u-${randomUUID()}`,
      username,
      displayName,
      passwordHash: input.passwordHash,
      role: 'DIPENDENTE',
      employeeId: employee.id,
      active: true,
      createdAt: now,
      phone: input.phone,
      email: input.email,
      // i dati li ha appena inseriti: niente questionario al primo accesso
      onboardedAt: now,
    };
    await repo.insertUser(db, user);
    return { user, employee, dept };
  };
  /** I ruoli di sicurezza devono esistere nel catalogo gestito dall'HR */
  const requireKnownSafetyRoles = async (certs: string[]) => {
    const known = new Set(await repo.safetyRoles(db));
    const unknown = certs.filter((c) => !known.has(c));
    if (unknown.length) throw new AppError(400, 'Ruolo non previsto', `${unknown.join(', ')}: aggiungilo prima al catalogo dei ruoli.`);
  };

  /** Inserisce o aggiorna un lavoratore del listone (da chiamare dentro una transazione) */
  const saveEmployee = async (actor: SessionUser, input: EmployeeInput): Promise<ServiceResult<Employee>> => {
    requireCap(actor, 'roster.manage');
    const code = input.code.trim().toUpperCase();
    const name = input.name.trim();
    const existing = input.id ? await repo.employee(db, input.id) : undefined;
    if (input.id && !existing) throw notFound('Lavoratore');
    if (existing) requireDepartment(actor, existing.department);
    requireDepartment(actor, input.department);
    const clash = (await repo.employees(db)).find((e) => e.code === code && e.id !== existing?.id);
    if (clash) throw new AppError(409, 'Matricola duplicata', `${code} è già assegnata a ${clash.name}.`);
    if (!await repo.department(db, input.department)) throw notFound('Reparto');

    // i dati di busta paga restano di competenza HR
    const payroll = can(actor, 'payroll.edit')
      ? { monthlyHours: input.monthlyHours, sicknessHours: input.sicknessHours, otherAbsenceHours: input.otherAbsenceHours, overtimeHours: input.overtimeHours, balances: input.balances }
      : existing
        ? { monthlyHours: existing.monthlyHours, sicknessHours: existing.sicknessHours, otherAbsenceHours: existing.otherAbsenceHours, overtimeHours: existing.overtimeHours, balances: existing.balances }
        : PAYROLL_DEFAULTS;
    // mansione e ruoli di sicurezza li affida solo l'HR: per il caporeparto restano quelli assegnati
    const assigns = can(actor, 'assignments.manage');
    if (assigns) await requireKnownSafetyRoles(input.certs);
    const assignment = assigns
      ? { role: input.role, certs: input.certs }
      : { role: existing?.role ?? JOB_ROLE_PENDING, certs: existing?.certs ?? [] };
    // contatti: modificabili da caporeparto e HR (se omessi restano invariati)
    const employee: Employee = {
      ...input,
      ...payroll,
      ...assignment,
      code,
      name,
      id: existing?.id ?? code.toLowerCase(),
      phone: input.phone ?? existing?.phone,
      email: input.email ?? existing?.email,
      onboardedAt: existing?.onboardedAt,
    };
    await writeEmployee(employee, existing);
    await repo.audit(db, existing ? 'employee.updated' : 'employee.created', { id: employee.id, code }, nowIso(), actor.id);
    return {
      result: employee,
      notice: { kind: 'success', title: existing ? 'Lavoratore aggiornato' : 'Lavoratore aggiunto', message: `${name} (${code}) — ${employee.department}` },
    };
  };

  /** Scrittura del lavoratore con gli effetti collegati: turni iniziali, cambio reparto, nome dell'account */
  const writeEmployee = async (employee: Employee, existing?: Employee) => {
    await repo.upsertEmployee(db, employee);
    if (!existing) {
      const plan: WeekPlan = { Lun: 'G', Mar: 'G', Mer: 'G', Gio: 'G', Ven: 'G', Sab: 'R', Dom: 'R' };
      for (const [day, c] of Object.entries(plan)) await repo.setShift(db, employee.id, day as keyof WeekPlan, c);
    } else if (existing.department !== employee.department) {
      // le richieste attive seguono il lavoratore nel nuovo reparto
      await repo.moveEmployeeRequests(db, employee.id, employee.department);
      await repo.moveEmployeeJustifications(db, employee.id, employee.department);
    }
    for (const u of await repo.users(db)) {
      if (u.employeeId !== employee.id) continue;
      if (u.displayName !== employee.name) await repo.updateUserProfile(db, u.id, employee.name, u.department);
      if (u.phone !== employee.phone || u.email !== employee.email) await repo.setUserContacts(db, u.id, employee.phone, employee.email);
    }
  };

  /** Prima matricola libera (EMP-numero successivo al più alto) */
  const nextEmployeeCode = async () => await nextEmployeeCodeIn(db);

  return {
    async submitLeave(actor: SessionUser, input: LeaveInput): Promise<ServiceResult<LeaveRequest>> {
      return await transaction(db, async () => {
        const employee = await getEmployee(input.employeeId);
        requireEmployee(actor, employee);
        const dept = await repo.department(db, employee.department);
        if (!dept) throw notFound('Reparto');
        if (input.endDate < input.startDate)
          throw new AppError(400, 'Date non valide', 'La data di fine deve essere uguale o successiva alla data di inizio.');
        if (!isWeekday(input.startDate) || !isWeekday(input.endDate))
          throw new AppError(400, 'Giorno non lavorativo', 'Inizio e fine della richiesta devono cadere tra lunedì e venerdì.');
        const shiftCode = (await repo.shifts(db))[employee.id]?.[weekDayOf(input.startDate)];
        // permesso a ore: un solo giorno, causale ammessa, orario calcolato dal turno pianificato
        let partial: LeaveRequest['partial'];
        if (input.partial) {
          if (!HOURLY_LEAVES.includes(input.type))
            throw new AppError(400, 'Causale non a ore', `${input.type} si chiede solo a giornate intere. A ore: ${HOURLY_LEAVES.join(', ')}.`);
          if (input.endDate !== input.startDate)
            throw new AppError(400, 'Un solo giorno', 'Il permesso a ore vale per un solo giorno.');
          const win = partialLeaveWindow(input.startDate, shiftCode, input.partial.mode, input.partial.hours);
          if (!win) throw new AppError(422, 'Nessun turno', 'In quel giorno non hai un turno di lavoro: il permesso a ore non serve.');
          if (input.partial.hours > win.maxHours)
            throw new AppError(422, 'Troppe ore', `In questo turno puoi chiedere al massimo ${win.maxHours} ore: per assentarti tutto il turno scegli la giornata intera.`);
          partial = { mode: input.partial.mode, hours: input.partial.hours, time: win.time };
        }
        const hours = partial ? partial.hours : leaveHours(input.startDate, input.endDate);
        const balanceKey = BALANCE_FOR_LEAVE[input.type];
        if (balanceKey && employee.balances[balanceKey] < hours)
          throw new AppError(422, 'Saldo insufficiente', `Richieste ${hours}h di ${input.type}, disponibili ${employee.balances[balanceKey]}h.`);

        // Regole automatiche, sui dati committati e dentro la stessa transazione:
        // 1) preavviso di 48 ore dall'inizio dell'assenza  2) massimo 10% degli operatori assenti in ogni giorno del periodo
        // (il permesso a ore non toglie il lavoratore dal turno: non pesa sulla soglia)
        const start = partial
          ? partialLeaveWindow(input.startDate, shiftCode, partial.mode, partial.hours)!.start
          : absenceStart(input.startDate, shiftCode);
        const notice = checkNotice(input.type, start, clock());
        const threshold = notice.allowed && !partial
          ? checkAbsenceThreshold(employee, dept, await repo.employees(db), await repo.requests(db), input.startDate, input.endDate, today())
          : undefined;
        const status: LeaveRequest['status'] = !notice.allowed ? 'Rifiutato (Auto preavviso)' : partial || threshold?.allowed ? 'In attesa' : 'Rifiutato (Auto 10%)';
        const reason = notice.reason ?? threshold?.reason;
        const accepted = status === 'In attesa';
        const now = nowIso();
        const request: LeaveRequest = {
          id: uid('req'),
          employeeId: employee.id,
          department: employee.department,
          type: input.type,
          startDate: input.startDate,
          endDate: input.endDate,
          notes: input.notes.trim(),
          status,
          createdAt: now,
          decidedAt: accepted ? undefined : now,
          reason,
          hours: 0, // nessuna ora in busta paga finché non approvata
          partial,
        };
        await repo.insertRequest(db, request);
        if (!accepted && reason) await notify(employee.id, 'rifiuto', `${input.type} ${status === 'Rifiutato (Auto preavviso)' ? 'rifiutato: preavviso' : 'rifiutato: soglia 10%'}`, reason);
        await repo.audit(db, accepted ? 'leave.submitted' : 'leave.auto_rejected', { id: request.id, employeeId: employee.id, status, day: threshold?.day }, now, actor.id);
        return {
          result: request,
          notice: accepted
            ? { kind: 'success', title: 'Richiesta inviata', message: `${input.type}${partial ? ` (${partialLabel(partial)})` : ''}: in attesa di approvazione del caporeparto.` }
            : { kind: 'warning', title: status, message: reason },
        };
      });
    },

    async decideLeave(actor: SessionUser, id: string, input: LeaveDecisionInput): Promise<ServiceResult<LeaveRequest>> {
      return await transaction(db, async () => {
        const req = await repo.request(db, id);
        if (!req) throw notFound('Richiesta');
        await requireDecider(actor, 'leave.decide', req.employeeId, req.department);
        requireNotSelf(actor, req.employeeId);
        if (req.status !== 'In attesa') throw new AppError(409, 'Richiesta già decisa', `Stato attuale: ${req.status}.`);
        const now = nowIso();
        if (input.decision === 'Rifiutato') {
          const why = input.reason?.trim() || `Rifiutata da ${actor.displayName}`;
          await repo.decideRequest(db, id, 'Rifiutato', now, 0, why);
          const period = req.startDate === req.endDate ? `${formatDate(req.startDate)}${req.partial ? `, ${partialLabel(req.partial)}` : ''}` : `${formatDate(req.startDate)} → ${formatDate(req.endDate)}`;
          await notify(req.employeeId, 'rifiuto', `${req.type} rifiutato dal caporeparto`, `${period}. Motivo: ${why}`);
          await repo.audit(db, 'leave.rejected', { id }, now, actor.id);
          return { result: await repo.request(db, id), notice: { kind: 'info', title: 'Richiesta rifiutata' } };
        }
        const employee = await getEmployee(req.employeeId);
        const hours = requestHours(req);
        const balanceKey = BALANCE_FOR_LEAVE[req.type];
        if (balanceKey && employee.balances[balanceKey] < hours)
          throw new AppError(422, 'Saldo insufficiente', `${employee.name} ha ${employee.balances[balanceKey]}h di ${req.type}, servono ${hours}h.`);
        // il permesso a ore non cambia lo stato del lavoratore: resta in servizio per il resto del turno
        const coversToday = !req.partial && rangesOverlap(req.startDate, req.endDate, today(), today());
        await repo.upsertEmployee(db, {
          ...employee,
          sicknessHours: req.type === 'Malattia' ? employee.sicknessHours + hours : employee.sicknessHours,
          otherAbsenceHours: req.type !== 'Malattia' ? employee.otherAbsenceHours + hours : employee.otherAbsenceHours,
          balances: balanceKey ? { ...employee.balances, [balanceKey]: employee.balances[balanceKey] - hours } : employee.balances,
          status: coversToday ? (req.type === 'Malattia' ? 'Malattia' : 'Assente / Permesso') : employee.status,
        });
        await repo.decideRequest(db, id, 'Approvato', now, hours);
        await repo.audit(db, 'leave.approved', { id, hours }, now, actor.id);
        return {
          result: await repo.request(db, id),
          notice: { kind: 'success', title: 'Richiesta approvata', message: `${hours}h di ${req.type} registrate in busta paga.` },
        };
      });
    },

    async submitJustification(actor: SessionUser, input: JustificationInput): Promise<ServiceResult<Justification>> {
      return await transaction(db, async () => {
        const employee = await getEmployee(input.employeeId);
        requireEmployee(actor, employee);
        const dup = (await repo.justifications(db))
          .find((j) => j.employeeId === employee.id && j.date === input.date && j.anomaly === input.anomaly && j.status !== 'Rifiutato');
        if (dup) throw new AppError(409, 'Giustificativa già inviata', `Stato: ${dup.status}.`);
        // giustificata direttamente dal caporeparto/capoturno del reparto: approvata subito
        const byLead = actor.employeeId !== employee.id && can(actor, 'justification.decide');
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
        await repo.insertJustification(db, j);
        await repo.audit(db, 'justification.submitted', { id: j.id, byLead }, j.createdAt, actor.id);
        if (byLead) {
          await sanateAttendance(j);
          await repo.decideJustification(db, j.id, 'Approvato', j.createdAt);
          return {
            result: await repo.justification(db, j.id),
            notice: { kind: 'success', title: `${j.anomaly} giustificato`, message: `${employee.name} · ${formatDate(j.date)} · ${j.reason}.` },
          };
        }
        return { result: j, notice: { kind: 'success', title: 'Giustificativa inviata', message: 'Il caporeparto o il capoturno riceverà la richiesta di sanatoria.' } };
      });
    },

    async decideJustification(actor: SessionUser, id: string, decision: 'Approvato' | 'Rifiutato'): Promise<ServiceResult<Justification>> {
      return await transaction(db, async () => {
        const j = await repo.justification(db, id);
        if (!j) throw notFound('Giustificativa');
        await requireDecider(actor, 'justification.decide', j.employeeId, j.department);
        requireNotSelf(actor, j.employeeId);
        if (j.status !== 'In attesa') throw new AppError(409, 'Giustificativa già decisa', `Stato attuale: ${j.status}.`);
        const now = nowIso();
        if (decision === 'Approvato') await sanateAttendance(j);
        await repo.decideJustification(db, id, decision, now);
        if (decision === 'Rifiutato')
          await notify(j.employeeId, 'rifiuto', 'Giustificativa rifiutata', `${j.anomaly} del ${formatDate(j.date)}: la timbratura non è stata sanata. Contatta il caporeparto.`);
        await repo.audit(db, `justification.${decision === 'Approvato' ? 'approved' : 'rejected'}`, { id }, now, actor.id);
        return {
          result: await repo.justification(db, id),
          notice:
            decision === 'Approvato'
              ? { kind: 'success', title: 'Giustificativa approvata', message: 'Timbratura sanata nel log presenze.' }
              : { kind: 'info', title: 'Giustificativa rifiutata' },
        };
      });
    },

    async registerScan(actor: SessionUser, input: ScanInput): Promise<ServiceResult<AttendanceRecord>> {
      return await transaction(db, async () => {
        requireCap(actor, 'scans.manage');
        const employee = await getEmployee(input.employeeId);
        const now = clock();
        const date = toISODate(now);
        const time = nowHHMM(now);
        const rec: AttendanceRecord = await repo.attendanceRecord(db, employee.id, date) ?? { employeeId: employee.id, date };
        let next: AttendanceRecord;
        let notice: Notice;
        if (input.target === 'TORNELLO') {
          next = rec.turnstileIn ? { ...rec, turnstileOut: time } : { ...rec, turnstileIn: time };
          notice = {
            kind: 'success',
            title: 'Timbratura acquisita',
            message: `${employee.name}: ${rec.turnstileIn ? `uscita tornello alle ${time}` : `${employee.indirect ? 'ingresso' : '1° Check — ingresso'} tornello alle ${time}`}`,
          };
        } else {
          if (employee.indirect)
            throw new AppError(400, 'Totem non previsto', `${employee.name} è personale indiretto (${employee.role}): timbra solo al tornello, senza check in macchina.`);
          const station = input.station || employee.station;
          next = { ...rec, totemIn: time, totemStation: station };
          notice = rec.turnstileIn
            ? { kind: 'success', title: 'Timbratura acquisita', message: `${employee.name}: 2° Check — totem ${station} alle ${time}` }
            : { kind: 'warning', title: 'Doppio check incompleto', message: `${employee.name}: check totem ${station} alle ${time} senza ingresso al tornello, verrà segnalata un'anomalia.` };
        }
        await repo.upsertAttendance(db, next);
        const scan: ScanEvent = {
          id: uid('scan'),
          employeeId: employee.id,
          target: input.target,
          station: input.target === 'TOTEM' && next.totemStation ? next.totemStation : 'TORNELLO-INGRESSO',
          at: now.toISOString(),
          token: input.token,
        };
        await repo.insertScan(db, scan);
        // il QR del totem assegna la macchina: la postazione del listone segue l'ultima scansione
        if (input.target === 'TOTEM' && next.totemStation) {
          const status = employee.status === 'In Servizio' ? 'In Turno' : employee.status;
          if (status !== employee.status || next.totemStation !== employee.station) await repo.upsertEmployee(db, { ...employee, status, station: next.totemStation });
        }
        await repo.audit(db, 'scan.registered', { employeeId: employee.id, target: input.target }, scan.at, actor.id);
        return { result: next, notice };
      });
    },

    async upsertEmployee(actor: SessionUser, input: EmployeeInput): Promise<ServiceResult<Employee>> {
      return await transaction(db, async () => await saveEmployee(actor, input));
    },

    async setShift(actor: SessionUser, input: ShiftInput): Promise<ServiceResult> {
      return await transaction(db, async () => {
        requireCap(actor, 'shifts.manage');
        requireEmployee(actor, await getEmployee(input.employeeId));
        await repo.setShift(db, input.employeeId, input.day, input.code);
        await repo.audit(db, 'shift.set', { ...input }, nowIso(), actor.id);
        return { notice: { kind: 'success', title: 'Turno aggiornato', message: `${input.day}: ${SHIFTS[input.code].label}` } };
      });
    },

    async decideOvertime(actor: SessionUser, key: string, decision: 'Approvato' | 'Rifiutato'): Promise<ServiceResult<{ key: string; status: OvertimeDecision }>> {
      return await transaction(db, async () => {
        const prev = await repo.overtimeDecisionHours(db, key);
        const prevStatus = prev?.status ?? 'In attesa';
        const entry = detectOvertime(await repo.employees(db), await repo.attendance(db), await repo.shifts(db), await repo.overtimeDecisions(db)).find((o) => o.key === key);
        if (!entry) throw notFound('Straordinario');
        await requireDecider(actor, 'overtime.decide', entry.employeeId, entry.department);
        requireNotSelf(actor, entry.employeeId);
        if (prevStatus === decision) throw new AppError(409, `Straordinario già ${decision.toLowerCase()}`);
        const employee = await getEmployee(entry.employeeId);
        // le ore entrano in busta paga solo con l'approvazione e si stornano (stesse ore) se la decisione viene ribaltata
        const delta = decision === 'Approvato' ? entry.extraHours : prevStatus === 'Approvato' ? -(prev?.hours ?? entry.extraHours) : 0;
        await repo.upsertEmployee(db, { ...employee, overtimeHours: Math.max(0, employee.overtimeHours + delta) });
        await repo.setOvertimeDecision(db, key, decision, decision === 'Approvato' ? entry.extraHours : 0, nowIso());
        if (decision === 'Rifiutato')
          await notify(entry.employeeId, 'rifiuto', 'Straordinario non approvato', `${formatDate(entry.date)}: ${entry.extraHours}h oltre il turno non saranno pagate.`);
        await repo.audit(db, `overtime.${decision === 'Approvato' ? 'approved' : 'rejected'}`, { key, delta }, nowIso(), actor.id);
        return {
          result: { key, status: decision },
          notice:
            decision === 'Approvato'
              ? { kind: 'success', title: 'Straordinario approvato', message: `+${entry.extraHours}h pagabili in busta paga.` }
              : { kind: 'info', title: 'Straordinario rifiutato', message: delta < 0 ? `Stornate ${-delta}h.` : undefined },
        };
      });
    },

    // ------------------------------------------------------------------ notifiche
    async markNotificationsRead(actor: SessionUser): Promise<ServiceResult> {
      return await transaction(db, async () => {
        if (!actor.employeeId) throw forbidden('Le notifiche sono riservate ai lavoratori.');
        await repo.markNotificationsRead(db, actor.employeeId, nowIso());
        return { notice: { kind: 'info', title: 'Notifiche lette' } };
      });
    },

    /**
     * Promemoria turno: per ogni lavoratore il cui turno di oggi (lun–ven) inizia entro 10 minuti
     * crea una notifica, una sola volta per turno. Restituisce quante notifiche ha creato.
     */
    async runShiftReminders(): Promise<number> {
      return await transaction(db, async () => {
        const now = clock();
        const day = toISODate(now);
        const shifts = await repo.shifts(db);
        const requests = await repo.requests(db);
        let created = 0;
        for (const e of await repo.employees(db)) {
          const r = dueShiftReminder(e, shifts[e.id], requests, now, day);
          if (r && await notify(e.id, 'turno', reminderTitle(r), reminderMessage(e.station, r), `turno|${e.id}|${r.date}`)) created++;
        }
        if (created) await repo.audit(db, 'notify.shift_reminders', { created, day }, nowIso());
        return created;
      });
    },

    /** Solo demo: invia subito al lavoratore il promemoria del suo prossimo turno */
    async sendTestReminder(actor: SessionUser): Promise<ServiceResult> {
      return await transaction(db, async () => {
        if (!actor.employeeId) throw forbidden('Le notifiche sono riservate ai lavoratori.');
        const e = await getEmployee(actor.employeeId);
        const now = clock();
        const r = nextShiftReminder(e, (await repo.shifts(db))[e.id], await repo.requests(db), now, toISODate(now));
        if (!r) throw new AppError(404, 'Nessun turno in programma', 'Non ci sono turni lavorativi da lunedì a venerdì nelle prossime due settimane.');
        await notify(e.id, 'turno', `${reminderTitle(r)} (prova)`, reminderMessage(e.station, r));
        return { notice: { kind: 'info', title: 'Promemoria di prova inviato' } };
      });
    },

    // ------------------------------------------------------------------ account
    // ------------------------------------------------------------------ questionario iniziale
    /**
     * Questionario del primo accesso: contatti dell'account (tutti i ruoli), dati del listone
     * confermati dal lavoratore, reparto di assegnazione di caporeparto e capoturno.
     */
    async completeOnboarding(actor: SessionUser, input: OnboardingInput): Promise<ServiceResult<SessionUser>> {
      return await transaction(db, async () => {
        const user = await repo.user(db, actor.id);
        if (!user) throw notFound('Utente');
        // account già salvato: i dati li modifica solo l'HR (l'HR può aggiornare i propri)
        if (user.onboardedAt && user.role !== 'HR')
          throw new AppError(409, 'Account già completo', "I tuoi dati sono salvati: per modificarli rivolgiti all'ufficio HR.");
        const now = nowIso();
        const changes: string[] = [];
        const displayName = joinName(input.firstName, input.lastName);
        await requireUniqueContacts(input, user.id);

        if (user.role === 'DIPENDENTE') {
          const p = input.profile;
          if (!p) throw new AppError(400, 'Dati mancanti', 'Conferma i tuoi dati del listone.');
          const e = await getEmployee(user.employeeId ?? '');
          const dept = await repo.department(db, p.department);
          if (!dept) throw notFound('Reparto');
          // il lavoratore sceglie solo il reparto: mansione e ruoli di sicurezza li affida l'HR;
          // la postazione la assegna il QR del totem (cambiando reparto si azzera)
          const station = p.department === e.department ? e.station : '';
          const next: Employee = { ...e, name: displayName, department: p.department, station, phone: input.phone, email: input.email, onboardedAt: now };
          if (next.name !== e.name) changes.push(`nome ${next.name}`);
          if (next.department !== e.department) changes.push(`reparto ${e.department} → ${next.department}`);
          await writeEmployee(next, e);
          await repo.audit(db, 'onboarding.employee', { id: e.id, changes }, now, actor.id);
        }

        let department = user.department;
        if (isDeptLead(user.role)) {
          // "A quale reparto sei assegnato?": il listone di ogni reparto mostra il suo responsabile
          const dept = await repo.department(db, input.department ?? '');
          if (!dept) throw new AppError(400, 'Reparto mancante', 'Indica a quale reparto sei assegnato.');
          if (dept.id !== user.department) changes.push(`reparto ${user.department ?? '—'} → ${dept.id}`);
          department = dept.id;
          if (user.role === 'CAPOREPARTO' && dept.lead !== displayName) {
            await repo.setDepartmentLead(db, dept.id, displayName);
            changes.push(`caporeparto ${dept.id}: ${displayName}`);
          }
        }

        await repo.setUserContacts(db, user.id, input.phone, input.email, now);
        if (displayName !== user.displayName || department !== user.department) await repo.updateUserProfile(db, user.id, displayName, department);
        await linkLeadEmployee(db, await repo.user(db, user.id) as UserRecord, now);
        await repo.audit(db, 'onboarding.completed', { role: user.role, department }, now, actor.id);
        const updated = await repo.user(db, user.id) as UserRecord;
        const parts = [
          changes.length ? `Listone aggiornato: ${changes.join(', ')}.` : user.role === 'DIPENDENTE' ? 'Dati del listone confermati.' : '',
          isDeptLead(user.role) && department ? `Reparto assegnato: ${department}.` : '',
        ].filter(Boolean);
        return {
          result: toSessionUser(updated),
          notice: { kind: 'success', title: 'Questionario completato', message: parts.join(' ') || 'Contatti salvati.' },
        };
      });
    },

    async listUsers(actor: SessionUser): Promise<UserAccount[]> {
      requireCap(actor, 'users.manage');
      // l'IT vede e gestisce solo gli account HR e IT
      const roles = manageableRoles(actor.role);
      return (await repo.users(db)).filter((u) => roles.includes(u.role)).map(toAccount);
    },

    /**
     * Nuovo accesso. Per il dipendente il reparto scelto aggiorna subito il listone:
     * crea il lavoratore (con la prima matricola libera) o sposta/aggiorna quello indicato.
     */
    async createUser(actor: SessionUser, input: CreateUserInput): Promise<ServiceResult<UserAccount>> {
      return await transaction(db, async () => {
        requireCap(actor, 'users.manage');
        requireManageableRole(actor, input.role);
        const displayName = joinName(input.firstName, input.lastName);
        await requireUniqueContacts(input);
        let employeeId: string | undefined;
        let defaultUsername: string | undefined;
        let roster = '';

        if (input.role === 'DIPENDENTE') {
          const dept = await repo.department(db, input.department ?? '');
          if (!dept) throw notFound('Reparto');
          const existing = input.employeeId ? await getEmployee(input.employeeId) : undefined;
          if (existing && (await repo.users(db)).some((u) => u.employeeId === existing.id)) throw new AppError(409, 'Account già presente', `${existing.name} ha già un accesso.`);
          // l'HR affida qualsiasi mansione (anche fuori elenco, es. "Capo reparto presse HF+taglio")
          const role = input.jobRole ?? existing?.role ?? JOB_ROLE_PENDING;
          // postazione assegnata dal QR del totem al primo check in macchina
          const station = existing && existing.department === dept.id ? existing.station : '';
          const code = existing?.code ?? await nextEmployeeCode();
          const employee: Employee = existing
            ? { ...existing, name: displayName, department: dept.id, role, station, phone: input.phone, email: input.email, onboardedAt: existing.onboardedAt ?? nowIso() }
            : { id: code.toLowerCase(), code, name: displayName, department: dept.id, role, station, certs: [], status: 'In Servizio', ...PAYROLL_DEFAULTS, phone: input.phone, email: input.email, onboardedAt: nowIso() };
          await writeEmployee(employee, existing);
          employeeId = employee.id;
          defaultUsername = code.toLowerCase();
          roster = !existing
            ? `Aggiunto al listone ${dept.id} con matricola ${code}.`
            : existing.department !== dept.id
              ? `Spostato nel listone ${dept.id}.`
              : `Listone ${dept.id} aggiornato.`;
          await repo.audit(db, existing ? 'employee.updated' : 'employee.created', { id: employee.id, code, via: 'user.create' }, nowIso(), actor.id);
        }
        if (isDeptLead(input.role) && !await repo.department(db, input.department ?? '')) throw notFound('Reparto');

        const username = input.username ?? defaultUsername ?? '';
        if (!username) throw new AppError(400, 'Nome utente obbligatorio');
        if (await repo.userByUsername(db, username)) throw new AppError(409, 'Nome utente già in uso', username);
        const user: UserRecord = {
          id: `u-${randomUUID()}`,
          username,
          displayName,
          passwordHash: hashPassword(input.password),
          role: input.role,
          employeeId,
          department: isDeptLead(input.role) ? input.department : undefined,
          active: true,
          createdAt: nowIso(),
          phone: input.phone,
          email: input.email,
          // l'HR ha già inserito tutti i dati: al primo accesso niente questionario
          onboardedAt: nowIso(),
        };
        await repo.insertUser(db, user);
        // caporeparto e capoturno timbrano anche loro: scheda lavoratore indiretta con codice dipendente
        const lead = await linkLeadEmployee(db, user, user.createdAt);
        if (lead) roster = `Codice dipendente ${lead.code} (indiretto: solo tornello).`;
        await repo.audit(db, 'user.created', { id: user.id, username: user.username, role: user.role }, user.createdAt, actor.id);
        return {
          result: toAccount(user),
          notice: { kind: 'success', title: 'Accesso creato', message: [`${displayName} · utente ${username}.`, roster].filter(Boolean).join(' ') },
        };
      });
    },

    /**
     * HR: modifica qualsiasi account. Nome e contatti si riflettono sul listone; per un dipendente
     * il cambio di reparto sposta il lavoratore (con mansione del nuovo reparto) e le sue richieste aperte.
     */
    async updateUser(actor: SessionUser, id: string, input: UpdateUserInput): Promise<ServiceResult<UserAccount>> {
      return await transaction(db, async () => {
        requireCap(actor, 'users.manage');
        const user = await repo.user(db, id);
        if (!user) throw notFound('Utente');
        requireManageableRole(actor, user.role);
        if (input.role) requireManageableRole(actor, input.role);
        if (input.active === false && user.id === actor.id) throw new AppError(409, 'Non puoi disattivare il tuo account');
        const messages: string[] = [];

        // ruolo: tra caporeparto, capoturno e HR; il dipendente è legato al listone
        const role = input.role ?? user.role;
        if (role !== user.role && (role === 'DIPENDENTE' || user.role === 'DIPENDENTE'))
          throw new AppError(409, 'Cambio ruolo non possibile', "Un dipendente è legato al listone: crea un nuovo accesso per un ruolo diverso.");
        if (role !== user.role && user.id === actor.id) throw new AppError(409, 'Non puoi cambiare il tuo ruolo');

        const displayName = input.firstName !== undefined ? joinName(input.firstName, input.lastName ?? '') : user.displayName;
        const phone = input.phone ?? user.phone;
        const email = input.email ?? user.email;
        await requireUniqueContacts({ phone: input.phone, email: input.email }, user.id);
        let department = isDeptLead(role) ? (input.department ?? user.department) : undefined;
        if (isDeptLead(role) && !await repo.department(db, department ?? '')) throw new AppError(400, 'Seleziona il reparto');
        if (role === 'HR') department = undefined;

        if (user.role === 'DIPENDENTE' && user.employeeId) {
          const e = await getEmployee(user.employeeId);
          const dept = await repo.department(db, input.department ?? e.department);
          if (!dept) throw notFound('Reparto');
          const moved = dept.id !== e.department;
          // cambiando reparto la mansione resta, salvo che l'HR ne indichi una nuova
          const jobRole = input.jobRole ?? e.role;
          const next: Employee = {
            ...e,
            name: input.firstName !== undefined ? displayName : e.name,
            phone: input.phone ?? e.phone,
            email: input.email ?? e.email,
            department: dept.id,
            role: jobRole,
            station: moved ? '' : e.station,
          };
          if (JSON.stringify(next) !== JSON.stringify(e)) {
            await writeEmployee(next, e);
            if (moved) messages.push(`spostato nel listone ${dept.id}`);
            else messages.push('listone aggiornato');
          }
        }

        const changedProfile =
          displayName !== user.displayName || role !== user.role || (department ?? null) !== (user.department ?? null) || phone !== user.phone || email !== user.email;
        if (changedProfile) {
          await repo.updateUserAccount(db, { id, displayName, role, department, phone, email });
          await linkLeadEmployee(db, await repo.user(db, id) as UserRecord, nowIso());
          if (role !== user.role) messages.push(`ruolo ${user.role} → ${role}`);
          if (isDeptLead(role) && department !== user.department) messages.push(`reparto ${department}`);
          if (displayName !== user.displayName || phone !== user.phone || email !== user.email) messages.push('dati personali aggiornati');
          // cambia il perimetro: la sessione aperta va rifatta
          if ((role !== user.role || department !== user.department) && id !== actor.id) await repo.deleteUserSessions(db, id);
        }
        if (input.active !== undefined && input.active !== user.active) {
          await repo.setUserActive(db, id, input.active);
          if (!input.active) await repo.deleteUserSessions(db, id);
          messages.push(input.active ? 'account riattivato' : 'account disattivato');
        }
        if (input.password) {
          await repo.setUserPassword(db, id, hashPassword(input.password));
          if (id !== actor.id) await repo.deleteUserSessions(db, id);
          messages.push('password reimpostata');
        }
        await repo.audit(db, 'user.updated', { id, changes: messages }, nowIso(), actor.id);
        return {
          result: toAccount(await repo.user(db, id) as UserRecord),
          notice: { kind: 'success', title: `Account ${user.username} aggiornato`, message: messages.join(', ') || 'Nessuna modifica' },
        };
      });
    },

    /**
     * Registrazione dalla schermata di accesso: chiunque entra come lavoratore (dipendente),
     * con una nuova matricola nel listone del reparto scelto. Mansione e ruoli li affida poi l'HR.
     */
    async registerWorker(input: RegisterInput): Promise<ServiceResult<UserRecord>> {
      return await transaction(db, async () => {
        await requireUniqueContacts(input);
        const { user, employee, dept } = await createWorker({ ...input, passwordHash: hashPassword(input.password) });
        await repo.audit(db, 'user.registered', { id: user.id, username: user.username, employeeId: employee.id, department: dept.id }, user.createdAt, user.id);
        return {
          result: user,
          notice: {
            kind: 'success',
            title: `Benvenuto, ${user.displayName}`,
            message: `Sei nel listone ${dept.id} con matricola ${employee.code}. Per accedere usa la matricola (${user.username}) o la tua email. Mansione e ruoli te li assegna l'ufficio HR.`,
          },
        };
      });
    },

    /**
     * Versione ufficiale (app sugli store): chi si registra deve conoscere il codice aziendale e
     * resta in attesa finché l'ufficio HR non approva. Solo allora entra nel listone.
     */
    async requestRegistration(input: RegisterInput): Promise<ServiceResult> {
      return await transaction(db, async () => {
        if (!input.companyCode || !sameCode(input.companyCode, await companyCode()))
          throw new AppError(403, 'Codice aziendale errato', "Controlla il codice che ti ha dato l'ufficio HR.");
        await requireUniqueContacts(input);
        if (!(await repo.department(db, input.department))) throw notFound('Reparto');
        const request: RegistrationRecord = {
          id: `reg-${randomUUID()}`,
          firstName: input.firstName,
          lastName: input.lastName,
          phone: input.phone,
          email: input.email,
          department: input.department,
          passwordHash: hashPassword(input.password),
          createdAt: nowIso(),
        };
        await repo.insertRegistrationRequest(db, request);
        await repo.audit(db, 'registration.requested', { id: request.id, department: request.department }, request.createdAt);
        return {
          notice: {
            kind: 'success',
            title: 'Richiesta inviata',
            message: `L'ufficio HR deve approvarla. Poi accedi con la tua email (${input.email}) e la password che hai scelto.`,
          },
        };
      });
    },

    /** Chi aspetta l'approvazione e prova ad accedere riceve un messaggio chiaro (solo con la password giusta) */
    async pendingRegistration(login: string, password: string): Promise<boolean> {
      const r = await repo.registrationRequestByEmail(db, login.trim());
      return !!r && verifyPassword(password, r.passwordHash);
    },

    /** HR: approva la registrazione: nasce l'account con la matricola nel listone del reparto */
    async approveRegistration(actor: SessionUser, id: string): Promise<ServiceResult<UserRecord>> {
      return await transaction(db, async () => {
        requireCap(actor, 'users.manage');
        requireManageableRole(actor, 'DIPENDENTE');
        const request = await repo.registrationRequestRecord(db, id);
        if (!request) throw notFound('Richiesta di registrazione');
        await repo.deleteRegistrationRequest(db, id);
        await requireUniqueContacts(request);
        const { user, employee, dept } = await createWorker(request);
        await repo.audit(db, 'registration.approved', { id, userId: user.id, employeeId: employee.id, department: dept.id }, user.createdAt, actor.id);
        return {
          result: user,
          notice: { kind: 'success', title: 'Registrazione approvata', message: `${user.displayName}: matricola ${employee.code} nel listone ${dept.id}. Ora può accedere con la sua email.` },
        };
      });
    },

    /** HR: rifiuta la registrazione (es. persona che non lavora in azienda): la richiesta viene cancellata */
    async rejectRegistration(actor: SessionUser, id: string): Promise<ServiceResult> {
      return await transaction(db, async () => {
        requireCap(actor, 'users.manage');
        requireManageableRole(actor, 'DIPENDENTE');
        const request = await repo.registrationRequestRecord(db, id);
        if (!request) throw notFound('Richiesta di registrazione');
        await repo.deleteRegistrationRequest(db, id);
        await repo.audit(db, 'registration.rejected', { id, department: request.department }, nowIso(), actor.id);
        return { notice: { kind: 'info', title: 'Registrazione rifiutata', message: `${joinName(request.firstName, request.lastName)}: richiesta cancellata.` } };
      });
    },

    /** Avvio della versione ufficiale: anche un impianto configurato prima del codice aziendale ne riceve uno */
    async ensureCompanyCode(): Promise<string> {
      return await transaction(db, async () => await companyCode());
    },

    /** HR o IT: nuovo codice aziendale (quello vecchio smette di funzionare, gli account restano) */
    async regenerateCompanyCode(actor: SessionUser): Promise<ServiceResult<string>> {
      return await transaction(db, async () => {
        requireCap(actor, 'users.manage');
        const code = newCompanyCode();
        await repo.setSetting(db, COMPANY_CODE_KEY, code);
        await repo.audit(db, 'company_code.regenerated', {}, nowIso(), actor.id);
        return { result: code, notice: { kind: 'success', title: 'Nuovo codice aziendale', message: `${code}: il codice precedente non vale più per registrarsi.` } };
      });
    },

    /**
     * Ognuno può eliminare il proprio account (richiesto da App Store e Play Store): spariscono
     * l'accesso, le sessioni e Face ID / impronta. La scheda del listone resta all'ufficio HR per gli
     * obblighi di legge del rapporto di lavoro (presenze, buste paga), come dice l'informativa privacy.
     */
    async deleteOwnAccount(actor: SessionUser, input: DeleteAccountInput): Promise<ServiceResult> {
      return await transaction(db, async () => {
        const user = await repo.user(db, actor.id);
        if (!user) throw notFound('Utente');
        if (!verifyPassword(input.password, user.passwordHash)) throw new AppError(403, 'Password errata', 'Per eliminare l’account inserisci la tua password attuale.');
        const active = (await repo.users(db)).filter((u) => u.active && u.role === user.role);
        if ((user.role === 'HR' || user.role === 'IT') && active.length <= 1)
          throw new AppError(409, `Sei l'unico account ${ROLE_LABEL[user.role]}`, `Prima crea un altro account ${ROLE_LABEL[user.role]} da "Utenti", poi elimina il tuo.`);
        await repo.deleteUser(db, user.id); // sessioni e passkey vanno via a cascata
        await repo.audit(db, 'user.self_deleted', { id: user.id, username: user.username, role: user.role, employeeId: user.employeeId }, nowIso());
        return { notice: { kind: 'success', title: 'Account eliminato', message: 'I tuoi dati di accesso sono stati cancellati.' } };
      });
    },

    /** HR: aggiunge un ruolo di sicurezza al catalogo (es. "Addetto evacuazione") */
    async addSafetyRole(actor: SessionUser, input: SafetyRoleInput): Promise<ServiceResult> {
      return await transaction(db, async () => {
        requireCap(actor, 'assignments.manage');
        const known = await repo.safetyRoles(db);
        if (known.some((r) => r.toLowerCase() === input.name.toLowerCase())) throw new AppError(409, 'Ruolo già presente', input.name);
        await repo.addSafetyRole(db, input.name);
        await repo.audit(db, 'safety_role.created', { name: input.name }, nowIso(), actor.id);
        return { notice: { kind: 'success', title: 'Ruolo aggiunto', message: `${input.name}: ora puoi affidarlo ai lavoratori.` } };
      });
    },

    /** HR: toglie un ruolo dal catalogo e da tutti i lavoratori che lo avevano */
    async removeSafetyRole(actor: SessionUser, name: string): Promise<ServiceResult> {
      return await transaction(db, async () => {
        requireCap(actor, 'assignments.manage');
        if (!(await repo.safetyRoles(db)).includes(name)) throw notFound('Ruolo');
        let n = 0;
        for (const e of await repo.employees(db)) {
          if (!e.certs.includes(name)) continue;
          await repo.upsertEmployee(db, { ...e, certs: e.certs.filter((c) => c !== name) });
          n++;
        }
        await repo.deleteSafetyRole(db, name);
        await repo.audit(db, 'safety_role.deleted', { name, employees: n }, nowIso(), actor.id);
        return { notice: { kind: 'success', title: 'Ruolo eliminato', message: n ? `${name}: tolto anche a ${n} lavoratori.` : name } };
      });
    },

    /**
     * Primo avvio della versione ufficiale: senza nessun account si crea l'account IT,
     * che configura macchine e tornelli e crea i primi account HR. Poi non si può più usare.
     */
    async setupFirstAccount(input: SetupInput): Promise<ServiceResult<UserRecord>> {
      return await transaction(db, async () => {
        if ((await repo.userCount(db)) > 0) throw new AppError(409, 'Configurazione già completata', 'Accedi con un account esistente.');
        const now = nowIso();
        const user: UserRecord = {
          id: `u-${randomUUID()}`,
          username: input.username,
          displayName: joinName(input.firstName, input.lastName),
          passwordHash: hashPassword(input.password),
          role: 'IT',
          active: true,
          createdAt: now,
          phone: input.phone,
          email: input.email,
          onboardedAt: now,
        };
        await repo.insertUser(db, user);
        await companyCode();
        await repo.audit(db, 'setup.completed', { id: user.id, username: user.username }, now, user.id);
        return {
          result: user,
          notice: { kind: 'success', title: 'Account IT creato', message: 'Ora codifica macchine e tornelli e crea il primo account HR da "Utenti".' },
        };
      });
    },

    /** IT: nuova macchina (con il totem accanto) o nuovo tornello */
    async addDevice(actor: SessionUser, input: DeviceInput): Promise<ServiceResult<Device>> {
      return await transaction(db, async () => {
        requireCap(actor, 'devices.manage');
        const device: Device = {
          id: `dev-${randomUUID()}`,
          kind: input.kind,
          code: input.code,
          name: input.name ?? '',
          department: input.kind === 'MACCHINA' ? input.department : undefined,
          totem: input.kind === 'MACCHINA' ? input.totem : undefined,
          direction: input.kind === 'TORNELLO' ? input.direction : undefined,
          active: true,
          createdAt: nowIso(),
        };
        if (device.department && !(await repo.department(db, device.department))) throw notFound('Reparto');
        await requireFreeCodes(device);
        await repo.insertDevice(db, device);
        await syncStations(device.department);
        await repo.audit(db, 'device.created', { id: device.id, kind: device.kind, code: device.code }, nowIso(), actor.id);
        return {
          result: device,
          notice: {
            kind: 'success',
            title: device.kind === 'MACCHINA' ? 'Macchina codificata' : 'Tornello codificato',
            message: device.kind === 'MACCHINA' ? `${device.code} in ${device.department}, totem ${device.totem}.` : `${device.code} · ${DIRECTION_LABEL[device.direction!]}.`,
          },
        };
      });
    },

    /** IT: modifica codice, descrizione, reparto, totem, verso o stato (attivo / fuori servizio) */
    async updateDevice(actor: SessionUser, id: string, input: DeviceUpdateInput): Promise<ServiceResult<Device>> {
      return await transaction(db, async () => {
        requireCap(actor, 'devices.manage');
        const prev = await repo.device(db, id);
        if (!prev) throw notFound('Dispositivo');
        const machine = prev.kind === 'MACCHINA';
        const next: Device = {
          ...prev,
          code: input.code ?? prev.code,
          name: input.name ?? prev.name,
          department: machine ? (input.department ?? prev.department) : undefined,
          totem: machine ? (input.totem ?? prev.totem) : undefined,
          direction: machine ? undefined : (input.direction ?? prev.direction),
          active: input.active ?? prev.active,
        };
        if (next.department && !(await repo.department(db, next.department))) throw notFound('Reparto');
        await requireFreeCodes(next);
        await repo.updateDevice(db, next);
        await syncStations(prev.department);
        if (next.department !== prev.department) await syncStations(next.department);
        await repo.audit(db, 'device.updated', { id, code: next.code }, nowIso(), actor.id);
        return { result: next, notice: { kind: 'success', title: 'Dispositivo aggiornato', message: next.active ? next.code : `${next.code} · fuori servizio` } };
      });
    },

    /** IT: elimina un dispositivo dall'elenco */
    async removeDevice(actor: SessionUser, id: string): Promise<ServiceResult> {
      return await transaction(db, async () => {
        requireCap(actor, 'devices.manage');
        const prev = await repo.device(db, id);
        if (!prev) throw notFound('Dispositivo');
        await repo.deleteDevice(db, id);
        await syncStations(prev.department);
        await repo.audit(db, 'device.deleted', { id, code: prev.code }, nowIso(), actor.id);
        return { notice: { kind: 'success', title: 'Dispositivo eliminato', message: prev.code } };
      });
    },

    /** HR: nuova mansione nel catalogo, con la mansione che la gestisce */
    async addJobRole(actor: SessionUser, input: JobRoleInput): Promise<ServiceResult> {
      return await transaction(db, async () => {
        requireCap(actor, 'assignments.manage');
        const roles = await repo.jobRoles(db);
        if (roles.some((r) => r.name.toLowerCase() === input.name.toLowerCase())) throw new AppError(409, 'Mansione già presente', input.name);
        if (input.manager && !roles.some((r) => r.name === input.manager)) throw notFound('Mansione responsabile');
        await repo.addJobRole(db, input.name, input.manager);
        await repo.audit(db, 'job_role.created', { ...input }, nowIso(), actor.id);
        return { notice: { kind: 'success', title: 'Mansione aggiunta', message: input.manager ? `${input.name}, gestita da ${input.manager}.` : `${input.name}, gestita dall'HR.` } };
      });
    },

    /** HR: cambia chi gestisce la mansione (senza giri: A non può gestire chi gestisce A) */
    async setJobRoleManager(actor: SessionUser, name: string, input: JobRoleManagerInput): Promise<ServiceResult> {
      return await transaction(db, async () => {
        requireCap(actor, 'assignments.manage');
        const roles = await repo.jobRoles(db);
        if (!roles.some((r) => r.name === name)) throw notFound('Mansione');
        const manager = input.manager ?? undefined;
        if (manager && !roles.some((r) => r.name === manager)) throw notFound('Mansione responsabile');
        if (manager && createsCycle(roles, name, manager))
          throw new AppError(409, 'Gerarchia non valida', `${manager} dipende già da ${name}: scegli un responsabile più in alto.`);
        await repo.setJobRoleManager(db, name, manager);
        await repo.audit(db, 'job_role.manager', { name, manager: manager ?? null }, nowIso(), actor.id);
        return { notice: { kind: 'success', title: 'Gerarchia aggiornata', message: manager ? `${name} → gestita da ${manager}.` : `${name} → gestita dall'HR.` } };
      });
    },

    /** HR: elimina una mansione dal catalogo (chi ne dipendeva passa al suo responsabile; i lavoratori la mantengono) */
    async removeJobRole(actor: SessionUser, name: string): Promise<ServiceResult> {
      return await transaction(db, async () => {
        requireCap(actor, 'assignments.manage');
        const role = (await repo.jobRoles(db)).find((r) => r.name === name);
        if (!role) throw notFound('Mansione');
        await repo.deleteJobRole(db, name, role.manager);
        await repo.audit(db, 'job_role.deleted', { name }, nowIso(), actor.id);
        return { notice: { kind: 'success', title: 'Mansione eliminata', message: name } };
      });
    },

    /** HR: mansioni previste nel reparto (proposte quando si affida una mansione) */
    async setDepartmentRoles(actor: SessionUser, department: string, input: DepartmentRolesInput): Promise<ServiceResult> {
      return await transaction(db, async () => {
        requireCap(actor, 'assignments.manage');
        const dept = await repo.department(db, department);
        if (!dept) throw notFound('Reparto');
        await repo.setDepartmentRoles(db, dept.id, input.roles);
        await repo.audit(db, 'department.roles', { id: dept.id, roles: input.roles }, nowIso(), actor.id);
        return { notice: { kind: 'success', title: 'Mansioni aggiornate', message: `${dept.id}: ${input.roles.length} mansioni.` } };
      });
    },

    /** HR: elimina un account (es. dimissioni); per un dipendente, a scelta, anche dal listone */
    async deleteUser(actor: SessionUser, id: string, input: DeleteUserInput): Promise<ServiceResult> {
      return await transaction(db, async () => {
        requireCap(actor, 'users.manage');
        const user = await repo.user(db, id);
        if (!user) throw notFound('Utente');
        requireManageableRole(actor, user.role);
        if (user.id === actor.id) throw new AppError(409, 'Non puoi eliminare il tuo account');
        if (user.role === 'HR' && (await repo.users(db)).filter((u) => u.role === 'HR' && u.active).length <= 1)
          throw new AppError(409, "Serve almeno un account HR attivo");
        await repo.deleteUser(db, id); // sessioni e passkey vanno via a cascata
        let roster = '';
        if (input.removeFromRoster && user.employeeId) {
          const e = await repo.employee(db, user.employeeId);
          if (e) {
            await repo.deleteEmployee(db, e.id);
            roster = ` ${e.name} (${e.code}) tolto dal listone ${e.department}.`;
          }
        }
        await repo.audit(db, 'user.deleted', { id, username: user.username, role: user.role, removeFromRoster: !!input.removeFromRoster }, nowIso(), actor.id);
        return { notice: { kind: 'success', title: 'Account eliminato', message: `${user.displayName} · ${user.username}.${roster}` } };
      });
    },

    // ------------------------------------------------------------------ accesso biometrico
    async biometricRegisterOptions(actor: SessionUser): Promise<BiometricRegisterOptions> {
      return {
        challenge: challenges.issue(clock().getTime(), actor.id),
        rpName: 'WorkShift Pro',
        user: { id: toB64url(new TextEncoder().encode(actor.id)), name: actor.username, displayName: actor.displayName },
        excludeCredentials: (await repo.biometricCredentials(db, actor.id)).map((c) => c.id),
      };
    },

    async registerBiometric(actor: SessionUser, input: BiometricRegisterInput, host: string): Promise<ServiceResult<BiometricDevice>> {
      return await transaction(db, async () => {
        const challenge = bio(() => challenges.take(input.clientDataJSON, clock().getTime(), actor.id));
        const { publicKey, signCount } = bio(() => verifyRegistration(input, { challenge, host }));
        if (await repo.biometricCredential(db, input.id)) throw new AppError(409, 'Dispositivo già registrato');
        const label = input.label || 'Dispositivo';
        await repo.insertBiometricCredential(db, { id: input.id, userId: actor.id, publicKey, signCount, label, createdAt: nowIso() });
        await repo.audit(db, 'biometric.registered', { label }, nowIso(), actor.id);
        return {
          result: { id: input.id, label, createdAt: nowIso() },
          notice: { kind: 'success', title: 'Accesso biometrico attivato', message: `Dal prossimo accesso su ${label} basta Face ID o l'impronta.` },
        };
      });
    },

    async biometricDevices(actor: SessionUser): Promise<BiometricDevice[]> {
      return (await repo.biometricCredentials(db, actor.id)).map(({ id, label, createdAt, lastUsedAt }) => ({ id, label, createdAt, lastUsedAt }));
    },

    async removeBiometric(actor: SessionUser): Promise<ServiceResult> {
      return await transaction(db, async () => {
        await repo.deleteBiometricCredentials(db, actor.id);
        await repo.audit(db, 'biometric.removed', {}, nowIso(), actor.id);
        return { notice: { kind: 'info', title: 'Accesso biometrico disattivato', message: 'Accederai di nuovo con nome utente e password.' } };
      });
    },

    async biometricLoginOptions(): Promise<{ challenge: string }> {
      return { challenge: challenges.issue(clock().getTime()) };
    },

    /** Verifica la firma della passkey: restituisce l'utente a cui aprire la sessione */
    async loginBiometric(input: BiometricLoginInput, host: string): Promise<UserRecord> {
      return await transaction(db, async () => {
        const challenge = bio(() => challenges.take(input.clientDataJSON, clock().getTime()), 401);
        const cred = await repo.biometricCredential(db, input.id);
        if (!cred) throw new AppError(401, 'Dispositivo non riconosciuto', 'Accedi con la password e riattiva Face ID / impronta.');
        const user = await repo.user(db, cred.userId);
        if (!user || !user.active) throw new AppError(401, 'Account non attivo');
        const { signCount } = bio(() => verifyAssertion(input, cred.publicKey, cred.signCount, { challenge, host }), 401);
        await repo.touchBiometricCredential(db, cred.id, signCount, nowIso());
        await repo.audit(db, 'auth.login', { username: user.username, via: 'biometric' }, nowIso(), user.id);
        return user;
      });
    },

    async changeOwnPassword(actor: SessionUser, input: ChangePasswordInput): Promise<ServiceResult> {
      return await transaction(db, async () => {
        const user = await repo.user(db, actor.id);
        if (!user || !verifyPassword(input.currentPassword, user.passwordHash))
          throw new AppError(400, 'Password attuale errata');
        if (input.currentPassword === input.newPassword) throw new AppError(400, 'La nuova password deve essere diversa da quella attuale');
        await repo.setUserPassword(db, user.id, hashPassword(input.newPassword));
        await repo.audit(db, 'user.password_changed', { id: user.id }, nowIso(), actor.id);
        return { notice: { kind: 'success', title: 'Password aggiornata' } };
      });
    },
  };
}

export type Services = ReturnType<typeof createServices>;
