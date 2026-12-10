"use client";
import { useMemo, useRef, useState } from "react";
import type FullCalendar from "@fullcalendar/react";
import dynamic from "next/dynamic";
import { ChevronLeft, ChevronRight, Plus } from "lucide-react";
import { emptyFilter, type ScheduleData, type Workspace } from "@/lib/contracts";
import { addDays, displayDate, monthEnd, weekStart } from "@/lib/domain";
import { useFilterQuery, useResource } from "./client";
import { Filters } from "./filters";
import { durationText, type LeaveActions } from "./leave";
import { calendarViews, dateLimits, holidaysOn } from "./schedule-view";
import { Button, CategoryBadge, Empty, ErrorMessage, InputField, Modal, StatusBadge } from "./ui";

const labels = { month: "Month", week: "Week", day: "Day", agenda: "Agenda" };
const shortMonth = (date: string) => new Intl.DateTimeFormat("en-GB", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(date + "T00:00:00Z"));
const CalendarGrid = dynamic(() => import("./calendar-grid").then(module => module.CalendarGrid), {
  loading: () => <div className="calendar-placeholder" role="status">Loading calendar…</div>,
});

export function preloadCalendar() {
  void import("./calendar-grid").catch(() => {});
}

function initialRange(date: string, view: Workspace["settings"]["calendarView"], firstDay: number) {
  if (view === "day") return { start: date, end: date };
  const start = weekStart(view === "month" ? date.slice(0, 7) + "-01" : date, firstDay);
  const lastWeek = view === "month" ? weekStart(monthEnd(date), firstDay) : start;
  return { start, end: addDays(lastWeek, 6) };
}

export function CalendarPage({ workspace, revision, actions }: { workspace: Workspace; revision: number; actions: LeaveActions }) {
  const ref = useRef<FullCalendar>(null);
  const [filter, setFilter] = useState(emptyFilter);
  const [range, setRange] = useState(() => initialRange(workspace.today, workspace.settings.calendarView, workspace.settings.firstDay));
  const [title, setTitle] = useState("");
  const [focus, setFocus] = useState(workspace.today);
  const [view, setView] = useState(workspace.settings.calendarView);
  const [selected, setSelected] = useState("");
  const query = useFilterQuery({ ...filter, ...range });
  const result = useResource<ScheduleData>("/api/tracker/calendar?" + query, revision);
  const data = result?.data;
  const ready = title !== "";
  const shiftDays = useMemo(() => Map.groupBy(data?.shifts ?? [], shift => shift.date), [data?.shifts]);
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
          <Button className="icon-button" aria-label="Previous period" disabled={!ready} onClick={() => ref.current?.getApi().prev()}><ChevronLeft size={18} /></Button>
          <Button className="icon-button" aria-label="Next period" disabled={!ready} onClick={() => ref.current?.getApi().next()}><ChevronRight size={18} /></Button>
          <Button disabled={!ready} onClick={() => go(workspace.today)}>Today</Button>
          <h2>{title || shortMonth(focus)}</h2>
        </div>
        <div className="calendar-controls">
          <InputField label="Jump to month"><input type="month" min="1900-02" max="2199-11" value={focus.slice(0, 7)} disabled={!ready} onChange={event => go(event.target.value ? event.target.value + "-01" : "")} /></InputField>
          <InputField label="Jump to date"><input type="date" min={dateLimits.start} max={dateLimits.end} value={focus} disabled={!ready} onChange={event => go(event.target.value)} /></InputField>
          <InputField label="View"><select value={view} disabled={!ready} onChange={event => {
            const next = event.target.value as keyof typeof calendarViews;
            setView(next);
            ref.current?.getApi().changeView(calendarViews[next]);
          }}>{Object.entries(labels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></InputField>
        </div>
      </div>
      <ErrorMessage message={result?.error ?? ""} />
      <div className="calendar-scroll">
        <CalendarGrid workspace={workspace} actions={actions} calendarRef={ref} data={data}
          onSelectDay={setSelected} initialDate={workspace.today} initialView={workspace.settings.calendarView}
          onDates={(next, title, focus) => {
            setRange(previous => previous.start === next.start && previous.end === next.end ? previous : next);
            setTitle(title);
            setFocus(focus);
          }} />
      </div>
      <div className="schedule-footer">{ready && !result && <span role="status">Loading leave entries…</span>}
        {ready && data && <span>{records.length} leave {records.length === 1 ? "entry" : "entries"} in view · Colours identify people</span>}
        <span>{actions.canAdd ? "Click or drag across dates to add your leave" : "Select a date or entry for details"}</span></div>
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
