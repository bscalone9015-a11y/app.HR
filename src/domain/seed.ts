// Dati demo generati relativamente alla data odierna (deterministici per una data).
import { addDays, weekDayOf } from '../lib/dates';
import { SHIFTS } from './constants';
import type {
  AttendanceRecord,
  Department,
  DepartmentId,
  Employee,
  Justification,
  LeaveRequest,
  ShiftCode,
  WeekPlan,
} from './types';
import { WEEK_DAYS } from './types';

/** Operatori per reparto nei dati demo (la soglia del 10% si calcola su questi) */
const OPERATORS: Record<DepartmentId, number> = {
  'PRESSE HF+TAGLIO': 20,
  'LASER CUTTING+ SHOT BLASTING': 15,
  "QUALITA'": 10,
  MANUTENZIONE: 8,
  'WELDING LINE': 18,
  OFFICE: 12,
};

export const SEED_DEPARTMENTS: Department[] = [
  {
    id: 'PRESSE HF+TAGLIO',
    lead: 'Marco Bianchi',
    roles: ['Operatore Pressa HF', 'Operatore Pressa Taglio', 'Attrezzista Stampi', 'Capoturno Presse'],
    stations: ['PRESSA-HF-01', 'PRESSA-HF-02', 'PRESSA-HF-03', 'PRESSA-HF-04', 'TAGLIO-01', 'TAGLIO-02'],
  },
  {
    id: 'LASER CUTTING+ SHOT BLASTING',
    lead: 'Giulia Ferri',
    roles: ['Operatore Laser CNC', 'Addetto Granigliatura', 'Programmatore CNC'],
    stations: ['LINEA-CNC-02', 'LINEA-CNC-04', 'LASER-FIBER-01', 'GRANIGLIATRICE-01'],
  },
  {
    id: "QUALITA'",
    lead: 'Paolo Greco',
    roles: ['Ispettore Qualità', 'Metrologo', 'Tecnico Controllo Qualità'],
    stations: ['LAB-METROLOGIA', 'CMM-01', 'BANCO-CQ-01'],
  },
  {
    id: 'MANUTENZIONE',
    lead: 'Luca Rinaldi',
    roles: ['Manutentore Elettrico', 'Manutentore Meccanico', 'Tecnico PLC'],
    stations: ['OFFICINA-MANUT', 'TOTEM-MANUT-01'],
  },
  {
    id: 'WELDING LINE',
    lead: 'Andrea Conti',
    roles: ['Saldatore MIG/MAG', 'Operatore Robot Saldatura', 'Saldatore TIG'],
    stations: ['ISOLA-WELD-01', 'ISOLA-WELD-02', 'ROBOT-WELD-03', 'LINEA-WELD-04'],
  },
  {
    id: 'OFFICE',
    lead: 'Francesca Romano',
    roles: ['Impiegata Amministrativa', 'Addetto Paghe HR', 'Pianificatore Produzione', 'Buyer'],
    stations: ['UFFICIO-AMM', 'UFFICIO-HR', 'UFFICIO-PIANIF'],
  },
];

type SeedEmp = [code: string, name: string, dept: DepartmentId, role: string, station: string, certs: string[]];

const SEED_EMPLOYEES: SeedEmp[] = [
  ['EMP-89421', 'Alessandro Rossi', 'PRESSE HF+TAGLIO', 'Operatore Pressa HF', 'PRESSA-HF-04', ['Antincendio', 'Carrellista']],
  ['EMP-89422', 'Sara Esposito', 'PRESSE HF+TAGLIO', 'Operatore Pressa Taglio', 'TAGLIO-01', ['Primo Soccorso']],
  ['EMP-89423', 'Davide Colombo', 'PRESSE HF+TAGLIO', 'Attrezzista Stampi', 'PRESSA-HF-02', ['Carrellista', 'Gruista']],
  ['EMP-89424', 'Chiara Ricci', 'PRESSE HF+TAGLIO', 'Capoturno Presse', 'PRESSA-HF-01', ['Preposto', 'Antincendio']],
  ['EMP-89425', 'Matteo Marino', 'PRESSE HF+TAGLIO', 'Operatore Pressa HF', 'PRESSA-HF-03', []],
  ['EMP-89431', 'Federica Gallo', 'LASER CUTTING+ SHOT BLASTING', 'Operatore Laser CNC', 'LINEA-CNC-04', ['Antincendio']],
  ['EMP-89432', 'Simone Costa', 'LASER CUTTING+ SHOT BLASTING', 'Addetto Granigliatura', 'GRANIGLIATRICE-01', ['Carrellista']],
  ['EMP-89433', 'Elena Fontana', 'LASER CUTTING+ SHOT BLASTING', 'Programmatore CNC', 'LASER-FIBER-01', ['Primo Soccorso']],
  ['EMP-89434', 'Roberto Moretti', 'LASER CUTTING+ SHOT BLASTING', 'Operatore Laser CNC', 'LINEA-CNC-02', []],
  ['EMP-89441', 'Valentina Barbieri', "QUALITA'", 'Ispettore Qualità', 'BANCO-CQ-01', ['Primo Soccorso']],
  ['EMP-89442', 'Giorgio Lombardi', "QUALITA'", 'Metrologo', 'LAB-METROLOGIA', ['Antincendio']],
  ['EMP-89443', 'Martina Caruso', "QUALITA'", 'Tecnico Controllo Qualità', 'CMM-01', []],
  ['EMP-89451', 'Stefano De Luca', 'MANUTENZIONE', 'Manutentore Elettrico', 'OFFICINA-MANUT', ['PES/PAV', 'Lavori Quota']],
  ['EMP-89452', 'Fabio Mancini', 'MANUTENZIONE', 'Manutentore Meccanico', 'TOTEM-MANUT-01', ['Lavori Quota', 'Carrellista']],
  ['EMP-89453', 'Ilaria Santoro', 'MANUTENZIONE', 'Tecnico PLC', 'OFFICINA-MANUT', ['PES/PAV']],
  ['EMP-89461', 'Nicola Ferrara', 'WELDING LINE', 'Saldatore MIG/MAG', 'ISOLA-WELD-01', ['Saldatore EN 9606', 'Antincendio']],
  ['EMP-89462', 'Paola Russo', 'WELDING LINE', 'Operatore Robot Saldatura', 'ROBOT-WELD-03', ['Primo Soccorso']],
  ['EMP-89463', 'Antonio Galli', 'WELDING LINE', 'Saldatore TIG', 'ISOLA-WELD-02', ['Saldatore EN 9606']],
  ['EMP-89464', 'Laura Testa', 'WELDING LINE', 'Saldatore MIG/MAG', 'LINEA-WELD-04', ['Carrellista']],
  ['EMP-89471', 'Giovanni Leone', 'OFFICE', 'Addetto Paghe HR', 'UFFICIO-HR', ['RLS', 'Primo Soccorso']],
  ['EMP-89472', 'Anna Longo', 'OFFICE', 'Impiegata Amministrativa', 'UFFICIO-AMM', ['Antincendio']],
  ['EMP-89473', 'Riccardo Serra', 'OFFICE', 'Pianificatore Produzione', 'UFFICIO-PIANIF', []],
];

const FIRST = ['Luca', 'Giulia', 'Marco', 'Francesca', 'Andrea', 'Sofia', 'Lorenzo', 'Aurora', 'Gabriele', 'Alice', 'Tommaso', 'Ginevra', 'Riccardo', 'Beatrice', 'Edoardo', 'Emma', 'Pietro', 'Greta', 'Filippo', 'Noemi', 'Daniele', 'Camilla', 'Emanuele', 'Marta', 'Samuele'];
const LAST = ['Bruno', 'Rizzo', 'Gentile', 'Lombardo', 'Martini', 'Bellini', 'Pellegrini', 'Palumbo', 'Sanna', 'Farina', 'Rinaldi', 'Monti', 'Cattaneo', 'Morelli', 'Amato', 'Silvestri', 'Mazza', 'Testa', 'Grassi', 'Parisi', 'Villa', 'Conte', 'Ferraro', 'Fabbri', 'Marchetti', 'Caputo', 'Messina', 'Orlando', 'Benedetti', 'Vitale', 'Valentini', 'Coppola', 'Donati', 'Bianco', 'Pagano'];

/** Completa ogni reparto fino al numero di operatori previsto, con nomi e matricole deterministici */
const fullRoster = (): SeedEmp[] => {
  const out = [...SEED_EMPLOYEES];
  let n = 0;
  SEED_DEPARTMENTS.forEach((d, di) => {
    const have = out.filter((e) => e[2] === d.id).length;
    for (let k = have; k < OPERATORS[d.id]; k++, n++) {
      const name = `${FIRST[(n * 7) % FIRST.length]} ${LAST[(n * 11 + di) % LAST.length]}`;
      const code = `EMP-9${di + 1}${String(k + 1).padStart(3, '0')}`;
      out.push([code, name, d.id, d.roles[k % d.roles.length] ?? 'Operatore', d.stations[k % d.stations.length] ?? '', []]);
    }
  });
  return out;
};

// semplice PRNG deterministico per avere dati stabili
const rng = (seed: number) => () => {
  seed = (seed * 9301 + 49297) % 233280;
  return seed / 233280;
};

export interface SeedData {
  departments: Department[];
  employees: Employee[];
  requests: LeaveRequest[];
  justifications: Justification[];
  attendance: Record<string, AttendanceRecord>;
  shifts: Record<string, WeekPlan>;
}

const rotation: ShiftCode[] = ['M', 'P', 'N'];

export const buildSeed = (today: string): SeedData => {
  const rand = rng(42);
  const employees: Employee[] = fullRoster().map(([code, name, department, role, station, certs], i) => ({
    id: code.toLowerCase(),
    code,
    name,
    department,
    role,
    station,
    certs,
    status: 'In Servizio',
    monthlyHours: 168,
    sicknessHours: Math.round(rand() * 3) * 8,
    otherAbsenceHours: Math.round(rand() * 2) * 4,
    overtimeHours: Math.round(rand() * 8),
    balances: {
      vacationHours: 80 + Math.round(rand() * 8) * 8,
      rolHours: 24 + Math.round(rand() * 4) * 8,
      law104Hours: i % 5 === 1 ? 24 : 0,
    },
  }));

  const emp = (code: string): Employee => {
    const e = employees.find((x) => x.code === code);
    if (!e) throw new Error(`seed: ${code} mancante`);
    return e;
  };

  // Stati operativi iniziali: una malattia in Qualità (1 operatore su 10 = 10%)
  emp('EMP-89443').status = 'Malattia';
  emp('EMP-89443').sicknessHours += 16;

  // Turni settimanali
  const shifts: Record<string, WeekPlan> = {};
  employees.forEach((e, i) => {
    const plan: WeekPlan = {};
    const prod = e.department !== 'OFFICE' && e.department !== "QUALITA'";
    const base = e.code === 'EMP-89421' ? 'M' : (rotation[i % 3] as ShiftCode);
    WEEK_DAYS.forEach((d) => {
      plan[d] = d === 'Sab' || d === 'Dom' ? 'R' : prod ? base : 'G';
    });
    if (e.department === 'MANUTENZIONE' && i % 2 === 0) plan.Sab = 'M';
    shifts[e.id] = plan;
  });

  // Presenze ultimi giorni (doppio check tornello + totem)
  const attendance: Record<string, AttendanceRecord> = {};
  for (let back = 6; back >= 0; back--) {
    const date = addDays(today, -back);
    const wd = weekDayOf(date);
    employees.forEach((e, i) => {
      const code = shifts[e.id]?.[wd];
      const def = code ? SHIFTS[code] : undefined;
      if (!def?.working || !def.start || !def.end || code === 'N') return;
      if (e.status === 'Malattia' && back <= 2) return;
      const isToday = back === 0;
      if (isToday && e.code === 'EMP-89421') return; // il lavoratore demo timbra dall'app
      const [sh, sm] = def.start.split(':').map(Number);
      const inMin = (sh ?? 8) * 60 + (sm ?? 0) - 5 - Math.floor(rand() * 10);
      const [eh, em] = def.end.split(':').map(Number);
      const late = (i + back) % 5 === 0 && back > 0 ? 60 + Math.floor(rand() * 4) * 30 : Math.floor(rand() * 10);
      const outMin = (eh ?? 17) * 60 + (em ?? 0) + late;
      const fmt = (m: number) => `${String(Math.floor(m / 60) % 24).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
      const startedAlready = isToday && def.start <= '08:00';
      if (isToday && !startedAlready) return;
      attendance[`${e.id}|${date}`] = {
        employeeId: e.id,
        date,
        turnstileIn: fmt(inMin),
        totemIn: i % 7 === 3 && isToday ? undefined : fmt(inMin + 6 + Math.floor(rand() * 5)),
        totemStation: e.station,
        turnstileOut: isToday ? undefined : fmt(outMin),
      };
    });
  }

  // Anomalie demo: mancata uscita del lavoratore demo + mancato ingresso al tornello
  const lastWorking = (() => {
    for (let back = 1; back <= 7; back++) {
      const d = addDays(today, -back);
      const wd = weekDayOf(d);
      if (wd !== 'Sab' && wd !== 'Dom') return d;
    }
    return addDays(today, -1);
  })();
  const demoKey = `emp-89421|${lastWorking}`;
  attendance[demoKey] = { employeeId: 'emp-89421', date: lastWorking, turnstileIn: '05:52', totemIn: '05:58', totemStation: 'PRESSA-HF-04' };
  const wKey = `emp-89462|${lastWorking}`;
  attendance[wKey] = { employeeId: 'emp-89462', date: lastWorking, totemIn: '13:58', totemStation: 'ROBOT-WELD-03', turnstileOut: '22:04' };
  // Ritardo demo in Presse: ingresso al tornello 22 minuti dopo l'inizio turno (da giustificare)
  {
    const id = 'emp-89425';
    const code = shifts[id]?.[weekDayOf(lastWorking)];
    const def = code ? SHIFTS[code] : undefined;
    if (def?.working && def.start && code !== 'N') {
      const [h, m] = def.start.split(':').map(Number);
      const t = (h ?? 6) * 60 + (m ?? 0) + 22;
      const hhmm = (x: number) => `${String(Math.floor(x / 60)).padStart(2, '0')}:${String(x % 60).padStart(2, '0')}`;
      const prev = attendance[`${id}|${lastWorking}`];
      attendance[`${id}|${lastWorking}`] = { employeeId: id, date: lastWorking, turnstileIn: hhmm(t), totemIn: hhmm(t + 5), totemStation: prev?.totemStation ?? 'PRESSA-HF-03', turnstileOut: prev?.turnstileOut ?? def.end };
    }
  }
  // Straordinario garantito in Laser (turno M 06–14, uscita 15:30)
  attendance[`emp-89432|${lastWorking}`] = { employeeId: 'emp-89432', date: lastWorking, turnstileIn: '05:51', totemIn: '05:57', totemStation: 'GRANIGLIATRICE-01', turnstileOut: '15:30' };

  const now = new Date().toISOString();
  /** n-esimo giorno lavorativo a partire da oggi (0 = oggi o il primo successivo) */
  const workday = (n: number) => {
    let d = today;
    let seen = -1;
    for (;;) {
      const wd = weekDayOf(d);
      if (wd !== 'Sab' && wd !== 'Dom' && ++seen === n) return d;
      d = addDays(d, 1);
    }
  };
  const pressFiller = employees.find((e) => e.department === 'PRESSE HF+TAGLIO' && e.code.startsWith('EMP-9'));
  const requests: LeaveRequest[] = [
    {
      id: 'req-seed-0',
      employeeId: 'emp-89443',
      department: "QUALITA'",
      type: 'Malattia',
      startDate: addDays(today, -1),
      endDate: workday(3),
      notes: 'Certificato INPS n. 2026-118734',
      status: 'Approvato',
      createdAt: now,
      decidedAt: now,
      hours: 0,
    },
    ...(pressFiller
      ? [
          {
            id: 'req-seed-7',
            employeeId: pressFiller.id,
            department: 'PRESSE HF+TAGLIO' as const,
            type: 'Ferie' as const,
            startDate: workday(5),
            endDate: workday(7),
            notes: 'Ferie programmate',
            status: 'Approvato' as const,
            createdAt: now,
            decidedAt: now,
            hours: 24,
          },
        ]
      : []),
    {
      id: 'req-seed-1',
      employeeId: 'emp-89422',
      department: 'PRESSE HF+TAGLIO',
      type: 'Ferie',
      startDate: workday(5),
      endDate: workday(9),
      notes: 'Ferie programmate',
      status: 'In attesa',
      createdAt: now,
      hours: 0,
    },
    {
      id: 'req-seed-2',
      employeeId: 'emp-89431',
      department: 'LASER CUTTING+ SHOT BLASTING',
      type: 'Legge 104/92',
      startDate: workday(2),
      endDate: workday(2),
      notes: 'Prot. INPS 2026/0045',
      status: 'Approvato',
      createdAt: now,
      decidedAt: now,
      hours: 8,
    },
    {
      id: 'req-seed-3',
      employeeId: 'emp-89461',
      department: 'WELDING LINE',
      type: 'Donazione Sangue',
      startDate: workday(4),
      endDate: workday(4),
      notes: 'AVIS',
      status: 'In attesa',
      createdAt: now,
      hours: 0,
    },
    {
      id: 'req-seed-4',
      employeeId: 'emp-89472',
      department: 'OFFICE',
      type: 'Congedo Parentale',
      startDate: addDays(today, -20),
      endDate: addDays(today, -16),
      notes: '',
      status: 'Approvato',
      createdAt: now,
      decidedAt: now,
      hours: 40,
    },
    {
      id: 'req-seed-5',
      employeeId: 'emp-89421',
      department: 'PRESSE HF+TAGLIO',
      type: 'Permesso ROL',
      startDate: addDays(today, -10),
      endDate: addDays(today, -10),
      notes: 'Visita medica',
      status: 'Approvato',
      createdAt: now,
      decidedAt: now,
      hours: 8,
    },
    {
      id: 'req-seed-6',
      employeeId: 'emp-89452',
      department: 'MANUTENZIONE',
      type: 'Permesso Studio',
      startDate: addDays(today, -30),
      endDate: addDays(today, -30),
      notes: '150 ore',
      status: 'Rifiutato',
      reason: 'Fermo impianto programmato',
      createdAt: now,
      decidedAt: now,
      hours: 0,
    },
  ];

  return { departments: SEED_DEPARTMENTS.map((d) => ({ ...d })), employees, requests, justifications: [], attendance, shifts };
};
