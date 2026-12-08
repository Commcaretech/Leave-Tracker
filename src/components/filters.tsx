"use client";
import { Search, SlidersHorizontal } from "lucide-react";
import type { ReactNode } from "react";
import { emptyFilter, type Filter, type Workspace } from "@/lib/contracts";
import { Button, InputField } from "./ui";

export function Filters({ workspace, value, onChange, date = false, staffOnly = false, personal = false, category = true, extra, onReset }: {
  workspace: Workspace; value: Filter; onChange: (value: Filter) => void; date?: boolean; staffOnly?: boolean; personal?: boolean; category?: boolean;
  extra?: ReactNode; onReset?: () => void;
}) {
  function change<K extends keyof Filter>(key: K, next: Filter[K]) {
    onChange({ ...value, [key]: next, page: 1, ...(key === "centre" ? { team: "", staff: "" } : key === "team" ? { staff: "" } : {}) });
  }
  const people = workspace.people.filter(person => (!value.centre || value.centre === person.centre_id) && (!value.team || value.team === person.team_id));
  return <div className="filter-bar">
    <InputField label="Search"><span className="search-input"><Search size={16} /><input aria-label="Search" maxLength={120} placeholder={staffOnly ? "Search staff…" : "Search schedule…"} value={value.q} onChange={event => change("q", event.target.value)} /></span></InputField>
    {!personal && <>
      <InputField label="Centre"><select value={value.centre} onChange={event => change("centre", event.target.value)}><option value="">All centres</option>
        {workspace.centres.map(centre => <option key={centre.id} value={centre.id}>{centre.name}</option>)}</select></InputField>
      <InputField label="Team"><select value={value.team} onChange={event => change("team", event.target.value)}><option value="">All teams</option>
        {workspace.teams.filter(team => !value.centre || value.centre === team.centre_id).map(team => <option key={team.id} value={team.id}>{team.name}</option>)}</select></InputField>
      {!staffOnly && <InputField label="Staff member"><select value={value.staff} onChange={event => change("staff", event.target.value)}><option value="">All staff</option>
        {people.map(person => <option key={person.id} value={person.id}>{person.full_name}</option>)}</select></InputField>}
    </>}
    {!staffOnly && category && <InputField label="Category"><select value={value.category} onChange={event => change("category", event.target.value)}>
      <option value="">All categories</option>
      {!personal && workspace.actor.role !== "admin" && <option value="masked">On Leave</option>}
      {workspace.categories.filter(type => !type.sensitive || workspace.actor.role !== "viewer").map(type => <option key={type.id} value={type.id}>{type.name}</option>)}
    </select></InputField>}
    {date && <>
      <InputField label="From"><input type="date" value={value.start} max={value.end || undefined} onChange={event => change("start", event.target.value)} /></InputField>
      <InputField label="To"><input type="date" value={value.end} min={value.start || undefined} onChange={event => change("end", event.target.value)} /></InputField>
    </>}
    {extra}
    <Button onClick={() => { onChange({ ...emptyFilter, sort: value.sort, order: value.order }); onReset?.(); }}><SlidersHorizontal size={15} /> Reset</Button>
  </div>;
}
