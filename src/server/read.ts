import { z } from "zod";
import { addDays, canEditLeave, computeStaffing, csvCell, dateRange, displayDate, durationLabels, expectedReturn, id, intersects, isWorking, isoDate, leaveDuration, minutes, timeText, todayIn, weekStart,
  type Actor, type AuditRow, type AccountRow, type Category, type Centre, type Holiday, type LeaveRow, type Person, type Rule, type Settings, type Staff, type Team, type WindowEntry } from "@/lib/domain";
import { emptyFilter, type Filter } from "@/lib/contracts";
import { requireAdmin } from "./auth";
import { db, RequestError, sql, type Database } from "./db";

const textId = z.union([id, z.literal("")]);
const sorts = { name: "s.full_name", centre: "c.name", team: "t.name", category: "category", start: "e.start_date", end: "e.end_date", updated: "e.updated_at", recorded: "u.name" } as const;
const filterSchema = z.object({
  q: z.string().trim().max(120), centre: textId, team: textId, staff: textId, category: z.union([textId, z.literal("masked")]),
  start: z.union([isoDate, z.literal("")]), end: z.union([isoDate, z.literal("")]),
  page: z.coerce.number().int().min(1).max(1000000), sort: z.enum(Object.keys(sorts) as [keyof typeof sorts]),
  order: z.enum(["asc", "desc"]),
}).refine(filter => !filter.start || !filter.end || filter.start <= filter.end, "The end date must be on or after the start date.");

export function parseFilter(query: URLSearchParams) {
  return filterSchema.parse(Object.fromEntries(Object.entries(emptyFilter).map(([key, value]) => [key, query.get(key) ?? value])));
}

const staffColumns = sql`s.id, s.full_name, s.centre_id, s.team_id, c.name AS centre, t.name AS team, s.active,
  s.schedule, s.employment_start::text AS employment_start`;
const staffFrom = sql`FROM staff s JOIN teams t ON t.id = s.team_id JOIN centres c ON c.id = s.centre_id`;
const leaveFrom = sql`FROM leave_entries e JOIN staff s ON s.id = e.staff_id JOIN teams t ON t.id = s.team_id
  JOIN centres c ON c.id = s.centre_id JOIN leave_types lt ON lt.id = e.leave_type_id JOIN users u ON u.id = e.created_by`;
const windowColumns = sql`e.id, e.staff_id, e.start_date::text, e.end_date::text, e.duration_type, e.start_minute, e.end_minute`;
const like = (query: string) => "%" + query.replace(/[\\%_]/g, "\\$&") + "%";

export const assignedTeams = (actor: Actor) => actor.role === "admin" ? sql`true`
  : actor.role === "manager" ? sql`s.team_id = ANY(${actor.teams}::uuid[])` : sql`false`;
const privateAllowed = (actor: Actor) => actor.role === "viewer"
  ? sql`false` : sql`(${assignedTeams(actor)} OR s.id = ${actor.staff_id}::uuid)`;

export async function directory(actor: Actor, config: Settings) {
  const [active, centres, teams, categories] = await Promise.all([
    sql<Person>`SELECT s.id, s.full_name, s.centre_id, s.team_id, c.name AS centre, t.name AS team, s.active,
      NULL AS schedule, NULL AS employment_start
      ${staffFrom} WHERE s.active OR ${assignedTeams(actor)} OR s.id = ${actor.staff_id}::uuid
      ORDER BY s.full_name, s.id`.execute(db),
    sql<Centre>`SELECT id, name, active FROM centres ORDER BY name`.execute(db),
    sql<Team>`SELECT id, name, centre_id, active FROM teams ORDER BY name`.execute(db),
    sql<Category>`SELECT * FROM leave_types ORDER BY name`.execute(db),
  ]);
  return { actor, settings: config, today: todayIn(config.timeZone), people: active.rows,
    centres: centres.rows, teams: teams.rows, categories: categories.rows };
}

export async function holidays(database: Database = db, start?: string, end?: string) {
  return (await sql<Holiday>`SELECT id, date::text, name, centre_id, active FROM public_holidays
    WHERE (${start ?? null}::date IS NULL OR date >= ${start ?? null}::date)
      AND (${end ?? null}::date IS NULL OR date <= ${end ?? null}::date) ORDER BY date, name`.execute(database)).rows;
}

const activeRoster = (team?: string, centre?: string) => sql`s.active
  AND (${team ?? null}::uuid IS NULL OR s.team_id = ${team ?? null}::uuid)
  AND (${centre ?? null}::uuid IS NULL OR s.centre_id = ${centre ?? null}::uuid)`;

export async function roster(database: Database, team?: string, centre?: string) {
  return (await sql<Person>`SELECT ${staffColumns} ${staffFrom}
    WHERE ${activeRoster(team, centre)}
      ORDER BY c.name, t.name, s.full_name, s.id`.execute(database)).rows;
}

export async function staffingRules(database: Database = db) {
  return (await sql<Rule>`SELECT * FROM staffing_rules ORDER BY team_id`.execute(database)).rows;
}

export async function windows(database: Database, start: string, end: string, personIds: string[]) {
  if (!personIds.length) return [];
  return (await sql<WindowEntry>`SELECT ${windowColumns}, lt.classification
    FROM leave_entries e JOIN leave_types lt ON lt.id = e.leave_type_id
    WHERE e.deleted_at IS NULL AND e.staff_id = ANY(${personIds}::uuid[])
      AND e.start_date <= ${end}::date AND e.end_date >= ${start}::date`.execute(database)).rows;
}

type InternalRow = LeaveRow & { schedule: Person["schedule"]; active: boolean; employment_start: string | null };
type Scope = "shared" | "my" | "records";

function leavePredicate(actor: Actor, filter: Filter, scope: Scope) {
  const scopePredicate = scope === "my" ? sql`s.id = ${actor.staff_id}::uuid`
    : scope === "records" ? assignedTeams(actor) : sql`true`;
  const canSeeCategory = sql`(NOT lt.sensitive OR ${privateAllowed(actor)})`;
  return sql`e.deleted_at IS NULL AND ${scopePredicate}
    AND (${filter.start || null}::date IS NULL OR e.end_date >= ${filter.start || null}::date)
    AND (${filter.end || null}::date IS NULL OR e.start_date <= ${filter.end || null}::date)
    AND (${filter.centre || null}::uuid IS NULL OR s.centre_id = ${filter.centre || null}::uuid)
    AND (${filter.team || null}::uuid IS NULL OR s.team_id = ${filter.team || null}::uuid)
    AND (${filter.staff || null}::uuid IS NULL OR s.id = ${filter.staff || null}::uuid)
    AND (${!filter.category} OR CASE WHEN NOT ${canSeeCategory} THEN ${filter.category === "masked"}
      ELSE lt.id::text = ${filter.category} END)
    AND (${!filter.q} OR s.full_name ILIKE ${like(filter.q)} OR
      (CASE WHEN ${canSeeCategory} THEN lt.name ELSE 'On Leave' END) ILIKE ${like(filter.q)})`;
}

function leaveColumns(actor: Actor, scope: Scope, detail: boolean) {
  const allowed = privateAllowed(actor);
  return sql`${windowColumns},
    CASE WHEN NOT lt.sensitive OR ${allowed} THEN lt.id::text ELSE 'masked' END AS leave_type_id,
    CASE WHEN NOT lt.sensitive OR ${allowed} THEN lt.name ELSE 'On Leave' END AS category,
    CASE WHEN NOT lt.sensitive OR ${allowed} THEN lt.code ELSE 'LV' END AS code,
    CASE WHEN NOT lt.sensitive OR ${allowed} THEN lt.colour ELSE '#525d70' END AS colour,
    CASE WHEN NOT lt.sensitive OR ${allowed} THEN lt.classification ELSE 'leave' END AS classification,
    s.full_name, c.name AS centre, t.name AS team, s.centre_id, s.team_id, s.schedule, s.active,
    s.employment_start::text AS employment_start,
    ${detail ? sql`e.public_remarks, CASE WHEN ${allowed} THEN e.private_reason END AS private_reason, e.revision,` : sql`null::text AS public_remarks,`}
    ${scope !== "shared" ? sql`u.name AS recorded_by, e.updated_at,` : sql``}
    (${allowed}) AS permitted_private`;
}

function present(row: InternalRow & { permitted_private?: boolean }, actor: Actor, config: Settings, allHolidays: Holiday[]): LeaveRow {
  const { schedule, active, employment_start, permitted_private, private_reason, ...visible } = row;
  const person = { ...row, id: row.staff_id, schedule, active, employment_start };
  return { ...visible, ...(permitted_private && private_reason !== undefined ? { private_reason } : {}),
    editable: canEditLeave(actor, person),
    days: leaveDuration(row, person, config, allHolidays),
    expected_return: expectedReturn(row, person, config, allHolidays) };
}

const pageSize = 25;

export async function leaveRecords(actor: Actor, filter: Filter, scope: Scope, config: Settings, csv = false) {
  if (scope === "records" && actor.role !== "admin" && actor.role !== "manager") throw new RequestError("Records access is restricted.", 403);
  if (scope === "my" && actor.role === "viewer") throw new RequestError("Personal leave is restricted.", 403);
  const predicate = leavePredicate(actor, filter, scope);
  const sort = sorts[filter.sort as keyof typeof sorts];
  const paging = scope === "shared" ? sql`` : csv ? sql`LIMIT 10001` : sql`LIMIT ${pageSize} OFFSET ${(filter.page - 1) * pageSize}`;
  const [data, count] = await Promise.all([
    sql<InternalRow>`SELECT ${leaveColumns(actor, scope, false)} ${leaveFrom} WHERE ${predicate}
      ORDER BY ${sql.raw(sort)} ${sql.raw(filter.order)}, e.id ${paging}`.execute(db),
    scope === "shared" || csv ? null : sql<{ total: number }>`SELECT count(*)::int AS total ${leaveFrom} WHERE ${predicate}`.execute(db),
  ]);
  if (csv && data.rows.length > 10000) throw new RequestError("Narrow the date range to export at most 10,000 records.");
  const allHolidays = data.rows.length ? await holidays(db, data.rows.reduce((min, row) => row.start_date < min ? row.start_date : min, data.rows[0].start_date)) : [];
  return { records: data.rows.map(row => present(row, actor, config, allHolidays)), total: count?.rows[0].total ?? data.rows.length };
}

export async function leaveDetail(actor: Actor, entryId: string, config: Settings) {
  const { rows } = await sql<InternalRow>`SELECT ${leaveColumns(actor, "shared", true)} ${leaveFrom}
    WHERE e.id = ${id.parse(entryId)} AND e.deleted_at IS NULL`.execute(db);
  if (!rows[0]) throw new RequestError("This leave entry is unavailable.", 404);
  const allHolidays = await holidays(db, rows[0].start_date);
  return present(rows[0], actor, config, allHolidays);
}

async function scheduleInputs(actor: Actor, filter: Filter, config: Settings) {
  const { start, end } = filter;
  if (!start || !end || end > addDays(start, 62)) throw new RequestError("Choose a scheduling period of up to 63 days.");
  const team = filter.team || undefined;
  const centre = filter.centre || undefined;
  const [allPeople, allHolidays, rules, records, entries] = await Promise.all([
    roster(db, team, centre), holidays(db, start, end), staffingRules(),
    leaveRecords(actor, filter, "shared", config),
    sql<WindowEntry>`SELECT ${windowColumns}, lt.classification
      FROM leave_entries e JOIN leave_types lt ON lt.id = e.leave_type_id JOIN staff s ON s.id = e.staff_id
      WHERE e.deleted_at IS NULL AND ${activeRoster(team, centre)}
        AND e.start_date <= ${end}::date AND e.end_date >= ${start}::date`.execute(db),
  ]);
  return { allPeople, allHolidays, rules, records: records.records, entries: entries.rows };
}

export async function scheduleData(actor: Actor, filter: Filter, config: Settings) {
  const { start, end } = filter;
  const { allPeople, allHolidays, rules, records, entries } = await scheduleInputs(actor, filter, config);
  const people = allPeople.filter(person => (!filter.staff || person.id === filter.staff)
    && (!filter.q || person.full_name.toLowerCase().includes(filter.q.toLowerCase())));
  const dates = dateRange(start, end);
  const shifts = computeStaffing(dates, allPeople, entries, config, allHolidays, rules);
  const visibleShifts = people.length === allPeople.length ? shifts : computeStaffing(dates, people, entries, config, allHolidays, rules);
  return { records, shifts, visibleShifts, people: people.map(person => ({ ...person, schedule: null, employment_start: null })),
    holidays: allHolidays.filter(holiday => holiday.active && (!filter.centre || !holiday.centre_id || holiday.centre_id === filter.centre)),
    nonWorking: Object.fromEntries(people.map(person => [person.id, dates.filter(date => !isWorking(person, date, config, allHolidays))])) };
}

export async function dashboard(actor: Actor, config: Settings) {
  const today = todayIn(config.timeZone);
  const week = weekStart(today, config.firstDay);
  const { allPeople: people, allHolidays, rules, records, entries } = await scheduleInputs(actor,
    { ...emptyFilter, start: today, end: addDays(today, 14) }, config);
  const peopleById = new Map(people.map(person => [person.id, person]));
  const away = records.filter(entry => {
    const person = peopleById.get(entry.staff_id);
    if (!person || entry.start_date > today || entry.end_date < today || entry.classification === "onsite") return false;
    const schedule = person.schedule ?? config.schedule;
    return isWorking(person, today, config, allHolidays)
      && intersects(entry.start_minute, entry.end_minute, minutes(schedule.start), minutes(schedule.end));
  });
  const byPerson = Map.groupBy(entries, entry => entry.staff_id);
  const totals = { onLeave: 0, remote: 0, onsite: 0 };
  for (const person of people) {
    const shifts = computeStaffing([today], [person], byPerson.get(person.id) ?? [], config, allHolidays, []);
    if (shifts.some(shift => shift.leave)) totals.onLeave++;
    if (shifts.some(shift => shift.remote)) totals.remote++;
    if (shifts.length && shifts.every(shift => shift.onsite)) totals.onsite++;
  }
  return { active: people.length, away, ...totals,
    upcoming: records.filter(entry => peopleById.has(entry.staff_id) && entry.start_date > today && entry.classification !== "onsite")
      .sort((a, b) => a.start_date.localeCompare(b.start_date)),
    shifts: computeStaffing(dateRange(today, addDays(week, 6)), people, entries, config, allHolidays, rules) };
}

export async function staffDirectory(actor: Actor, filter: Filter, status: string | null = null) {
  if (actor.role !== "admin" && actor.role !== "manager") throw new RequestError("Staff management access is restricted.", 403);
  const active = status === "active" ? true : status === "inactive" ? false : null;
  const predicate = sql`${assignedTeams(actor)} AND (${active}::boolean IS NULL OR s.active = ${active})
    AND
    (${!filter.q} OR s.full_name ILIKE ${like(filter.q)} OR s.email ILIKE ${like(filter.q)} OR s.staff_code ILIKE ${like(filter.q)})
    AND (${filter.centre || null}::uuid IS NULL OR s.centre_id = ${filter.centre || null}::uuid)
    AND (${filter.team || null}::uuid IS NULL OR s.team_id = ${filter.team || null}::uuid)`;
  const [data, count] = await Promise.all([
    sql<Staff>`SELECT ${staffColumns}, s.staff_code, s.email, s.designation,
      CASE WHEN u.id IS NULL THEN NULL WHEN NOT u.active THEN 'Disabled'
        WHEN a.id IS NULL THEN 'Password not set' ELSE 'Active' END AS account_status
      ${staffFrom} LEFT JOIN users u ON u.staff_id = s.id
      LEFT JOIN account a ON a."userId" = u.id AND a."providerId" = 'credential'
      WHERE ${predicate} ORDER BY s.full_name, s.id LIMIT ${pageSize} OFFSET ${(filter.page - 1) * pageSize}`.execute(db),
    sql<{ total: number }>`SELECT count(*)::int AS total ${staffFrom} WHERE ${predicate}`.execute(db),
  ]);
  return { staff: data.rows, total: count.rows[0].total };
}

export async function usersData(actor: Actor) {
  requireAdmin(actor);
  const [accounts, people] = await Promise.all([
    sql<AccountRow>`SELECT u.id, u.name, u.email, u.role, u.staff_id, u.active, u.last_login,
      ARRAY(SELECT team_id FROM manager_team_assignments WHERE user_id = u.id) AS team_ids,
      NOT EXISTS(SELECT 1 FROM account WHERE "userId" = u.id AND "providerId" = 'credential') AS pending
      FROM users u ORDER BY name, id`.execute(db),
    sql<Person>`SELECT ${staffColumns} ${staffFrom} ORDER BY s.full_name, s.id`.execute(db),
  ]);
  return { accounts: accounts.rows, staff: people.rows };
}

export async function settingsData(actor: Actor, page: number) {
  requireAdmin(actor);
  const [allHolidays, rules, auditRows, count] = await Promise.all([
    holidays(), staffingRules(),
    sql<AuditRow>`SELECT a.id::text, u.name AS actor, a.action, a.entity_type, a.entity_id, a.created_at, a.metadata
      FROM audit_logs a LEFT JOIN users u ON u.id = a.user_id
      ORDER BY a.id DESC LIMIT 25 OFFSET ${(page - 1) * 25}`.execute(db),
    sql<{ total: number }>`SELECT count(*)::int AS total FROM audit_logs`.execute(db),
  ]);
  return { holidays: allHolidays, rules, audit: auditRows.rows, auditTotal: count.rows[0].total };
}

export async function exportRecords(actor: Actor, filter: Filter, config: Settings) {
  const { records } = await leaveRecords(actor, filter, "records", config, true);
  return [
    ["Staff", "Centre", "Team", "Category", "Start date", "End date", "Duration", "Working days", "Recorded by", "Updated (UTC)"],
    ...records.map(entry => [entry.full_name, entry.centre, entry.team, entry.category, displayDate(entry.start_date, config.dateFormat),
      displayDate(entry.end_date, config.dateFormat), entry.duration_type === "custom" ? timeText(entry.start_minute) + "–" + timeText(entry.end_minute) : durationLabels[entry.duration_type],
      entry.days, entry.recorded_by, entry.updated_at ? new Date(entry.updated_at).toISOString() : ""]),
  ].map(row => row.map(csvCell).join(",")).join("\r\n");
}
