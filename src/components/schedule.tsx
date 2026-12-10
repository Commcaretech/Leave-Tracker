"use client";
import { useState } from "react";
import { CalendarDays, ChevronLeft, ChevronRight, Plus } from "lucide-react";
import { emptyFilter, type ScheduleData, type Workspace } from "@/lib/contracts";
import { addDays, canAddLeave, dateRange, displayDate, monthEnd, shortDay, weekStart } from "@/lib/domain";
import { useFilterQuery, useResource } from "./client";
import { Filters } from "./filters";
import { durationText, type LeaveActions } from "./leave";
import { dateLimits, holidaysOn, severity } from "./schedule-view";
import { Button, CategoryBadge, Empty, ErrorMessage, InputField, StatusBadge } from "./ui";

type AvailabilityData = ScheduleData & { nonWorking: Record<string, string[]> };
const periods = { week: "One week", fortnight: "Two weeks", month: "One month" } as const;
const totalFields = [["leave", "On leave"], ["remote", "Remote"], ["duty", "Away on duty"], ["onsite", "On-site"]] as const;

export function AvailabilityPage({ workspace, revision, actions }: { workspace: Workspace; revision: number; actions: LeaveActions }) {
  const [filter, setFilter] = useState(emptyFilter);
  const [anchor, setAnchor] = useState(workspace.today);
  const [period, setPeriod] = useState<keyof typeof periods>("week");
  const start = period === "month" ? anchor.slice(0, 7) + "-01" : weekStart(anchor, workspace.settings.firstDay);
  const end = period === "month" ? monthEnd(anchor) : addDays(start, period === "week" ? 6 : 13);
  const query = useFilterQuery({ ...filter, start, end });
  const result = useResource<AvailabilityData>("/api/tracker/availability?" + query, revision);
  const data = result?.data;
  const dates = dateRange(start, end);
  const rows = Map.groupBy(data?.records ?? [], record => record.staff_id);
  const byDate = Map.groupBy(data?.visibleShifts ?? [], shift => shift.date);
  const teamShifts = Map.groupBy(data?.shifts ?? [], shift => shift.date);
  const format = (date: string) => displayDate(date, workspace.settings.dateFormat);
  const legend = [...new Map((data?.records ?? []).map(entry => [entry.code, entry])).values()];
  function move(direction: number) {
    setAnchor(period === "month" ? (direction < 0 ? addDays(start, -1) : addDays(end, 1)) : addDays(start, direction * (period === "week" ? 7 : 14)));
  }
  return <>
    <Filters workspace={workspace} value={filter} onChange={setFilter} category={false} />
    <section className="panel">
      <div className="calendar-toolbar">
        <div className="calendar-navigation">
          <Button className="icon-button" aria-label="Previous period" onClick={() => move(-1)}><ChevronLeft size={18} /></Button>
          <Button className="icon-button" aria-label="Next period" onClick={() => move(1)}><ChevronRight size={18} /></Button>
          <Button onClick={() => setAnchor(workspace.today)}>Today</Button>
          <h2>{format(start)} – {format(end)}</h2>
        </div>
        <div className="calendar-controls">
          <InputField label="Jump to date"><input type="date" min={dateLimits.start} max={dateLimits.end} value={anchor} onChange={event => { if (event.target.value) setAnchor(event.target.value); }} /></InputField>
          <InputField label="Period"><select value={period} onChange={event => setPeriod(event.target.value as typeof period)}>
            {Object.entries(periods).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></InputField>
        </div>
      </div>
      <ErrorMessage message={result?.error ?? ""} />
      {!result && <p className="loading" role="status">Loading staff availability…</p>}
      {data && !data.people.length && <Empty>No staff match these filters.</Empty>}
      {data && data.people.length > 0 && <div className="availability-scroll" tabIndex={0} aria-label="Scrollable staff availability schedule">
        <table className="availability-table"><thead><tr><th scope="col">Staff member</th>
          {dates.map(date => {
            const warnings = (teamShifts.get(date) ?? []).filter(shift => shift.status !== "normal");
            const status = severity(warnings);
            const holiday = holidaysOn(data, date);
            return <th scope="col" key={date} className={(date === workspace.today ? "current-day " : "") + status}>
              <span>{shortDay(date)}</span><strong><time dateTime={date}>{format(date).slice(0, workspace.settings.dateFormat === "YYYY-MM-DD" ? 10 : 5)}</time></strong>
              {holiday.length > 0 && <small title={holiday.map(item => item.name).join(", ")}>{holiday[0].name}</small>}
              {!!warnings.length && <span title={warnings.map(shift => shift.team + " " + shift.period + ": " + shift.onsite + " on-site").join("\n")}><StatusBadge status={status} /></span>}
            </th>;
          })}
        </tr></thead><tbody>
          {data.people.map(person => <tr key={person.id}><th scope="row"><strong>{person.full_name}</strong><small>{person.centre} · {person.team}</small></th>
            {dates.map(date => {
              const entries = (rows.get(person.id) ?? []).filter(entry => entry.start_date <= date && entry.end_date >= date);
              const off = data.nonWorking[person.id]?.includes(date);
              return <td key={date} className={off ? "off-day" : ""}>
                {entries.map(entry => <button key={entry.id} className="grid-entry" style={{ "--category": entry.colour } as React.CSSProperties}
                  title={entry.category + " · " + durationText(entry)} onClick={() => actions.view(entry.id)}>
                  {entry.code}{entry.duration_type === "full" ? "" : " " + (entry.duration_type === "custom" ? durationText(entry) : entry.duration_type.toUpperCase())}
                </button>)}
                {!entries.length && (canAddLeave(workspace.actor, person) ? <button className="free-cell"
                  aria-label={"Add my leave on " + format(date)} onClick={() => actions.add({ start: date })}>
                  {off ? "Off" : <Plus size={14} />}</button> : <span className="muted">{off ? "Off" : "—"}</span>)}
              </td>;
            })}
          </tr>)}
        </tbody><tfoot>{totalFields.map(([field, label]) => <tr key={field}><th scope="row">{label}</th>
          {dates.map(date => {
            const shifts = byDate.get(date) ?? [];
            const sum = (period: "AM" | "PM") => shifts.filter(shift => shift.period === period).reduce((total, shift) => total + shift[field], 0);
            return <td key={date} className={field === "onsite" ? severity(teamShifts.get(date) ?? []) : ""}>
              {shifts.length ? <span><small>AM</small> {sum("AM")} <small>PM</small> {sum("PM")}</span> : "—"}
            </td>;
          })}
        </tr>)}</tfoot></table>
      </div>}
      <div className="legend"><CalendarDays size={17} /><strong>Legend</strong>
        {workspace.categories.filter(type => type.active && !type.sensitive).map(type => <CategoryBadge key={type.id} colour={type.colour} label={type.code + " · " + type.name} />)}
        {legend.filter(entry => !workspace.categories.some(type => type.active && !type.sensitive && type.code === entry.code))
          .map(entry => <CategoryBadge key={entry.code} colour={entry.colour} label={entry.code + " · " + entry.category} />)}
        <span className="muted">Off · Not scheduled</span>
      </div>
    </section>
  </>;
}
