"use client";
import Link from "next/link";
import { AlertTriangle, CalendarDays, CalendarOff, ChevronRight, Laptop, MapPin, UsersRound } from "lucide-react";
import { emptyFilter, type DashboardData, type PageName, type RecordsData, type Workspace } from "@/lib/contracts";
import { displayDate, weekStart, addDays } from "@/lib/domain";
import { use, useState, type MouseEvent } from "react";
import { filterQuery, useFilterQuery, useResource } from "./client";
import { Filters } from "./filters";
import { dayCount, durationText, type LeaveActions } from "./leave";
import { Button, CategoryBadge, Empty, ErrorMessage, Pager, StatusBadge } from "./ui";
import { preloadCalendar } from "./calendar";

export function Dashboard({ workspace, revision, actions, navigate, initial }: {
  workspace: Workspace; revision: number; actions: LeaveActions;
  navigate: (page: PageName, event?: MouseEvent<HTMLAnchorElement>) => void; initial?: Promise<DashboardData | null>;
}) {
  const seed = initial ? use(initial) : undefined;
  const result = useResource<DashboardData>("/api/tracker/dashboard", revision, { initial: seed });
  const data = result?.data;
  const alerts = data?.shifts.filter(shift => shift.status !== "normal") ?? [];
  const count = new Set(alerts.map(shift => shift.team_id + shift.date)).size;
  const date = (value: string) => displayDate(value, workspace.settings.dateFormat);
  const cards = [
    { title: "Active staff", value: data?.active, hint: "Across all centres", icon: UsersRound, tone: "blue" },
    { title: "On leave today", value: data?.onLeave, hint: "Any scheduled shift", icon: CalendarOff, tone: "purple" },
    { title: "On-site today", value: data?.onsite, hint: "For all scheduled hours", icon: MapPin, tone: "green" },
    { title: "Staffing alerts", value: data && count, hint: "Team days remaining this week", icon: AlertTriangle, tone: "amber" },
  ];
  return <>
    <ErrorMessage message={result?.error ?? ""} />
    <div className="metrics" aria-busy={!result}>{cards.map(card => <div className="panel metric" key={card.title}>
      <div className={"metric-icon " + card.tone}><card.icon size={20} /></div>
      <p>{card.title}</p><strong>{card.value ?? "—"}</strong><small>{card.hint}</small>
    </div>)}</div>
    <div className="dashboard-tools">
      <div className="remote"><Laptop size={18} /><span><strong>{data?.remote ?? "—"}</strong> working remotely today</span></div>
      <div className="quick-actions">
        <Button asChild><Link href="/calendar" prefetch={false} onPointerEnter={preloadCalendar} onFocus={preloadCalendar}
          onClick={event => navigate("calendar", event)}><CalendarDays size={16} /> View Calendar</Link></Button>
        <Button asChild><Link href="/availability" prefetch={false}
          onClick={event => navigate("availability", event)}><UsersRound size={16} /> Staff Availability</Link></Button>
        {(workspace.actor.role === "admin" || workspace.actor.role === "manager") && <Button onClick={() => navigate("staff")}>Manage Staff</Button>}
      </div>
    </div>
    <div className="dashboard-grid">
      <section className="panel dashboard-panel">
        <div className="panel-heading"><div><h2>Staff away today</h2><p>Leave, remote work and official duties</p></div><span className="count-pill">{data?.away.length ?? "—"} entries</span></div>
        {data && data.away.length === 0 && <Empty>No staff are recorded as away today.</Empty>}
        {data && data.away.length > 0 && <div className="activity-list">{data.away.map(entry => <button className="activity-row" key={entry.id} onClick={() => actions.view(entry.id)}>
          <span className="staff-avatar">{entry.full_name.split(" ").slice(0, 2).map(part => part[0]).join("")}</span>
          <span className="activity-person"><strong>{entry.full_name}</strong><small>{entry.centre} · {entry.team}</small></span>
          <span className="activity-category"><CategoryBadge label={entry.category} colour={entry.colour} /><small>{durationText(entry)}</small></span>
          <span className="return-date"><small>Returns</small>{date(entry.expected_return)}</span><ChevronRight size={16} />
        </button>)}</div>}
        {!result && <p className="loading" role="status">Loading availability…</p>}
      </section>
      <section className="panel dashboard-panel">
        <div className="panel-heading"><div><h2>Staffing alerts</h2><p>Through {date(addDays(weekStart(workspace.today, workspace.settings.firstDay), 6))}</p></div><AlertTriangle size={18} /></div>
        {data && !alerts.length && <Empty>No staffing warnings for the rest of this week.</Empty>}
        {alerts.length > 0 && <div className="alerts-list">{alerts.map(shift => <div className="alert-row" key={shift.date + shift.team_id + shift.period}>
          <div><strong>{shift.team}</strong><small>{date(shift.date)} · {shift.period} · {shift.away} away · {shift.onsite} on-site</small></div><StatusBadge status={shift.status} />
        </div>)}</div>}
      </section>
    </div>
    <section className="panel">
      <div className="panel-heading"><div><h2>Upcoming leave</h2><p>Scheduled over the next 14 days</p></div></div>
      {data && !data.upcoming.length && <Empty>No upcoming absences in this period.</Empty>}
      {data && data.upcoming.length > 0 && <div className="table-scroll"><table className="data-table"><thead><tr>
        <th>Staff member</th><th>Category</th><th>Start date</th><th>End date</th><th>Duration</th><th><span className="sr-only">Actions</span></th>
      </tr></thead><tbody>{data.upcoming.map(entry => <tr key={entry.id}>
        <th scope="row">{entry.full_name}</th><td><CategoryBadge label={entry.category} colour={entry.colour} /></td>
        <td>{date(entry.start_date)}</td><td>{date(entry.end_date)}</td><td>{durationText(entry)} · {dayCount(entry.days)}</td>
        <td><Button variant="ghost" onClick={() => actions.view(entry.id)}>View</Button></td>
      </tr>)}</tbody></table></div>}
    </section>
  </>;
}

export function Records({ workspace, revision, actions, personal }: { workspace: Workspace; revision: number; actions: LeaveActions; personal: boolean }) {
  const [filter, setFilter] = useState(emptyFilter);
  const query = useFilterQuery(filter);
  const result = useResource<RecordsData>("/api/tracker/" + (personal ? "my-leave" : "records") + "?" + query, revision);
  const items = result?.data;
  const date = (value: string) => displayDate(value, workspace.settings.dateFormat);
  const columns = [["name", "Staff member"], ["centre", "Centre"], ["team", "Team"], ["category", "Category"], ["start", "Start date"],
    ["end", "End date"], ["", "Duration"], ["recorded", "Recorded by"], ["updated", "Last updated"]];
  return <>
    <Filters workspace={workspace} value={filter} onChange={setFilter} date personal={personal} />
    <section className="panel">
      <div className="panel-heading"><div><h2>{personal ? "Your leave history" : "All matching records"}</h2>
        <p>{items ? items.total + " records" : "Scheduled and historical absences"}</p></div>
        {!personal && <Button asChild><a href={"/api/tracker/export?" + filterQuery(filter)}>Export CSV</a></Button>}
      </div>
      <ErrorMessage message={result?.error ?? ""} />
      {!result && <p className="loading" role="status">Loading records…</p>}
      {items && !items.records.length && <Empty>{personal && !workspace.actor.staff_id ? "Ask an administrator to link your account to a staff profile." : "No records match these filters."}</Empty>}
      {items && items.records.length > 0 && <div className="table-scroll"><table className="data-table">
        <thead><tr>{columns.map(([key, label]) => <th key={label} aria-sort={filter.sort === key ? (filter.order === "asc" ? "ascending" : "descending") : undefined}>
          {key ? <button className="sort-button" onClick={() => setFilter({ ...filter, sort: key, page: 1, order: filter.sort === key && filter.order === "asc" ? "desc" : "asc" })}>
            {label}{filter.sort === key ? (filter.order === "asc" ? " ↑" : " ↓") : ""}</button> : label}
        </th>)}<th><span className="sr-only">Actions</span></th></tr></thead>
        <tbody>{items.records.map(entry => <tr key={entry.id}>
          <th scope="row">{entry.full_name}</th><td>{entry.centre}</td><td>{entry.team}</td><td><CategoryBadge label={entry.category} colour={entry.colour} /></td>
          <td>{date(entry.start_date)}</td><td>{date(entry.end_date)}</td><td>{durationText(entry)} · {dayCount(entry.days)}</td>
          <td>{entry.recorded_by}</td><td>{entry.updated_at ? date(new Intl.DateTimeFormat("sv-SE", { timeZone: workspace.settings.timeZone }).format(new Date(entry.updated_at))) : "—"}</td>
          <td><Button variant="ghost" onClick={() => actions.view(entry.id)}>View</Button></td>
        </tr>)}</tbody></table></div>}
      {items && <Pager page={filter.page} total={items.total} onPage={page => setFilter({ ...filter, page })} />}
    </section>
  </>;
}
