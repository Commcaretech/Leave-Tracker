"use client";
import { useMemo, type RefObject } from "react";
import FullCalendar from "@fullcalendar/react";
import dayGrid from "@fullcalendar/daygrid";
import interaction from "@fullcalendar/interaction";
import list from "@fullcalendar/list";
import type { ScheduleData, Workspace } from "@/lib/contracts";
import { addDays, displayDate, type LeaveRow } from "@/lib/domain";
import { durationText, type LeaveActions } from "./leave";
import { calendarViews, dateLimits, holidaysOn, severity } from "./schedule-view";

const dayIso = (date: Date) => date.toISOString().slice(0, 10);
const calendarPlugins = [dayGrid, interaction, list];
const noRecords: LeaveRow[] = [];

function personColour(staffId: string) {
  const hash = Array.from(staffId).reduce((value, char) => Math.imul(value ^ char.charCodeAt(0), 16777619), 2166136261);
  const bits = hash >>> 0;
  return `hsl(${bits % 360} ${62 + ((bits >>> 10) % 21)}% ${42 + ((bits >>> 17) % 13)}%)`;
}

export function CalendarGrid({ workspace, actions, calendarRef, data, onDates, onSelectDay, initialView, initialDate }: {
  workspace: Workspace; actions: LeaveActions; calendarRef: RefObject<FullCalendar | null>; data?: ScheduleData;
  onDates: (range: { start: string; end: string }, title: string, focus: string) => void;
  onSelectDay: (date: string) => void;
  initialView: keyof typeof calendarViews; initialDate: string;
}) {
  const shiftDays = useMemo(() => Map.groupBy(data?.shifts ?? [], shift => shift.date), [data?.shifts]);
  const records = data?.records ?? noRecords;
  const events = useMemo(() => records.map(entry => ({
    id: entry.id, title: entry.full_name, start: entry.start_date, end: addDays(entry.end_date, 1), allDay: true,
    backgroundColor: "transparent", borderColor: "transparent",
    extendedProps: { entry, colour: personColour(entry.staff_id) },
  })), [records]);
  const format = (date: string) => displayDate(date, workspace.settings.dateFormat);
  return <FullCalendar ref={calendarRef} plugins={calendarPlugins} initialView={calendarViews[initialView]}
    initialDate={initialDate} now={workspace.today + "T12:00:00Z"} timeZone="UTC" firstDay={workspace.settings.firstDay}
    headerToolbar={false} height="auto" dayMaxEvents={3} selectable={actions.canAdd} selectMirror
    validRange={dateLimits} fixedWeekCount={false} noEventsText="No leave entries in this period."
    dayHeaderFormat={{ weekday: "short" }}
    datesSet={arg => onDates({ start: dayIso(arg.start), end: addDays(dayIso(arg.end), -1) }, arg.view.title, dayIso(arg.view.calendar.getDate()))}
    select={arg => { if (actions.canAdd) actions.add({ start: arg.startStr.slice(0, 10), end: addDays(arg.endStr.slice(0, 10), -1) }); }}
    dateClick={arg => {
      if (actions.canAdd) {
        // FullCalendar selection handles single-date clicks in the day grid.
        if (arg.view.type === "listWeek") actions.add({ start: arg.dateStr.slice(0, 10) });
      } else onSelectDay(arg.dateStr.slice(0, 10));
    }}
    dayCellClassNames={arg => holidaysOn(data, dayIso(arg.date)).length ? ["holiday-cell"] : []}
    dayCellContent={arg => {
      const date = dayIso(arg.date);
      const holidays = holidaysOn(data, date);
      const status = severity(shiftDays.get(date) ?? []);
      return <div className="calendar-day-label">
        {status !== "normal" && <button className={"calendar-alert " + status} onClick={event => { event.stopPropagation(); onSelectDay(date); }}
          aria-label={status === "critical" ? "Staffing below minimum" : "Potential staffing shortage"}>{status === "critical" ? "Low" : "Watch"}</button>}
        <button className="date-number" onClick={event => { event.stopPropagation(); onSelectDay(date); }} aria-label={"View leave on " + format(date)}>{arg.dayNumberText}</button>
        {holidays.length > 0 && <small title={holidays.map(holiday => holiday.name).join(", ")}>{holidays[0].name}</small>}
      </div>;
    }}
    events={events}
    eventContent={arg => {
      const entry = arg.event.extendedProps.entry as LeaveRow;
      return <button className="calendar-event" style={{ "--person-colour": arg.event.extendedProps.colour } as React.CSSProperties}
        onClick={event => { event.stopPropagation(); actions.view(entry.id); }}
        title={entry.full_name + " · " + entry.category + " · " + durationText(entry)}>
        <strong>{entry.full_name}</strong><span className="event-code">{entry.code}{entry.duration_type === "full" ? "" : " " + durationText(entry)}</span>
      </button>;
    }} />;
}
