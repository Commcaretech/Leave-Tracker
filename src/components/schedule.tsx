"use client";
import { useRef, useState } from "react";
import FullCalendar from "@fullcalendar/react";
import dayGrid from "@fullcalendar/daygrid";
import interaction from "@fullcalendar/interaction";
import list from "@fullcalendar/list";
import { CalendarDays, ChevronLeft, ChevronRight, Plus } from "lucide-react";
import { emptyFilter, type ScheduleData, type Workspace } from "@/lib/contracts";
import { addDays, canEditLeave, dateRange, displayDate, monthEnd, shortDay, weekStart, type LeaveRow, type Shift } from "@/lib/domain";
import { filterQuery, useResource } from "./client";
import { Filters } from "./filters";
import { durationText, type LeaveActions } from "./leave";
import { Button, CategoryBadge, Empty, ErrorMessage, InputField, Modal, StatusBadge } from "./ui";

const calendarViews = { month: "dayGridMonth", week: "dayGridWeek", day: "dayGridDay", agenda: "listWeek" } as const;
const labels = { month: "Month", week: "Week", day: "Day", agenda: "Agenda" };
const dayIso = (date: Date) => date.toISOString().slice(0, 10);
const shortMonth = (date: string) => new Intl.DateTimeFormat("en-GB", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(date + "T00:00:00Z"));
const holidaysOn = (data: ScheduleData | undefined, date: string) => data?.holidays.filter(holiday => holiday.date === date) ?? [];
const dateLimits = { start: "1900-02-01", end: "2199-11-30" };

function severity(shifts: Shift[]) {
  return shifts.some(shift => shift.status === "critical") ? "critical" : shifts.some(shift => shift.status === "warning") ? "warning" : "normal";
}

export function CalendarPage({ workspace, revision, actions }: { workspace: Workspace; revision: number; actions: LeaveActions }) {
  const ref = useRef<FullCalendar>(null);
  const [filter, setFilter] = useState(emptyFilter);
  const [range, setRange] = useState({ start: "", end: "" });
  const [title, setTitle] = useState("");
  const [focus, setFocus] = useState(workspace.today);
  const [view, setView] = useState(workspace.settings.calendarView);
  const [selected, setSelected] = useState("");
  const result = useResource<ScheduleData>(range.start ? "/api/tracker/calendar?" + filterQuery({ ...filter, ...range }) : null, revision);
  const data = result?.data;
  const shiftDays = Map.groupBy(data?.shifts ?? [], shift => shift.date);
  const records = data?.records ?? [];
  const selectedRows = records.filter(entry => entry.start_date <= selected && entry.end_date >= selected);
  const format = (date: string) => displayDate(date, workspace.settings.dateFormat);

  function go(date: string) {
    if (date) ref.current?.getApi().gotoDate(date);
  }

  return <>
    <Filters workspace={workspace} value={filter} onChange={setFilter} />
    <section className="panel calendar-panel">
      <div className="calendar-toolbar">
        <div className="calendar-navigation">
          <Button className="icon-button" aria-label="Previous period" onClick={() => ref.current?.getApi().prev()}><ChevronLeft size={18} /></Button>
          <Button className="icon-button" aria-label="Next period" onClick={() => ref.current?.getApi().next()}><ChevronRight size={18} /></Button>
          <Button onClick={() => go(workspace.today)}>Today</Button>
          <h2>{title || shortMonth(focus)}</h2>
        </div>
        <div className="calendar-controls">
          <InputField label="Month and year"><input type="month" min="1900-02" max="2199-11" value={focus.slice(0, 7)} onChange={event => go(event.target.value ? event.target.value + "-01" : "")} /></InputField>
          <InputField label="Jump to date"><input type="date" min={dateLimits.start} max={dateLimits.end} value={focus} onChange={event => go(event.target.value)} /></InputField>
          <InputField label="View"><select value={view} onChange={event => {
            const next = event.target.value as keyof typeof calendarViews;
            setView(next);
            ref.current?.getApi().changeView(calendarViews[next]);
          }}>{Object.entries(labels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></InputField>
        </div>
      </div>
      <ErrorMessage message={result?.error ?? ""} />
      <div className="calendar-scroll">
        <FullCalendar ref={ref} plugins={[dayGrid, interaction, list]} initialView={calendarViews[workspace.settings.calendarView]}
          initialDate={workspace.today} now={workspace.today + "T12:00:00Z"} timeZone="UTC" firstDay={workspace.settings.firstDay}
          headerToolbar={false} height="auto" dayMaxEvents={3} selectable={actions.canAdd} selectMirror
          validRange={dateLimits} fixedWeekCount={false} noEventsText="No leave entries in this period."
          dayHeaderFormat={{ weekday: "short" }}
          datesSet={arg => {
            const next = { start: dayIso(arg.start), end: addDays(dayIso(arg.end), -1) };
            setRange(previous => previous.start === next.start && previous.end === next.end ? previous : next);
            setTitle(arg.view.title);
            setFocus(dayIso(arg.view.calendar.getDate()));
          }}
          select={arg => { if (actions.canAdd) actions.add({ start: arg.startStr.slice(0, 10), end: addDays(arg.endStr.slice(0, 10), -1) }); }}
          dateClick={arg => {
            if (actions.canAdd) {
              // FullCalendar selection handles single-date clicks in the day grid.
              if (arg.view.type === "listWeek") actions.add({ start: arg.dateStr.slice(0, 10) });
            } else setSelected(arg.dateStr.slice(0, 10));
          }}
          dayCellClassNames={arg => holidaysOn(data, dayIso(arg.date)).length ? ["holiday-cell"] : []}
          dayCellContent={arg => {
            const date = dayIso(arg.date);
            const holidays = holidaysOn(data, date);
            const status = severity(shiftDays.get(date) ?? []);
            return <div className="calendar-day-label">
              {status !== "normal" && <button className={"calendar-alert " + status} onClick={event => { event.stopPropagation(); setSelected(date); }}
                aria-label={status === "critical" ? "Staffing below minimum" : "Potential staffing shortage"}>{status === "critical" ? "Low" : "Watch"}</button>}
              <button className="date-number" onClick={event => { event.stopPropagation(); setSelected(date); }} aria-label={"View leave on " + format(date)}>{arg.dayNumberText}</button>
              {holidays.length > 0 && <small title={holidays.map(holiday => holiday.name).join(", ")}>{holidays[0].name}</small>}
            </div>;
          }}
          events={records.map(entry => ({ id: entry.id, title: entry.full_name, start: entry.start_date,
            end: addDays(entry.end_date, 1), allDay: true, backgroundColor: "transparent", borderColor: "transparent", extendedProps: { entry } }))}
          eventContent={arg => {
            const entry = arg.event.extendedProps.entry as LeaveRow;
            return <button className="calendar-event" style={{ "--category": entry.colour } as React.CSSProperties}
              onClick={event => { event.stopPropagation(); actions.view(entry.id); }}
              title={entry.full_name + " · " + entry.category + " · " + durationText(entry)}>
              <strong>{entry.full_name}</strong><span>{entry.code}{entry.duration_type === "full" ? "" : " " + durationText(entry)}</span>
            </button>;
          }} />
      </div>
      <div className="schedule-footer">{!result && <span role="status">Loading calendar…</span>}
        <span>{data ? records.length + " leave entries in view" : ""}</span>
        <span>{actions.canAdd ? "Click or drag across dates to add leave" : "Select a date or entry for details"}</span></div>
    </section>
    {selected && <Modal title={format(selected)} description="Leave entries and staffing for this date." onClose={() => setSelected("")}>
      {holidaysOn(data, selected).map(holiday => <p className="holiday-note" key={holiday.id}>{holiday.name}</p>)}
      {(shiftDays.get(selected) ?? []).filter(shift => shift.status !== "normal").map(shift => <p key={shift.team_id + shift.period}>{shift.team} · {shift.period} <StatusBadge status={shift.status} /></p>)}
      {selectedRows.length ? <div className="day-list">{selectedRows.map(entry => <button key={entry.id} className="day-list-row"
        onClick={() => { setSelected(""); actions.view(entry.id); }}><strong>{entry.full_name}</strong>
        <CategoryBadge label={entry.category + " · " + durationText(entry)} colour={entry.colour} /></button>)}</div> : <Empty>No entries for this date.</Empty>}
      {actions.canAdd && <div className="modal-actions"><Button variant="primary" onClick={() => { setSelected(""); actions.add({ start: selected }); }}><Plus size={16} /> Add Leave</Button></div>}
    </Modal>}
  </>;
}

type AvailabilityData = ScheduleData & { nonWorking: Record<string, string[]> };
const periods = { week: "One week", fortnight: "Two weeks", month: "One month" } as const;
const totalFields = [["leave", "On leave"], ["remote", "Remote"], ["duty", "Away on duty"], ["onsite", "On-site"]] as const;

export function AvailabilityPage({ workspace, revision, actions }: { workspace: Workspace; revision: number; actions: LeaveActions }) {
  const [filter, setFilter] = useState(emptyFilter);
  const [anchor, setAnchor] = useState(workspace.today);
  const [period, setPeriod] = useState<keyof typeof periods>("week");
  const start = period === "month" ? anchor.slice(0, 7) + "-01" : weekStart(anchor, workspace.settings.firstDay);
  const end = period === "month" ? monthEnd(anchor) : addDays(start, period === "week" ? 6 : 13);
  const result = useResource<AvailabilityData>("/api/tracker/availability?" + filterQuery({ ...filter, start, end }), revision);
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
                {!entries.length && (canEditLeave(workspace.actor, person) ? <button className="free-cell"
                  aria-label={"Add leave for " + person.full_name + " on " + format(date)} onClick={() => actions.add({ staff: person.id, start: date })}>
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
