import { useState, type FormEvent } from 'react';
import { api } from '../../api/client';
import { Badge, Button, Card, cx, EmptyState, inputCls } from '../../components/ui/primitives';
import { JOB_ROLE_PENDING } from '../../domain/constants';
import { subordinateRoles, type JobRole } from '../../domain/hierarchy';
import type { SessionUser } from '../../domain/permissions';
import type { Department, Employee } from '../../domain/types';
import { useApp } from '../../store/appStore';
import { WorkerModal } from './WorkerModal';

/**
 * Solo HR: affida mansioni (es. "Capo reparto presse HF+taglio") e ruoli di sicurezza
 * (antincendio, primo soccorso, carrellista…) e gestisce i due elenchi. I nuovi lavoratori
 * registrati dall'app arrivano qui con la mansione "da assegnare".
 */
export function AssignmentsPanel({ department, user }: { department: Department; user: SessionUser }) {
  const employees = useApp((s) => s.employees);
  const safetyRoles = useApp((s) => s.safetyRoles);
  const run = useApp((s) => s.run);
  const [editing, setEditing] = useState<Employee | null>(null);
  const [newRole, setNewRole] = useState('');
  const [newJob, setNewJob] = useState('');
  const [newJobManager, setNewJobManager] = useState('');
  const jobRoles = useApp((s) => s.jobRoles);

  const team = employees.filter((e) => e.department === department.id).sort((a, b) => a.name.localeCompare(b.name));
  const pending = team.filter((e) => e.role === JOB_ROLE_PENDING);
  const holders = (role: string) => employees.filter((e) => e.certs.includes(role)).length;

  const addSafetyRole = async (e: FormEvent) => {
    e.preventDefault();
    if (newRole.trim().length < 2) return;
    if (await run(() => api.addSafetyRole({ name: newRole.trim() }))) setNewRole('');
  };
  const removeSafetyRole = (name: string) => {
    const n = holders(name);
    if (window.confirm(`Eliminare il ruolo "${name}"?${n ? ` Verrà tolto anche a ${n} lavoratori.` : ''}`)) void run(() => api.removeSafetyRole(name));
  };
  const addJob = async (e: FormEvent) => {
    e.preventDefault();
    const name = newJob.trim();
    if (!name) return;
    if (await run(() => api.addJobRole({ name, manager: newJobManager || undefined }))) setNewJob('');
  };
  const removeJob = (name: string) => {
    if (window.confirm(`Eliminare la mansione "${name}"? Le mansioni che gestiva passano al suo responsabile; i lavoratori la mantengono.`)) void run(() => api.removeJobRole(name));
  };
  const setManager = (name: string, manager: string) => void run(() => api.setJobRoleManager(name, { manager: manager || null }));
  /** Mansioni in ordine di gerarchia: ogni responsabile seguito da chi gestisce */
  const tree: { role: JobRole; depth: number }[] = [];
  const visit = (manager: string | undefined, depth: number) => {
    const children = jobRoles.filter((x) => (manager === undefined ? !x.manager || !jobRoles.some((y) => y.name === x.manager) : x.manager === manager));
    for (const r of children) {
      if (tree.some((t) => t.role.name === r.name)) continue;
      tree.push({ role: r, depth });
      visit(r.name, depth + 1);
    }
  };
  visit(undefined, 0);
  const workersWith = (role: string) => employees.filter((e) => e.role === role).length;

  return (
    <div className="space-y-4" data-testid="assignments">
      <Card
        title="Da assegnare"
        subtitle={`Nuovi lavoratori di ${department.id} in attesa di mansione e ruoli`}
        actions={<Badge tone={pending.length ? 'amber' : 'green'}>{pending.length}</Badge>}
      >
        {pending.length ? (
          <ul className="divide-y divide-slate-100 dark:divide-slate-800" data-testid="pending-workers">
            {pending.map((e) => (
              <li key={e.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium">{e.name}</p>
                  <p className="text-xs text-slate-500"><span className="font-mono">{e.code}</span>{e.email ? ` · ${e.email}` : ''}</p>
                </div>
                <Button size="sm" onClick={() => setEditing(e)} data-testid={`assign-${e.id}`}>Assegna</Button>
              </li>
            ))}
          </ul>
        ) : (
          <EmptyState>Tutti i lavoratori del reparto hanno una mansione.</EmptyState>
        )}
      </Card>

      <Card title="Lavoratori del reparto" subtitle="Tocca un lavoratore per affidargli mansione e ruoli">
        <ul className="divide-y divide-slate-100 dark:divide-slate-800" data-testid="assignment-list">
          {team.map((e) => (
            <li key={e.id}>
              <button type="button" onClick={() => setEditing(e)} className="flex w-full flex-wrap items-center justify-between gap-2 py-2 text-left hover:bg-slate-50 dark:hover:bg-slate-800/50">
                <span className="min-w-0">
                  <span className="block truncate text-sm font-medium">{e.name}</span>
                  <span className={cx('block text-xs', e.role === JOB_ROLE_PENDING ? 'text-amber-700 dark:text-amber-400' : 'text-slate-500')}>{e.role}</span>
                </span>
                <span className="flex flex-wrap justify-end gap-1">
                  {e.certs.map((c) => <Badge key={c} tone="blue">{c}</Badge>)}
                </span>
              </button>
            </li>
          ))}
        </ul>
      </Card>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Card title="Mansioni e gerarchia" subtitle="Chi gestisce i permessi di chi · l'HR li gestisce tutti" className="lg:col-span-2">
          <ul className="mb-4 divide-y divide-slate-100 dark:divide-slate-800" data-testid="job-roles">
            {tree.map(({ role, depth }) => {
              // responsabile: qualsiasi mansione che non dipenda già da questa (niente giri)
              const below = subordinateRoles(jobRoles, role.name);
              const choices = jobRoles.filter((x) => x.name !== role.name && !below.has(x.name));
              return (
                <li key={role.name} className="flex flex-wrap items-center gap-2 py-2" style={{ paddingLeft: `${Math.min(depth, 4) * 1}rem` }}>
                  <span className="min-w-0 flex-1 text-sm">
                    {depth > 0 && <span aria-hidden className="mr-1 text-slate-400">↳</span>}
                    <span className="font-medium">{role.name}</span>
                    <span className="ml-1 text-xs text-slate-500">· {workersWith(role.name)}</span>
                  </span>
                  <select aria-label={`Chi gestisce ${role.name}`} className={cx(inputCls, 'w-auto max-w-[14rem] py-1 text-xs')} value={role.manager ?? ''} onChange={(e) => setManager(role.name, e.target.value)}>
                    <option value="">Solo HR</option>
                    {choices.map((x) => <option key={x.name} value={x.name}>gestita da {x.name}</option>)}
                  </select>
                  <button type="button" aria-label={`Elimina la mansione ${role.name}`} onClick={() => removeJob(role.name)} className="rounded-full px-2 text-slate-500 hover:bg-slate-100 hover:text-rose-600 dark:hover:bg-slate-800">×</button>
                </li>
              );
            })}
          </ul>
          <form onSubmit={addJob} className="flex flex-wrap gap-2">
            <input aria-label="Nuova mansione" name="new-job-role" className={cx(inputCls, 'min-w-0 flex-1')} placeholder="es. Caporeparto Verniciatura" value={newJob} onChange={(e) => setNewJob(e.target.value)} maxLength={120} />
            <select aria-label="Chi gestisce la nuova mansione" className={cx(inputCls, 'w-auto max-w-[14rem]')} value={newJobManager} onChange={(e) => setNewJobManager(e.target.value)}>
              <option value="">Gestita solo da HR</option>
              {jobRoles.map((x) => <option key={x.name} value={x.name}>gestita da {x.name}</option>)}
            </select>
            <Button type="submit" disabled={!newJob.trim()} data-testid="add-job-role">Aggiungi</Button>
          </form>
        </Card>

        <Card title="Ruoli di sicurezza" subtitle="Validi per tutti i reparti · tra parentesi chi li ha">
          <ul className="mb-3 flex flex-wrap gap-1.5" data-testid="safety-roles">
            {safetyRoles.map((r) => (
              <li key={r} className="inline-flex items-center gap-1 rounded-full bg-sky-50 py-1 pl-3 pr-1 text-xs text-sky-800 dark:bg-sky-900/30 dark:text-sky-200">
                {r} ({holders(r)})
                <button type="button" aria-label={`Elimina il ruolo ${r}`} onClick={() => removeSafetyRole(r)} className="rounded-full px-1.5 text-sky-600 hover:bg-sky-100 hover:text-rose-600 dark:hover:bg-sky-800">×</button>
              </li>
            ))}
          </ul>
          <form onSubmit={addSafetyRole} className="flex gap-2">
            <input aria-label="Nuovo ruolo di sicurezza" name="new-safety-role" className={cx(inputCls, 'min-w-0 flex-1')} placeholder="es. Addetto evacuazione" value={newRole} onChange={(e) => setNewRole(e.target.value)} maxLength={60} />
            <Button type="submit" disabled={newRole.trim().length < 2} data-testid="add-safety-role">Aggiungi</Button>
          </form>
        </Card>
      </div>

      <WorkerModal open={!!editing} onClose={() => setEditing(null)} department={department} editing={editing} user={user} />
    </div>
  );
}
