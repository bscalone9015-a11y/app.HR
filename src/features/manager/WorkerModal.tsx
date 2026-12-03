import { useEffect, useState } from 'react';
import { CERTIFICATIONS } from '../../domain/constants';
import { DEPARTMENT_IDS, EMPLOYEE_STATUSES, type Department, type DepartmentId, type Employee, type EmployeeStatus } from '../../domain/types';
import { can, type SessionUser } from '../../domain/permissions';
import { useApp, type EmployeeInput } from '../../store/appStore';
import { Button, cx, Field, inputCls, Modal } from '../../components/ui/primitives';

const blank = (dept: Department, nextCode: string): EmployeeInput => ({
  code: nextCode,
  name: '',
  department: dept.id,
  role: dept.roles[0] ?? '',
  station: dept.stations[0] ?? '',
  certs: [],
  status: 'In Servizio',
  monthlyHours: 168,
  sicknessHours: 0,
  otherAbsenceHours: 0,
  overtimeHours: 0,
  balances: { vacationHours: 160, rolHours: 72, law104Hours: 0 },
});

export function WorkerModal({ open, onClose, department, editing, user }: {
  open: boolean;
  onClose: () => void;
  department: Department;
  editing: Employee | null;
  user: SessionUser;
}) {
  // dati paga e spostamenti tra reparti sono di competenza HR
  const payrollEditable = can(user, 'payroll.edit');
  const anyDepartment = can(user, 'departments.all');
  const upsert = useApp((s) => s.upsertEmployee);
  const employees = useApp((s) => s.employees);
  const departments = useApp((s) => s.departments);
  const [form, setForm] = useState<EmployeeInput>(() => blank(department, ''));

  useEffect(() => {
    if (!open) return;
    if (editing) setForm({ ...editing, certs: [...editing.certs] });
    else {
      const max = employees.reduce((m, e) => Math.max(m, Number(e.code.replace(/\D/g, '')) || 0), 89000);
      setForm(blank(department, `EMP-${max + 1}`));
    }
  }, [open, editing, department, employees]);

  const dept = departments.find((d) => d.id === form.department) ?? department;
  const set = <K extends keyof EmployeeInput>(k: K, v: EmployeeInput[K]) => setForm((f) => ({ ...f, [k]: v }));
  const toggleCert = (c: string) => set('certs', form.certs.includes(c) ? form.certs.filter((x) => x !== c) : [...form.certs, c]);

  const [busy, setBusy] = useState(false);
  const save = async () => {
    if (busy) return;
    setBusy(true);
    const ok = await upsert(form);
    setBusy(false);
    if (ok) onClose();
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={editing ? `Modifica ${editing.name}` : 'Nuovo lavoratore'}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>Annulla</Button>
          <Button onClick={save} disabled={busy} data-testid="save-worker">{busy ? 'Salvataggio…' : 'Salva'}</Button>
        </>
      }
    >
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Field label="Nome e cognome">{(id) => <input id={id} name="name" className={inputCls} value={form.name} onChange={(e) => set('name', e.target.value)} />}</Field>
        <Field label="Matricola">{(id) => <input id={id} name="code" className={`${inputCls} font-mono`} value={form.code} onChange={(e) => set('code', e.target.value)} />}</Field>
        <Field label="Reparto">
          {(id) => (
            <select id={id} className={inputCls} disabled={!anyDepartment} value={form.department} onChange={(e) => {
              const d = departments.find((x) => x.id === e.target.value);
              setForm((f) => ({ ...f, department: e.target.value as DepartmentId, role: d?.roles[0] ?? f.role, station: d?.stations[0] ?? f.station }));
            }}>
              {(anyDepartment ? DEPARTMENT_IDS : [department.id]).map((d) => <option key={d}>{d}</option>)}
            </select>
          )}
        </Field>
        <Field label="Stato operativo">
          {(id) => (
            <select id={id} name="status" className={inputCls} value={form.status} onChange={(e) => set('status', e.target.value as EmployeeStatus)}>
              {EMPLOYEE_STATUSES.map((s) => <option key={s}>{s}</option>)}
            </select>
          )}
        </Field>
        <Field label="Mansione">
          {(id) => (
            <>
              <input id={id} list="roles-list" className={inputCls} value={form.role} onChange={(e) => set('role', e.target.value)} />
              <datalist id="roles-list">{dept.roles.map((r) => <option key={r} value={r} />)}</datalist>
            </>
          )}
        </Field>
        <Field label="Postazione / Totem">
          {(id) => (
            <>
              <input id={id} list="stations-list" className={`${inputCls} font-mono`} value={form.station} onChange={(e) => set('station', e.target.value.toUpperCase())} />
              <datalist id="stations-list">{dept.stations.map((r) => <option key={r} value={r} />)}</datalist>
            </>
          )}
        </Field>
        {payrollEditable && (
          <>
        <Field label="Ore contrattuali / mese">{(id) => <input id={id} type="number" min={0} className={inputCls} value={form.monthlyHours} onChange={(e) => set('monthlyHours', Math.max(0, Number(e.target.value)))} />}</Field>
        <Field label="Ore malattia">{(id) => <input id={id} type="number" min={0} className={inputCls} value={form.sicknessHours} onChange={(e) => set('sicknessHours', Math.max(0, Number(e.target.value)))} />}</Field>
          </>
        )}
      </div>
      {!payrollEditable && <p className="text-xs text-slate-500">Ore contrattuali, malattia, saldi e straordinari sono gestiti da HR.</p>}
      <div>
        <p className="mb-1.5 text-xs font-medium text-slate-600">Abilitazioni / certificazioni</p>
        <div className="flex flex-wrap gap-1.5">
          {CERTIFICATIONS.map((c) => {
            const on = form.certs.includes(c);
            return (
              <button key={c} type="button" aria-pressed={on} onClick={() => toggleCert(c)} className={cx('rounded-full px-2.5 py-1 text-xs ring-1 ring-inset transition', on ? 'bg-sky-600 text-white ring-sky-600' : 'bg-white text-slate-600 ring-slate-300 hover:bg-slate-50 dark:bg-slate-800 dark:text-slate-300 dark:ring-slate-700')}>
                {on ? '✓ ' : ''}{c}
              </button>
            );
          })}
        </div>
      </div>
    </Modal>
  );
}
