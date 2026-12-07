"use client";
import Link from "next/link";
import { useState, type ReactNode } from "react";
import { Pencil, Plus } from "lucide-react";
import type { SettingsData, Workspace } from "@/lib/contracts";
import { classifications, classificationLabels, displayDate, type Category, type Centre, type Holiday, type Rule, type Team } from "@/lib/domain";
import { EditForm, WorkingHours, readSchedule } from "./admin";
import { tracker, useResource } from "./client";
import { Button, CategoryBadge, Empty, ErrorMessage, InputField, Pager, inputValue } from "./ui";

const tabs = ["Organisation", "Calendar", "Leave categories", "Staffing rules", "Security"] as const;
type Tab = typeof tabs[number];
type Editor =
  | { kind: "organisation" | "calendar" | "security" }
  | { kind: "centre"; row?: Centre }
  | { kind: "team"; row?: Team }
  | { kind: "category"; row?: Category }
  | { kind: "holiday"; row?: Holiday }
  | { kind: "rule"; row?: Rule };

function Section({ title, action, children }: { title: string; action?: ReactNode; children: ReactNode }) {
  return <section className="panel settings-panel"><div className="panel-heading"><h2>{title}</h2>{action}</div>{children}</section>;
}
function Rows({ children }: { children: ReactNode }) { return <div className="settings-rows">{children}</div>; }
function Row({ label, children, edit }: { label: ReactNode; children: ReactNode; edit?: () => void }) {
  return <div className="setting-row"><strong>{label}</strong><span>{children}</span>
    {edit && <Button variant="ghost" onClick={edit}><Pencil size={15} /> Edit</Button>}</div>;
}
function Add({ label, onClick }: { label: string; onClick: () => void }) {
  return <Button onClick={onClick}><Plus size={16} /> {label}</Button>;
}

export function SettingsPage({ workspace, revision, onSaved }: { workspace: Workspace; revision: number; onSaved: (message: string) => void }) {
  const [tab, setTab] = useState<Tab>("Organisation");
  const [page, setPage] = useState(1);
  const [editor, setEditor] = useState<Editor>();
  const result = useResource<SettingsData>("/api/tracker/settings?page=" + page, revision);
  const data = result?.data;
  const config = workspace.settings;
  const date = (value: string) => displayDate(value, config.dateFormat);
  const centreName = (key: string | null) => workspace.centres.find(centre => centre.id === key)?.name ?? "All centres";
  const names = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
  return <>
    <nav aria-label="Settings sections" className="settings-tabs">{tabs.map(item => <Button key={item} variant={item === tab ? "primary" : "ghost"}
      aria-current={item === tab ? "page" : undefined} onClick={() => setTab(item)}>{item}</Button>)}</nav>
    <ErrorMessage message={result?.error ?? ""} />
    {tab === "Organisation" && <>
      <Section title="Workspace identity" action={<Button onClick={() => setEditor({ kind: "organisation" })}>Edit identity</Button>}>
        <Rows><Row label="Organisation">{config.organisation}</Row><Row label="Application name">{config.appName}</Row>
          <Row label="Logo">{config.logo ? "Custom logo" : "Default calendar icon"}</Row></Rows>
      </Section>
      <Section title="Centres" action={<Add label="Add centre" onClick={() => setEditor({ kind: "centre" })} />}>
        {workspace.centres.length ? <Rows>{workspace.centres.map(row => <Row key={row.id} label={row.name} edit={() => setEditor({ kind: "centre", row })}>
          {row.active ? "Active" : "Inactive"}</Row>)}</Rows> : <Empty>No centres configured.</Empty>}
      </Section>
      <Section title="Teams" action={<Add label="Add team" onClick={() => setEditor({ kind: "team" })} />}>
        {workspace.teams.length ? <Rows>{workspace.teams.map(row => <Row key={row.id} label={row.name} edit={() => setEditor({ kind: "team", row })}>
          {centreName(row.centre_id)} · {row.active ? "Active" : "Inactive"}</Row>)}</Rows> : <Empty>No teams configured.</Empty>}
      </Section>
    </>}
    {tab === "Calendar" && <>
      <Section title="Calendar and working hours" action={<Button onClick={() => setEditor({ kind: "calendar" })}>Edit calendar settings</Button>}>
        <Rows><Row label="Default view">{config.calendarView}</Row><Row label="First day of week">{names[config.firstDay]}</Row>
          <Row label="Time zone and date format">{config.timeZone} · {config.dateFormat}</Row>
          <Row label="Working days">{config.schedule.days.map(day => names[day].slice(0, 3)).join(", ")} · {config.schedule.start}–{config.schedule.end}</Row>
          <Row label="Non-working days in leave duration">{config.countNonWorking ? "Included" : "Excluded"}</Row></Rows>
      </Section>
      <Section title="Public holidays" action={<Add label="Add holiday" onClick={() => setEditor({ kind: "holiday" })} />}>
        {!result && <p className="loading" role="status">Loading holidays…</p>}
        {data && (data.holidays.length ? <Rows>{data.holidays.map(row => <Row key={row.id} label={row.name} edit={() => setEditor({ kind: "holiday", row })}>
          {date(row.date)} · {centreName(row.centre_id)} · {row.active ? "Active" : "Inactive"}</Row>)}</Rows> : <Empty>No public holidays configured.</Empty>)}
      </Section>
    </>}
    {tab === "Leave categories" && <Section title="Leave and availability categories" action={<Add label="Add category" onClick={() => setEditor({ kind: "category" })} />}>
      <Rows>{workspace.categories.map(row => <Row key={row.id} label={<CategoryBadge label={row.code + " · " + row.name} colour={row.colour} />}
        edit={() => setEditor({ kind: "category", row })}>{classificationLabels[row.classification]} · {row.active ? "Active" : "Inactive"}{row.sensitive ? " · Shared as On Leave" : ""}</Row>)}</Rows>
    </Section>}
    {tab === "Staffing rules" && <Section title="Team staffing thresholds">
      <div className="settings-help">A shift falls below minimum when too few scheduled staff are on-site. Potential shortages use the maximum away and percentage thresholds. Teams without an active rule show a potential shortage when two or more people are away.</div>
      {!result && <p className="loading" role="status">Loading staffing rules…</p>}
      {data && <Rows>{workspace.teams.map(team => {
        const rule = data.rules.find(item => item.team_id === team.id);
        return <Row key={team.id} label={team.name} edit={() => setEditor({ kind: "rule", row: rule ?? { team_id: team.id, minimum: 1, maximum_away: 2, percentage: 50, active: true } })}>
          {centreName(team.centre_id)} · {rule?.active ? "Minimum " + rule.minimum + " · Maximum away " + rule.maximum_away + " · " + rule.percentage + "%" : "Default warning threshold"}</Row>;
      })}</Rows>}
    </Section>}
    {tab === "Security" && <>
      <Section title="Account and session controls" action={<Button onClick={() => setEditor({ kind: "security" })}>Edit session settings</Button>}>
        <Rows><Row label="Session lifetime">{config.sessionHours} hours</Row>
          <Row label="Account activation and password resets"><Link href="/users">Manage accounts and issue links</Link></Row></Rows>
      </Section>
      <Section title="Audit log">
        {!result && <p className="loading" role="status">Loading audit log…</p>}
        {data && (data.audit.length ? <><div className="table-scroll"><table className="data-table">
          <thead><tr><th>Time (UTC)</th><th>Actor</th><th>Action</th><th>Entity</th><th>Record ID</th><th>Details</th></tr></thead>
          <tbody>{data.audit.map(row => <tr key={row.id}><td>{new Date(row.created_at).toISOString().replace("T", " ").slice(0, 19)}</td>
            <td>{row.actor ?? "System"}</td><td>{row.action.replaceAll("_", " ")}</td><td>{row.entity_type.replaceAll("_", " ")}</td><td>{row.entity_id}</td>
            <td>{Object.entries(row.metadata).map(([key, value]) => key + " " + value).join(" · ") || "—"}</td></tr>)}</tbody>
        </table></div><Pager page={page} total={data.auditTotal} onPage={setPage} /></> : <Empty>No audit events yet.</Empty>)}
      </Section>
    </>}
    {editor && <SettingsEditor editor={editor} workspace={workspace} onClose={() => setEditor(undefined)}
      onSaved={() => { setEditor(undefined); onSaved("Settings updated."); }} />}
  </>;
}

async function logoValue(fields: FormData, current: string) {
  if (fields.has("remove_logo")) return "";
  const file = fields.get("logo");
  if (!(file instanceof File) || !file.size) return current;
  if (file.size > 130000 || !["image/png", "image/jpeg", "image/webp"].includes(file.type)) throw new Error("Choose a PNG, JPG or WebP image up to 130 KB.");
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error("Unable to read the logo file."));
    reader.readAsDataURL(file);
  });
}

function SettingsEditor({ editor, workspace, onClose, onSaved }: { editor: Editor; workspace: Workspace; onClose: () => void; onSaved: () => void }) {
  const config = workspace.settings;
  const row = "row" in editor ? editor.row : undefined;
  const named = (fields: FormData) => ({ id: row && "id" in row ? row.id : undefined, name: inputValue(fields, "name"), active: fields.has("active") });
  let fields: ReactNode;
  let submit: (data: FormData) => Promise<unknown>;
  switch (editor.kind) {
    case "organisation":
      fields = <><InputField label="Organisation name"><input name="organisation" defaultValue={config.organisation} required maxLength={120} /></InputField>
        <InputField label="Application name"><input name="appName" defaultValue={config.appName} required maxLength={120} /></InputField>
        <InputField label="Logo (PNG, JPG or WebP up to 130 KB)" wide><input name="logo" type="file" accept="image/png,image/jpeg,image/webp" /></InputField>
        {config.logo && <label className="check-field wide"><input type="checkbox" name="remove_logo" /> Use default logo</label>}</>;
      submit = async data => tracker("configuration", { section: "organisation", values: {
        organisation: inputValue(data, "organisation"), appName: inputValue(data, "appName"), logo: await logoValue(data, config.logo),
      } });
      break;
    case "calendar":
      fields = <><InputField label="Default view"><select name="view" defaultValue={config.calendarView}>{["month", "week", "day", "agenda"].map(view => <option key={view}>{view}</option>)}</select></InputField>
        <InputField label="First day of the week"><select name="firstDay" defaultValue={config.firstDay}>{["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"].map((day, index) => <option key={day} value={index}>{day}</option>)}</select></InputField>
        <InputField label="Time zone"><input name="zone" defaultValue={config.timeZone} required maxLength={80} /></InputField>
        <InputField label="Date format"><select name="format" defaultValue={config.dateFormat}>{["DD/MM/YYYY", "YYYY-MM-DD", "MM/DD/YYYY"].map(format => <option key={format}>{format}</option>)}</select></InputField>
        <WorkingHours schedule={config.schedule} />
        <label className="check-field wide"><input type="checkbox" name="countNonWorking" defaultChecked={config.countNonWorking} /> Count non-working days towards leave duration</label></>;
      submit = data => tracker("configuration", { section: "calendar", values: { calendarView: inputValue(data, "view"), firstDay: Number(data.get("firstDay")),
        timeZone: inputValue(data, "zone"), dateFormat: inputValue(data, "format"), schedule: readSchedule(data), countNonWorking: data.has("countNonWorking"),
      } });
      break;
    case "security":
      fields = <InputField label="Maximum session lifetime in hours" wide><input type="number" name="hours" min={1} max={168} step={1} defaultValue={config.sessionHours} required /></InputField>;
      submit = data => tracker("configuration", { section: "security", values: { sessionHours: Number(data.get("hours")) } });
      break;
    case "rule": {
      const rule = editor.row;
      fields = <><InputField label="Minimum on-site per shift"><input type="number" name="minimum" min={0} max={10000} defaultValue={rule?.minimum} required /></InputField>
        <InputField label="Maximum staff away per shift"><input type="number" name="maximum" min={0} max={10000} defaultValue={rule?.maximum_away} required /></InputField>
        <InputField label="Away percentage warning"><input type="number" name="percentage" min={0} max={100} defaultValue={rule?.percentage} required /></InputField>
        <label className="check-field"><input type="checkbox" name="active" defaultChecked={rule?.active} /> Rule enabled</label></>;
      submit = data => tracker("rule", { team_id: rule?.team_id, minimum: Number(data.get("minimum")), maximum_away: Number(data.get("maximum")), percentage: Number(data.get("percentage")), active: data.has("active") });
      break;
    }
    default: {
      const kind = editor.kind;
      fields = <><InputField label="Name" wide><input name="name" required maxLength={120} defaultValue={editor.row?.name} /></InputField>
        {kind === "category" && <>
          <InputField label="Abbreviation"><input name="code" required maxLength={6} pattern="[A-Za-z0-9]{1,6}" defaultValue={editor.row?.code} /></InputField>
          <InputField label="Category colour"><input type="color" name="colour" defaultValue={editor.row?.colour ?? "#2553b8"} /></InputField>
          <InputField label="Availability classification"><select name="classification" defaultValue={editor.row?.classification ?? "leave"}>
            {classifications.map(value => <option key={value} value={value}>{classificationLabels[value]}</option>)}</select></InputField>
          <label className="check-field"><input type="checkbox" name="sensitive" defaultChecked={editor.row?.sensitive} /> Show as On Leave on shared views</label>
        </>}
        {kind === "holiday" && <InputField label="Holiday date"><input type="date" name="date" defaultValue={editor.row?.date} required /></InputField>}
        {(kind === "holiday" || kind === "team") && <InputField label="Centre"><select name="centre" required={kind === "team"} defaultValue={editor.row?.centre_id ?? ""}>
          <option value="">{kind === "team" ? "Select a centre" : "All centres"}</option>{workspace.centres.map(centre => <option key={centre.id} value={centre.id}>{centre.name}</option>)}</select></InputField>}
        <label className="check-field wide"><input type="checkbox" name="active" defaultChecked={editor.row?.active ?? true} /> Active</label></>;
      submit = data => tracker(kind, { ...named(data), centre_id: inputValue(data, "centre"), date: inputValue(data, "date"),
        code: inputValue(data, "code"), colour: inputValue(data, "colour"), classification: inputValue(data, "classification"), sensitive: data.has("sensitive") });
    }
  }
  const title = ["organisation", "calendar", "security"].includes(editor.kind) ? "Edit " + editor.kind + " settings"
    : editor.kind === "rule" ? "Edit staffing rule" : (row ? "Edit " : "Add ") + editor.kind;
  return <EditForm title={title} description="Update the shared tracker configuration." onClose={onClose} onSaved={onSaved} submit={submit}
    confirm={data => row?.active && !data.has("active") ? "Deactivate this item?" : undefined}>{fields}</EditForm>;
}
