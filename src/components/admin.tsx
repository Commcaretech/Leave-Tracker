"use client";
import { useState, type FormEvent, type ReactNode } from "react";
import { Pencil, Plus, UserRoundPlus } from "lucide-react";
import { emptyFilter, type StaffData, type UsersData, type Workspace } from "@/lib/contracts";
import { canManageStaff, roleLabels, roles, todayIn, displayDate, type AccountRow, type Schedule, type Staff } from "@/lib/domain";
import { filterQuery, tracker, useResource } from "./client";
import { Filters } from "./filters";
import { Button, Empty, ErrorMessage, InputField, Modal, Pager, inputValue } from "./ui";

export function EditForm({ title, description, children, onClose, onSaved, submit, confirm }: {
  title: string; description: string; children: ReactNode; onClose: () => void; onSaved: (data: unknown) => void;
  submit: (fields: FormData) => Promise<unknown>; confirm?: (fields: FormData) => string | undefined;
}) {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [pending, setPending] = useState<{ fields: FormData; message: string }>();
  async function save(fields: FormData) {
    if (busy) return;
    setBusy(true);
    setError("");
    try { onSaved(await submit(fields)); }
    catch (error) { setPending(undefined); setError((error as Error).message); }
    finally { setBusy(false); }
  }
  function handle(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const message = confirm?.(fields);
    if (message) setPending({ fields, message });
    else void save(fields);
  }
  return <Modal title={pending ? "Confirm change" : title} description={description} onClose={() => { if (!busy) onClose(); }}>
    <form className={pending ? "form-grid hidden" : "form-grid"} onSubmit={handle}>
      {children}
      <div className="wide"><ErrorMessage message={error} /></div>
      <div className="modal-actions wide"><Button type="button" onClick={onClose} disabled={busy}>Cancel</Button>
        <Button variant="primary" disabled={busy}>{busy ? "Saving…" : "Save changes"}</Button></div>
    </form>
    {pending && <><p>{pending.message}</p><div className="modal-actions">
      <Button onClick={() => setPending(undefined)} disabled={busy}>Back</Button>
      <Button variant="danger" onClick={() => save(pending.fields)} disabled={busy}>{busy ? "Saving…" : "Confirm change"}</Button>
    </div></>}
  </Modal>;
}

const weekdays = [[1, "Mon"], [2, "Tue"], [3, "Wed"], [4, "Thu"], [5, "Fri"], [6, "Sat"], [0, "Sun"]] as const;
export function WorkingHours({ schedule }: { schedule: Schedule }) {
  return <fieldset className="wide work-schedule"><legend>Working schedule</legend>
    <div className="weekday-options">{weekdays.map(([value, label]) => <label key={label}>
      <input type="checkbox" name="days" value={value} defaultChecked={schedule.days.includes(value)} />{label}
    </label>)}</div>
    <div className="form-grid"><InputField label="Work starts"><input type="time" name="workStart" required defaultValue={schedule.start} /></InputField>
      <InputField label="Work ends"><input type="time" name="workEnd" required defaultValue={schedule.end} /></InputField></div>
  </fieldset>;
}
export const readSchedule = (fields: FormData): Schedule => ({ days: fields.getAll("days").map(Number), start: inputValue(fields, "workStart"), end: inputValue(fields, "workEnd") });

export function StaffEditor({ workspace, member, onClose, onSaved }: { workspace: Workspace; member?: Staff; onClose: () => void; onSaved: (message: string) => void }) {
  const allowedTeams = workspace.teams.filter(team => (team.active || team.id === member?.team_id) && canManageStaff(workspace.actor, team.id));
  const centres = workspace.centres.filter(centre => allowedTeams.some(team => team.centre_id === centre.id));
  const [centre, setCentre] = useState(member?.centre_id ?? centres[0]?.id ?? "");
  const [custom, setCustom] = useState(!!member?.schedule);
  const teams = allowedTeams.filter(team => team.centre_id === centre);
  return <EditForm title={member ? "Edit staff profile" : "Add staff"} description="Staff can appear in schedules without a login account." onClose={onClose}
    onSaved={() => onSaved(member ? "Staff profile updated." : "Staff profile added.")}
    confirm={fields => member?.active && !fields.has("active") ? "Deactivate this staff member? Their leave history will remain available." : undefined}
    submit={fields => tracker("staff", {
      id: member?.id, full_name: inputValue(fields, "name"), staff_code: inputValue(fields, "code"), email: inputValue(fields, "email"),
      designation: inputValue(fields, "designation"), employment_start: inputValue(fields, "employment_start"),
      centre_id: centre, team_id: inputValue(fields, "team"), active: fields.has("active"), schedule: custom ? readSchedule(fields) : null,
    })}>
    <InputField label="Full name" wide><input name="name" required maxLength={120} defaultValue={member?.full_name} /></InputField>
    <InputField label="Staff ID"><input name="code" maxLength={60} defaultValue={member?.staff_code ?? ""} /></InputField>
    <InputField label="Email address"><input type="email" name="email" maxLength={254} defaultValue={member?.email ?? ""} /></InputField>
    <InputField label="Centre"><select value={centre} onChange={event => setCentre(event.target.value)} required>
      <option value="">Select a centre</option>{centres.map(item => <option value={item.id} key={item.id}>{item.name}</option>)}</select></InputField>
    <InputField label="Team"><select name="team" key={centre} defaultValue={teams.some(team => team.id === member?.team_id) ? member?.team_id : teams[0]?.id ?? ""} required>
      <option value="">Select a team</option>{teams.map(team => <option value={team.id} key={team.id}>{team.name}</option>)}</select></InputField>
    <InputField label="Job designation"><input name="designation" maxLength={120} defaultValue={member?.designation ?? ""} /></InputField>
    <InputField label="Employment start date"><input type="date" name="employment_start" defaultValue={member?.employment_start ?? ""} /></InputField>
    <label className="check-field"><input type="checkbox" name="active" defaultChecked={member?.active ?? true} /> Active staff profile</label>
    <label className="check-field"><input type="checkbox" checked={custom} onChange={event => setCustom(event.target.checked)} /> Custom working schedule</label>
    {custom && <WorkingHours schedule={member?.schedule ?? workspace.settings.schedule} />}
  </EditForm>;
}

export function StaffPage({ workspace, revision, onAdd, onEdit, onLink }: { workspace: Workspace; revision: number; onAdd: () => void; onEdit: (item: Staff) => void; onLink?: (item: Staff) => void }) {
  const [filter, setFilter] = useState(emptyFilter);
  const result = useResource<StaffData>("/api/tracker/staff?" + filterQuery(filter), revision);
  const data = result?.data;
  return <>
    <Filters workspace={workspace} value={filter} onChange={setFilter} staffOnly />
    <section className="panel"><div className="panel-heading"><div><h2>Staff directory</h2><p>{data?.total ?? "—"} profiles. Staff can appear on the leave calendar without a login.</p></div>
      <Button variant="primary" onClick={onAdd}><UserRoundPlus size={17} /> Add Staff</Button></div>
      <ErrorMessage message={result?.error ?? ""} />
      {!result && <p className="loading" role="status">Loading staff…</p>}
      {data && !data.staff.length && <Empty>No staff profiles match these filters.</Empty>}
      {data && data.staff.length > 0 && <div className="table-scroll"><table className="data-table">
        <thead><tr>{["Staff member", "Staff ID", "Email", "Centre", "Team", "Designation", "Account", "Employment", "Actions"].map(label => <th key={label}>{label}</th>)}</tr></thead>
        <tbody>{data.staff.map(item => <tr key={item.id}><th scope="row">{item.full_name}</th><td>{item.staff_code ?? "—"}</td><td>{item.email ?? "—"}</td>
          <td>{item.centre}</td><td>{item.team}</td><td>{item.designation ?? "—"}</td><td>{item.account_status ?? "No login"}</td>
          <td><span className={"state-pill " + (item.active ? "active" : "")}>{item.active ? "Active" : "Inactive"}</span></td>
          <td><div className="row-actions"><Button variant="ghost" onClick={() => onEdit(item)}><Pencil size={14} /> Edit</Button>
            {onLink && !item.account_status && <Button variant="ghost" onClick={() => onLink(item)}>Create login</Button>}</div></td></tr>)}
        </tbody></table></div>}
      {data && <Pager page={filter.page} total={data.total} onPage={page => setFilter({ ...filter, page })} />}
    </section>
  </>;
}

type AccountDraft = { account?: AccountRow; member?: Staff };
export function UserEditor({ workspace, people, draft, onClose, onSaved }: {
  workspace: Workspace; people: UsersData["staff"]; draft: AccountDraft; onClose: () => void; onSaved: (message: string) => void;
}) {
  const { account, member } = draft;
  const [role, setRole] = useState<AccountRow["role"]>(account?.role ?? "staff");
  return <EditForm title={account ? "Edit account" : "Create account"}
    description={account ? "Link a staff profile to give the account access to that person’s My Leave." : "Enter a login email. The user can set their password from the sign-in page."} onClose={onClose}
    onSaved={() => onSaved(account ? "Account updated." : "Account created. The user can set their password from sign-in.")}
    confirm={fields => account?.active && !fields.has("active") ? "Disable this account and revoke its active sessions?" :
      account?.role === "admin" && role !== "admin" ? "Remove administrator access from this account?" : undefined}
    submit={fields => tracker("user", {
      id: account?.id, name: inputValue(fields, "name"), email: inputValue(fields, "email"), role,
      staff_id: inputValue(fields, "staff"), active: fields.has("active"), team_ids: fields.getAll("teams"),
    })}>
    <InputField label="Login email" wide><input name="email" type="email" defaultValue={account?.email ?? member?.email ?? ""} maxLength={254} required /></InputField>
    <InputField label="Account name (optional)" wide><input name="name" defaultValue={account?.name ?? member?.full_name} maxLength={120} /></InputField>
    <InputField label="Linked staff profile"><select name="staff" defaultValue={account?.staff_id ?? member?.id ?? ""}>
      <option value="">No linked profile</option>{people.map(person => <option key={person.id} value={person.id}>{person.full_name} · {person.team}{person.active ? "" : " (inactive)"}</option>)}</select></InputField>
    <InputField label="Role"><select value={role} onChange={event => setRole(event.target.value as AccountRow["role"])}>
      {roles.map(item => <option value={item} key={item}>{roleLabels[item]}</option>)}</select></InputField>
    {role === "manager" && <fieldset className="wide work-schedule"><legend>Managed teams</legend><div className="teams-picker">
      {workspace.teams.map(team => <label key={team.id} className="check-field"><input type="checkbox" name="teams" value={team.id}
        defaultChecked={account?.team_ids.includes(team.id)} /> {workspace.centres.find(centre => centre.id === team.centre_id)?.name} · {team.name}</label>)}</div></fieldset>}
    <label className="check-field wide"><input type="checkbox" name="active" defaultChecked={account?.active ?? true} /> Account enabled</label>
  </EditForm>;
}

export function UsersPage({ workspace, revision, onEdit }: { workspace: Workspace; revision: number; onEdit: (draft: AccountDraft) => void }) {
  const result = useResource<UsersData>("/api/tracker/users", revision);
  const [search, setSearch] = useState("");
  const data = result?.data;
  const accounts = data?.accounts.filter(account => (account.name + " " + account.email + " " + roleLabels[account.role]).toLowerCase().includes(search.trim().toLowerCase()));
  return <section className="panel"><div className="panel-heading"><div><h2>Login accounts</h2><p>Link a staff profile so the user can see and manage their own leave, as allowed by their role.</p></div>
      <Button variant="primary" disabled={!data} onClick={() => onEdit({})}><Plus size={17} /> Create Account</Button></div>
      <div className="inline-filter"><InputField label="Search accounts"><input type="search" value={search} onChange={event => setSearch(event.target.value)} placeholder="Search name, email or role" /></InputField></div>
      <ErrorMessage message={result?.error ?? ""} />
      {!result && <p className="loading" role="status">Loading accounts…</p>}
      {accounts && !accounts.length && <Empty>No matching accounts.</Empty>}
      {accounts && accounts.length > 0 && <div className="table-scroll"><table className="data-table">
        <thead><tr>{["Name", "Email", "Linked staff", "Role", "Assigned teams", "Status", "Last login", "Actions"].map(label => <th key={label}>{label}</th>)}</tr></thead>
        <tbody>{accounts.map(account => <tr key={account.id}>
          <th scope="row">{account.name}</th><td>{account.email}</td><td>{data?.staff.find(person => person.id === account.staff_id)?.full_name ?? "—"}</td>
          <td>{roleLabels[account.role]}</td><td>{workspace.teams.filter(team => account.team_ids.includes(team.id)).map(team => team.name).join(", ") || "—"}</td>
          <td>{!account.active ? "Disabled" : account.pending ? "Password not set" : "Active"}</td>
          <td>{account.last_login ? displayDate(todayIn(workspace.settings.timeZone, new Date(account.last_login)), workspace.settings.dateFormat) : "—"}</td>
          <td><Button variant="ghost" onClick={() => onEdit({ account })}>Edit</Button></td>
        </tr>)}</tbody>
      </table></div>}
    </section>;
}
