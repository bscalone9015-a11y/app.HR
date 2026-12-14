import { describe, expect, it } from 'vitest';
import { createsCycle, JOB_ROLE_CATALOG, jobRoleOptions, managedEmployees, managerChain, roleManages, subordinateRoles } from './hierarchy';
import type { Employee } from './types';

describe('gerarchia delle mansioni', () => {
  it('risale la catena dei responsabili fino al Manager di Plant', () => {
    expect(managerChain(JOB_ROLE_CATALOG, 'Manutentore')).toEqual(['Responsabile Manutenzione', 'Manager di Plant']);
    expect(managerChain(JOB_ROLE_CATALOG, 'Lavoratore addetto alle Presse HF+Taglio')).toEqual(['Caporeparto Presse HF+Taglio', 'Responsabile Produzione', 'Manager di Plant']);
    expect(managerChain(JOB_ROLE_CATALOG, 'Manager di Plant')).toEqual([]);
  });

  it('il Manager di Plant gestisce tutte le altre mansioni', () => {
    expect(subordinateRoles(JOB_ROLE_CATALOG, 'Manager di Plant').size).toBe(JOB_ROLE_CATALOG.length - 1);
    expect([...subordinateRoles(JOB_ROLE_CATALOG, 'Responsabile Manutenzione')]).toEqual(['Manutentore']);
    expect(roleManages(JOB_ROLE_CATALOG, 'Manutentore', 'Responsabile Manutenzione')).toBe(false);
    expect(roleManages(JOB_ROLE_CATALOG, undefined, 'Manutentore')).toBe(false);
  });

  it('riconosce i giri e non si blocca su dati circolari', () => {
    expect(createsCycle(JOB_ROLE_CATALOG, 'Manager di Plant', 'Manutentore')).toBe(true);
    expect(createsCycle(JOB_ROLE_CATALOG, 'Manutentore', 'Manager di Plant')).toBe(false);
    expect(createsCycle(JOB_ROLE_CATALOG, 'Manutentore', 'Manutentore')).toBe(true);
    const loop = [{ name: 'A', manager: 'B' }, { name: 'B', manager: 'A' }];
    expect(managerChain(loop, 'A')).toEqual(['B']);
  });

  it('trova i lavoratori della squadra e le opzioni della tendina', () => {
    const emp = (id: string, role: string) => ({ id, role }) as Employee;
    const staff = [emp('a', 'Responsabile Manutenzione'), emp('b', 'Manutentore'), emp('c', 'Impiegato Ufficio')];
    expect(managedEmployees(JOB_ROLE_CATALOG, staff, 'a').map((e) => e.id)).toEqual(['b']);
    expect(managedEmployees(JOB_ROLE_CATALOG, staff, 'b')).toEqual([]);
    expect(managedEmployees(JOB_ROLE_CATALOG, staff, undefined)).toEqual([]);
    const options = jobRoleOptions(JOB_ROLE_CATALOG, ['Saldatore TIG', 'Manutentore'], 'Saldatore TIG');
    expect(options).toHaveLength(19);
    expect(options[0]).toBe('Caporeparto Presse HF+Taglio');
  });
});
