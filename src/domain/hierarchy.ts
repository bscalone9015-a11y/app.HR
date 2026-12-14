// ---------------------------------------------------------------------------
// Gerarchia delle mansioni: ogni mansione può avere un responsabile (un'altra mansione).
// Chi ha una mansione gestisce i permessi di tutte quelle che stanno sotto (dirette e indirette):
// es. Manutentore → Responsabile Manutenzione → Manager di Plant. L'HR gestisce tutti.
// Funzioni pure, usate dal server (che le impone) e dal client (che mostra la squadra).
// ---------------------------------------------------------------------------
import type { Employee } from './types';

export interface JobRole {
  name: string;
  /** Mansione responsabile (assente = risponde solo all'HR) */
  manager?: string;
}

/** Elenco iniziale delle mansioni e di chi le gestisce (modificabile dall'HR) */
export const JOB_ROLE_CATALOG: readonly JobRole[] = [
  { name: 'Caporeparto Presse HF+Taglio', manager: 'Responsabile Produzione' },
  { name: 'Caporeparto Laser Cut+Shot', manager: 'Responsabile Produzione' },
  { name: 'Caporeparto Welding Machine', manager: 'Responsabile Produzione' },
  { name: 'Caporeparto Qualità', manager: 'Manager di Qualità' },
  { name: 'Responsabile Manutenzione', manager: 'Manager di Plant' },
  { name: 'Responsabile Produzione', manager: 'Manager di Plant' },
  { name: 'Programmatore Produzione', manager: 'Responsabile Produzione' },
  { name: 'Manager di Qualità', manager: 'Manager di Plant' },
  { name: 'Manager di Plant' },
  { name: 'Manager di Progetto', manager: 'Manager di Plant' },
  { name: 'Manager di Logistica', manager: 'Manager di Plant' },
  { name: 'Manutentore', manager: 'Responsabile Manutenzione' },
  { name: 'Lavoratore addetto alle Presse HF+Taglio', manager: 'Caporeparto Presse HF+Taglio' },
  { name: 'Lavoratore addetto Laser Cut+Shot', manager: 'Caporeparto Laser Cut+Shot' },
  { name: 'Lavoratore addetto Welding Machine', manager: 'Caporeparto Welding Machine' },
  { name: 'Impiegato Ufficio', manager: 'Manager di Plant' },
  { name: 'Carrellista/magazziniere', manager: 'Manager di Logistica' },
  { name: 'Carrellista di linea produttiva', manager: 'Responsabile Produzione' },
];

/** Mansioni sopra a questa, dalla più vicina (responsabile diretto) alla più alta */
export function managerChain(roles: readonly JobRole[], role: string): string[] {
  const byName = new Map(roles.map((r) => [r.name, r]));
  const chain: string[] = [];
  let next = byName.get(role)?.manager;
  while (next && !chain.includes(next) && next !== role) {
    chain.push(next);
    next = byName.get(next)?.manager;
  }
  return chain;
}

/** Mansioni gestite da questa (dirette e indirette) */
export function subordinateRoles(roles: readonly JobRole[], role: string): Set<string> {
  return new Set(roles.filter((r) => r.name !== role && managerChain(roles, r.name).includes(role)).map((r) => r.name));
}

/** Impostare questo responsabile creerebbe un giro (A gestisce B che gestisce A)? */
export const createsCycle = (roles: readonly JobRole[], role: string, manager: string): boolean =>
  manager === role || managerChain(roles, manager).includes(role);

/** La mansione del responsabile sta sopra quella del lavoratore? */
export const roleManages = (roles: readonly JobRole[], managerRole: string | undefined, role: string): boolean =>
  !!managerRole && managerChain(roles, role).includes(managerRole);

/** Lavoratori gestiti, secondo la gerarchia delle mansioni, da chi ha la scheda indicata */
export function managedEmployees(roles: readonly JobRole[], employees: readonly Employee[], managerId: string | undefined): Employee[] {
  const manager = managerId ? employees.find((e) => e.id === managerId) : undefined;
  if (!manager) return [];
  const below = subordinateRoles(roles, manager.role);
  return employees.filter((e) => e.id !== manager.id && below.has(e.role));
}

/** Opzioni della tendina mansioni: catalogo, poi quelle del reparto, poi l'attuale (senza doppioni) */
export const jobRoleOptions = (catalog: readonly JobRole[], departmentRoles: readonly string[] = [], current?: string): string[] =>
  [...new Set([...catalog.map((r) => r.name), ...departmentRoles, ...(current ? [current] : [])])];
