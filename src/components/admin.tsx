"use client";
import { useState, type FormEvent, type ReactNode } from "react";
import { Building2, Pencil, Plus, Trash2, UserRoundPlus } from "lucide-react";
import { emptyFilter, type StaffData, type UsersData, type Workspace } from "@/lib/contracts";
import { canManageStaff, roleLabels, roles, todayIn, displayDate, type AccountRow, type Centre, type Schedule, type Staff, type Team } from "@/lib/domain";
import { tracker, useFilterQuery, useResource } from "./client";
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

const deletionCopy = {
  centre: ["centre", "This permanently removes the centre and its unused teams. Assigned staff, holidays, manager access or staffing rules must be resolved first."],
  team: ["team", "This permanently removes the team. Assigned staff, manager access and staffing rules must be resolved first."],
  staff: ["staff assignment", "This permanently removes the assignment and unlinks its user account. Assignments with leave history can be deactivated instead."],
  user: ["account", "This permanently removes the login and its permissions. Any linked staff record stays in the directory. Accounts with recorded activity can be disabled instead."],
  holiday: ["holiday", "This permanently removes the holiday. Working-day totals and schedules that used this date may change."],
  rule: ["staffing rule", "This permanently removes the team’s custom thresholds and restores the default staffing warnings."],
  category: ["category", "This permanently removes the category. Categories used in leave records can be deactivated instead."],
} as const;

export type Removal = { kind: keyof typeof deletionCopy; id: string; name: string };

export function RemoveButton({ name, onClick }: { name: string; onClick: () => void }) {
  return <Button variant="ghost" className="remove-action" aria-label={"Delete " + name} onClick={onClick}><Trash2 size={15} /> Delete</Button>;
}

export function RemoveDialog({ record, onClose, onSaved }: { record: Removal; onClose: () => void; onSaved: (message: string) => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [label, description] = deletionCopy[record.kind];
  async function remove() {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await tracker("management-delete", { kind: record.kind, id: record.id });
      onSaved(record.name + " deleted.");
    } catch (error) { setError((error as Error).message); }
    finally { setBusy(false); }
  }
  return <Modal title={"Delete " + label + "?"} description={record.name} onClose={() => { if (!busy) onClose(); }}>
    <p>{description}</p>
    <ErrorMessage message={error} />
    <div className="modal-actions">
      <Button onClick={onClose} disabled={busy}>Cancel</Button>
      <Button variant="danger" onClick={remove} disabled={busy}>{busy ? "Deleting…" : "Delete " + label}</Button>
    </div>
  </Modal>;
}

function StatePill({ active, on = "Active", off = "Inactive" }: { active: boolean; on?: string; off?: string }) {
  return <span className={"state-pill" + (active ? " active" : "")}>{active ? on : off}</span>;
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

export function StaffPage({ workspace, revision, onCentre, onAssign, onEdit, onRemove, onSaved }: {
  workspace: Workspace; revision: number; onCentre?: () => void; onAssign?: (item?: Staff) => void; onEdit: (item: Staff) => void;
  onRemove?: (record: Removal) => void; onSaved: (message: string) => void;
}) {
  const [filter, setFilter] = useState(emptyFilter);
  const [status, setStatus] = useState("all");
  const [view, setView] = useState<"staff" | "locations">("staff");
  const query = useFilterQuery(filter);
  const result = useResource<StaffData>(view === "staff" ? "/api/tracker/staff?" + query + "&status=" + status : null, revision);
  const data = result?.data;
  return <>
    {onCentre && <nav aria-label="Staff Management sections" className="settings-tabs">
      <Button variant={view === "staff" ? "primary" : "ghost"} aria-pressed={view === "staff"} onClick={() => setView("staff")}>Staff assignments</Button>
      <Button variant={view === "locations" ? "primary" : "ghost"} aria-pressed={view === "locations"} onClick={() => setView("locations")}>Centres and teams</Button>
    </nav>}
    {view === "locations" ? <Locations workspace={workspace} onSaved={onSaved} /> : <>
    <Filters workspace={workspace} value={filter} onChange={setFilter} staffOnly
      extra={<InputField label="Staff status"><select value={status} onChange={event => { setStatus(event.target.value); setFilter({ ...filter, page: 1 }); }}>
        <option value="all">All staff</option><option value="active">Active</option><option value="inactive">Inactive</option>
      </select></InputField>}
      onReset={() => setStatus("all")} />
    <section className="panel"><div className="panel-heading management-heading">
      <div><h2>Staff directory</h2><p>{data?.total ?? "—"} staff records</p></div>
      <div className="row-actions">
        {onCentre && <Button onClick={onCentre}><Building2 size={17} /> Add Centre</Button>}
        {onAssign && <Button variant="primary" onClick={() => onAssign()}><UserRoundPlus size={17} /> Assign User</Button>}
      </div></div>
      <ErrorMessage message={result?.error ?? ""} />
      {!result && <p className="loading" role="status">Loading staff…</p>}
      {data && !data.staff.length && <Empty>{filter.page === 1 ? "No staff assignments match these filters." : "No assignments on this page."}</Empty>}
      {data && data.staff.length > 0 && <div className="table-scroll"><table className="data-table management-table">
        <thead><tr>{["Staff member", "Centre and team", "Staff status", "Login", "Actions"].map(label => <th key={label}>{label}</th>)}</tr></thead>
        <tbody>{data.staff.map(item => <tr key={item.id}><th scope="row">{item.full_name}
          {item.email && <small>{item.email}</small>}
          {(item.staff_code || item.designation) && <small>{[item.staff_code, item.designation].filter(Boolean).join(" · ")}</small>}</th>
          <td>{item.centre}<small>{item.team}</small></td>
          <td><StatePill active={item.active} /></td><td>{item.account_status ?? "No login"}</td>
          <td><div className="row-actions"><Button variant="ghost" onClick={() => onEdit(item)}><Pencil size={14} /> Edit</Button>
            {onAssign && !item.account_status && <Button variant="ghost" onClick={() => onAssign(item)}>Link User</Button>}
            {onRemove && <RemoveButton name={item.full_name} onClick={() => onRemove({ kind: "staff", id: item.id, name: item.full_name })} />}
          </div></td></tr>)}
        </tbody></table></div>}
      {data && filter.page > 1 && !data.staff.length
        ? <div className="inline-filter"><Button onClick={() => setFilter({ ...filter, page: 1 })}>Back to first page</Button></div>
        : data && <Pager page={filter.page} total={data.total} onPage={page => setFilter({ ...filter, page })} />}
    </section>
    </>}
  </>;
}

type LocationDraft = { kind: "centre"; row?: Centre } | { kind: "team"; row?: Team; centreId: string };

export function LocationEditor({ draft, centres, onClose, onSaved }: {
  draft: LocationDraft; centres: Centre[]; onClose: () => void; onSaved: (message: string) => void;
}) {
  const { kind, row } = draft;
  const label = kind === "centre" ? "Centre" : "Team";
  return <EditForm title={(row ? "Edit " : "Add ") + label}
    description={kind === "centre" && !row ? "Each new centre starts with a General team." : "Inactive locations are kept for existing records."}
    onClose={onClose} onSaved={() => onSaved(label + (row ? " updated." : " added."))}
    confirm={fields => row?.active && !fields.has("active") ? `Deactivate ${row.name}?` : undefined}
    submit={fields => tracker(kind === "centre" && !row ? "staff-centre" : kind, {
      id: row?.id, name: inputValue(fields, "name"), active: fields.has("active"), centre_id: inputValue(fields, "centre"),
    })}>
    <InputField label={label + " name"} wide><input name="name" required maxLength={120} defaultValue={row?.name} /></InputField>
    {draft.kind === "team" && <InputField label="Centre" wide><select name="centre" required defaultValue={draft.row?.centre_id ?? draft.centreId}>
      <option value="">Select a centre</option>
      {centres.map(centre => <option key={centre.id} value={centre.id}>{centre.name}{centre.active ? "" : " (inactive)"}</option>)}
    </select></InputField>}
    {(row || kind === "team") && <label className="check-field wide"><input name="active" type="checkbox" defaultChecked={row?.active ?? true} /> Active</label>}
  </EditForm>;
}

export function Locations({ workspace, onSaved }: { workspace: Workspace; onSaved: (message: string) => void }) {
  const [draft, setDraft] = useState<LocationDraft>();
  const [removal, setRemoval] = useState<Removal>();
  const [search, setSearch] = useState("");
  const { centres, teams } = workspace;
  const query = search.trim().toLowerCase();
  const visible = centres.map(centre => ({
    centre,
    teams: teams.filter(team => team.centre_id === centre.id && (centre.name.toLowerCase().includes(query) || team.name.toLowerCase().includes(query))),
  })).filter(group => group.centre.name.toLowerCase().includes(query) || group.teams.length);
  return <>
    <section className="panel">
      <div className="panel-heading management-heading"><div><h2>Centres and teams</h2><p>{centres.length} centres · {teams.length} teams</p></div>
        <Button variant="primary" onClick={() => setDraft({ kind: "centre" })}><Building2 size={17} /> Add Centre</Button></div>
      <div className="inline-filter"><InputField label="Search centres and teams"><input type="search" value={search} onChange={event => setSearch(event.target.value)} /></InputField></div>
      {!visible.length && <Empty>{query ? "No matching centres or teams." : "No centres configured."}</Empty>}
      <div className="location-groups">
        {visible.map(({ centre, teams }) => <section className="location-group" key={centre.id} aria-label={centre.name}>
          <div className="location-heading"><div><h3>{centre.name}</h3><StatePill active={centre.active} /></div>
            <div className="row-actions">
              {centre.active && <Button onClick={() => setDraft({ kind: "team", centreId: centre.id })}><Plus size={15} /> Add Team</Button>}
              <Button variant="ghost" onClick={() => setDraft({ kind: "centre", row: centre })}><Pencil size={14} /> Edit Centre</Button>
              <RemoveButton name={centre.name} onClick={() => setRemoval({ kind: "centre", id: centre.id, name: centre.name })} />
            </div></div>
          {teams.length ? <ul className="location-teams">{teams.map(team => <li key={team.id}>
            <div><strong>{team.name}</strong> <StatePill active={team.active} /></div>
            <div className="row-actions"><Button variant="ghost" onClick={() => setDraft({ kind: "team", row: team, centreId: centre.id })}><Pencil size={14} /> Edit Team</Button>
              <RemoveButton name={centre.name + " " + team.name + " team"} onClick={() => setRemoval({ kind: "team", id: team.id, name: team.name + " · " + centre.name })} /></div>
          </li>)}</ul> : <p className="location-empty">{query ? "No matching teams." : "No teams yet."}</p>}
        </section>)}
      </div>
    </section>
    {draft && <LocationEditor draft={draft} centres={centres} onClose={() => setDraft(undefined)}
      onSaved={message => { setDraft(undefined); onSaved(message); }} />}
    {removal && <RemoveDialog record={removal} onClose={() => setRemoval(undefined)}
      onSaved={message => { setRemoval(undefined); onSaved(message); }} />}
  </>;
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

export function UsersPage({ workspace, revision, onEdit, onRemove }: {
  workspace: Workspace; revision: number; onEdit: (draft: AccountDraft) => void; onRemove: (record: Removal) => void;
}) {
  const result = useResource<UsersData>("/api/tracker/users", revision);
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("all");
  const data = result?.data;
  const accounts = data?.accounts.filter(account =>
    (status === "all" || status === (!account.active ? "disabled" : account.pending ? "pending" : "active")) &&
    (account.name + " " + account.email + " " + roleLabels[account.role]).toLowerCase().includes(search.trim().toLowerCase()));
  return <section className="panel"><div className="panel-heading management-heading"><div><h2>Login accounts</h2><p>Assign users to a centre from Staff Management.</p></div>
      <Button variant="primary" disabled={!data} onClick={() => onEdit({})}><Plus size={17} /> Create Account</Button></div>
      <div className="inline-filter management-filters"><InputField label="Search accounts"><input type="search" value={search} onChange={event => setSearch(event.target.value)} placeholder="Search name, email or role" /></InputField>
        <InputField label="Account status"><select value={status} onChange={event => setStatus(event.target.value)}>
          <option value="all">All accounts</option><option value="active">Active</option><option value="pending">Password not set</option><option value="disabled">Disabled</option>
        </select></InputField></div>
      <ErrorMessage message={result?.error ?? ""} />
      {!result && <p className="loading" role="status">Loading accounts…</p>}
      {accounts && !accounts.length && <Empty>No matching accounts.</Empty>}
      {accounts && accounts.length > 0 && <div className="table-scroll"><table className="data-table management-table">
        <thead><tr>{["Account", "Staff centre", "Role", "Status", "Last login", "Actions"].map(label => <th key={label}>{label}</th>)}</tr></thead>
        <tbody>{accounts.map(account => <tr key={account.id}>
          <th scope="row">{account.name}<small>{account.email}</small></th><td>{data?.staff.find(person => person.id === account.staff_id)?.centre ?? "Unassigned"}</td>
          <td>{roleLabels[account.role]}{account.team_ids.length > 0 && <small>{workspace.teams.filter(team => account.team_ids.includes(team.id)).map(team => team.name).join(", ")}</small>}</td>
          <td><StatePill active={account.active && !account.pending} off={account.active ? "Password not set" : "Disabled"} /></td>
          <td>{account.last_login ? displayDate(todayIn(workspace.settings.timeZone, new Date(account.last_login)), workspace.settings.dateFormat) : "—"}</td>
          <td><div className="row-actions"><Button variant="ghost" onClick={() => onEdit({ account })}><Pencil size={14} /> Edit</Button>
            {account.id !== workspace.actor.id && <RemoveButton name={account.name} onClick={() => onRemove({ kind: "user", id: account.id, name: account.name })} />}</div></td>
        </tr>)}</tbody>
      </table></div>}
    </section>;
}
