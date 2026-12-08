"use client";
import { useState, type FormEvent, type ReactNode } from "react";
import { Building2, Pencil, Plus, UserRoundPlus } from "lucide-react";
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

export function StaffEditor({ workspace, member, onClose, onSaved }: { workspace: Workspace; member: Staff; onClose: () => void; onSaved: (message: string) => void }) {
  const allowedTeams = workspace.teams.filter(team => (team.active || team.id === member?.team_id) && canManageStaff(workspace.actor, team.id));
  const centres = workspace.centres.filter(centre => allowedTeams.some(team => team.centre_id === centre.id));
  const [centre, setCentre] = useState(member?.centre_id ?? centres[0]?.id ?? "");
  const [custom, setCustom] = useState(!!member?.schedule);
  const teams = allowedTeams.filter(team => team.centre_id === centre);
  return <EditForm title="Edit staff assignment" description={member.account_status
    ? "Change the centre, team or working schedule. Change the account name and login email in User Management."
    : "Update this existing staff record and its placement on the schedule."} onClose={onClose}
    onSaved={() => onSaved("Staff assignment updated.")}
    confirm={fields => member?.active && !fields.has("active") ? "Deactivate this staff member? Their leave history will remain available." : undefined}
    submit={fields => tracker("staff", {
      id: member?.id, full_name: inputValue(fields, "name"), staff_code: inputValue(fields, "code"), email: inputValue(fields, "email"),
      designation: inputValue(fields, "designation"), employment_start: inputValue(fields, "employment_start"),
      centre_id: centre, team_id: inputValue(fields, "team"), active: fields.has("active"), schedule: custom ? readSchedule(fields) : null,
    })}>
    <InputField label="Full name" wide><input name="name" required maxLength={120} defaultValue={member.full_name} readOnly={!!member.account_status} /></InputField>
    <InputField label="Staff ID"><input name="code" maxLength={60} defaultValue={member?.staff_code ?? ""} /></InputField>
    <InputField label="Email address"><input type="email" name="email" maxLength={254} defaultValue={member.email ?? ""} readOnly={!!member.account_status} /></InputField>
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

export function StaffPage({ workspace, revision, onCentre, onAssign, onEdit }: {
  workspace: Workspace; revision: number; onCentre?: () => void; onAssign?: (item?: Staff) => void; onEdit: (item: Staff) => void;
}) {
  const [filter, setFilter] = useState(emptyFilter);
  const result = useResource<StaffData>("/api/tracker/staff?" + filterQuery(filter), revision);
  const data = result?.data;
  return <>
    <Filters workspace={workspace} value={filter} onChange={setFilter} staffOnly />
    <section className="panel"><div className="panel-heading">
      <div><h2>Staff directory</h2><p>{data?.total ?? "—"} staff records</p></div>
      <div className="row-actions">
        {onCentre && <Button onClick={onCentre}><Building2 size={17} /> Add Centre</Button>}
        {onAssign && <Button variant="primary" onClick={() => onAssign()}><UserRoundPlus size={17} /> Assign User</Button>}
      </div></div>
      <ErrorMessage message={result?.error ?? ""} />
      {!result && <p className="loading" role="status">Loading staff…</p>}
      {data && !data.staff.length && <Empty>No staff profiles match these filters.</Empty>}
      {data && data.staff.length > 0 && <div className="table-scroll"><table className="data-table">
        <thead><tr>{["Staff member", "Staff ID", "Email", "Centre", "Team", "Designation", "Account", "Employment", "Actions"].map(label => <th key={label}>{label}</th>)}</tr></thead>
        <tbody>{data.staff.map(item => <tr key={item.id}><th scope="row">{item.full_name}</th><td>{item.staff_code ?? "—"}</td><td>{item.email ?? "—"}</td>
          <td>{item.centre}</td><td>{item.team}</td><td>{item.designation ?? "—"}</td><td>{item.account_status ?? "No login"}</td>
          <td><span className={"state-pill " + (item.active ? "active" : "")}>{item.active ? "Active" : "Inactive"}</span></td>
          <td><div className="row-actions"><Button variant="ghost" onClick={() => onEdit(item)}><Pencil size={14} /> Edit</Button>
            {onAssign && !item.account_status && <Button variant="ghost" onClick={() => onAssign(item)}>Link User</Button>}</div></td></tr>)}
        </tbody></table></div>}
      {data && <Pager page={filter.page} total={data.total} onPage={page => setFilter({ ...filter, page })} />}
    </section>
  </>;
}

export function StaffCentreEditor({ onClose, onSaved }: { onClose: () => void; onSaved: (message: string) => void }) {
  return <EditForm title="Add Centre" description="Each new centre starts with a General team." onClose={onClose}
    submit={fields => tracker("staff-centre", { name: inputValue(fields, "name") })}
    onSaved={() => onSaved("Centre added.")}>
    <InputField label="Centre name" wide><input name="name" required maxLength={120} /></InputField>
  </EditForm>;
}

export function StaffAssignmentEditor({ workspace, accounts, member, onClose, onSaved }: {
  workspace: Workspace; accounts: AccountRow[]; member?: Staff; onClose: () => void; onSaved: (message: string) => void;
}) {
  const [centre, setCentre] = useState("");
  const available = accounts.filter(account => account.active && !account.staff_id);
  const centres = workspace.centres.filter(item => item.active && workspace.teams.some(team => team.active && team.centre_id === item.id));
  const teams = workspace.teams.filter(team => team.active && team.centre_id === centre);
  const title = member ? "Link User" : "Assign User";
  if (!available.length || (!member && !centres.length)) {
    return <Modal title={title} description="" onClose={onClose}>
      <p>{!available.length ? "There are no enabled, unassigned accounts. Add a user in User Management first." : "Add a centre with an active team before assigning a user."}</p>
      <div className="modal-actions"><Button onClick={onClose}>Close</Button></div>
    </Modal>;
  }
  return <EditForm title={title} description={member
    ? `Link an existing login to ${member.full_name} at ${member.centre} and keep the existing leave records.`
    : "Choose a user from User Management and assign them to a centre and team."} onClose={onClose}
    submit={fields => {
      const user_id = inputValue(fields, "user");
      return tracker("staff-assign", member ? { user_id, staff_id: member.id } : { user_id, centre_id: centre, team_id: inputValue(fields, "team") });
    }}
    onSaved={() => onSaved(member ? "User linked to the existing staff record." : "User assigned to the centre.")}>
    <InputField label="User account" wide><select name="user" required defaultValue="">
      <option value="">Select a user</option>
      {available.map(account => <option key={account.id} value={account.id}>{account.name} · {account.email}</option>)}
    </select></InputField>
    {!member && <>
      <InputField label="Centre"><select required value={centre} onChange={event => setCentre(event.target.value)}>
        <option value="">Select a centre</option>{centres.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
      </select></InputField>
      <InputField label="Team"><select name="team" required key={centre} defaultValue={teams.length === 1 ? teams[0].id : ""}>
        <option value="">Select a team</option>{teams.map(team => <option key={team.id} value={team.id}>{team.name}</option>)}
      </select></InputField>
    </>}
  </EditForm>;
}

type AccountDraft = { account?: AccountRow };
export function UserEditor({ workspace, account, onClose, onSaved }: {
  workspace: Workspace; account?: AccountRow; onClose: () => void; onSaved: (message: string) => void;
}) {
  const [role, setRole] = useState<AccountRow["role"]>(account?.role ?? "staff");
  return <EditForm title={account ? "Edit account" : "Create account"}
    description={account ? "Manage login details and permissions. Set the person’s centre in Staff Management." : "Enter a login email. The user can set their password from the sign-in page."} onClose={onClose}
    onSaved={() => onSaved(account ? "Account updated." : "Account created. The user can set their password from sign-in.")}
    confirm={fields => account?.active && !fields.has("active") ? "Disable this account and revoke its active sessions?" :
      account?.role === "admin" && role !== "admin" ? "Remove administrator access from this account?" : undefined}
    submit={fields => tracker("user", {
      id: account?.id, name: inputValue(fields, "name"), email: inputValue(fields, "email"), role,
      active: fields.has("active"), team_ids: fields.getAll("teams"),
    })}>
    <InputField label="Login email" wide><input name="email" type="email" defaultValue={account?.email ?? ""} maxLength={254} required /></InputField>
    <InputField label="Account name (optional)" wide><input name="name" defaultValue={account?.name} maxLength={120} /></InputField>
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
  return <section className="panel"><div className="panel-heading"><div><h2>Login accounts</h2><p>Assign users to a centre from Staff Management.</p></div>
      <Button variant="primary" disabled={!data} onClick={() => onEdit({})}><Plus size={17} /> Create Account</Button></div>
      <div className="inline-filter"><InputField label="Search accounts"><input type="search" value={search} onChange={event => setSearch(event.target.value)} placeholder="Search name, email or role" /></InputField></div>
      <ErrorMessage message={result?.error ?? ""} />
      {!result && <p className="loading" role="status">Loading accounts…</p>}
      {accounts && !accounts.length && <Empty>No matching accounts.</Empty>}
      {accounts && accounts.length > 0 && <div className="table-scroll"><table className="data-table">
        <thead><tr>{["Name", "Email", "Staff centre", "Role", "Managed teams", "Status", "Last login", "Actions"].map(label => <th key={label}>{label}</th>)}</tr></thead>
        <tbody>{accounts.map(account => <tr key={account.id}>
          <th scope="row">{account.name}</th><td>{account.email}</td><td>{data?.staff.find(person => person.id === account.staff_id)?.centre ?? "Unassigned"}</td>
          <td>{roleLabels[account.role]}</td><td>{workspace.teams.filter(team => account.team_ids.includes(team.id)).map(team => team.name).join(", ") || "—"}</td>
          <td>{!account.active ? "Disabled" : account.pending ? "Password not set" : "Active"}</td>
          <td>{account.last_login ? displayDate(todayIn(workspace.settings.timeZone, new Date(account.last_login)), workspace.settings.dateFormat) : "—"}</td>
          <td><Button variant="ghost" onClick={() => onEdit({ account })}>Edit</Button></td>
        </tr>)}</tbody>
      </table></div>}
    </section>;
}
