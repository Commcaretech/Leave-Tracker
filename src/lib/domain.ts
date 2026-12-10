import { z } from "zod";

export const isoDate = z.iso.date().refine(date => date >= "1900-01-01" && date <= "2199-12-31", "Choose a date between 1900 and 2199.");
export const clock = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Enter a valid time.");
export const id = z.uuid();
export const roles = ["admin", "manager", "staff", "viewer"] as const;
export const durations = ["full", "am", "pm", "custom"] as const;
export const classifications = ["leave", "remote", "duty", "onsite"] as const;
export type Role = typeof roles[number];
export type Duration = typeof durations[number];
export type Classification = typeof classifications[number];
export const durationLabels: Record<Duration, string> = { full: "Full day", am: "AM", pm: "PM", custom: "Custom hours" };
export const roleLabels: Record<Role, string> = { admin: "Administrator", manager: "Manager", staff: "Staff", viewer: "Viewer" };
export const classificationLabels: Record<Classification, string> = { leave: "On leave", remote: "Working remotely", duty: "Away on duty", onsite: "On-site" };
export const password = z.string().min(12, "Use at least 12 characters.").max(128);
export const email = z.string().trim().toLowerCase().max(254).pipe(z.email());
export const name = z.string().trim().min(1, "Enter a name.").max(120);
export const timeZone = z.string().max(80).refine(value => {
  try { new Intl.DateTimeFormat("en", { timeZone: value }); return true; } catch { return false; }
}, "Enter an IANA time zone such as Asia/Singapore.");
export const workSchedule = z.object({
  days: z.array(z.number().int().min(0).max(6)).min(1).max(7),
  start: clock,
  end: clock,
}).refine(value => value.end > value.start, "Working hours must end after they start.");
export const settingsSchema = z.object({
  organisation: name,
  appName: name,
  logo: z.string().max(180000).refine(value => !value || /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(value), "Upload a PNG, JPG or WebP image."),
  calendarView: z.enum(["month", "week", "day", "agenda"]),
  firstDay: z.number().int().min(0).max(6),
  dateFormat: z.enum(["DD/MM/YYYY", "YYYY-MM-DD", "MM/DD/YYYY"]),
  timeZone,
  schedule: workSchedule,
  countNonWorking: z.boolean(),
  sessionHours: z.number().int().min(1).max(168),
});
export type Settings = z.infer<typeof settingsSchema>;
export type Schedule = z.infer<typeof workSchedule>;
export const defaults: Settings = {
  organisation: "Staff Workspace", appName: "Leave Tracker", logo: "", calendarView: "month",
  firstDay: 1, dateFormat: "DD/MM/YYYY", timeZone: "Asia/Singapore",
  schedule: { days: [1, 2, 3, 4, 5], start: "09:00", end: "18:00" },
  countNonWorking: false, sessionHours: 48,
};
export type Person = { id: string; full_name: string; centre_id: string; team_id: string; centre: string; team: string; active: boolean; schedule: Schedule | null; employment_start: string | null };
export type Staff = Person & { staff_code: string | null; email: string | null; designation: string | null; account_status: string | null };
export type Category = { id: string; name: string; code: string; colour: string; classification: Classification; sensitive: boolean; active: boolean };
export type Centre = { id: string; name: string; active: boolean };
export type Team = Centre & { centre_id: string };
export type Holiday = { id: string; date: string; name: string; centre_id: string | null; active: boolean };
export type Rule = { team_id: string; minimum: number; maximum_away: number; percentage: number; active: boolean };
export type Actor = { id: string; name: string; email: string; role: Role; staff_id: string | null; teams: string[] };
export type AccountRow = { id: string; name: string; email: string; role: Role; staff_id: string | null; team_ids: string[]; active: boolean; last_login: string | null; pending: boolean };
export type AuditRow = { id: string; actor: string | null; action: string; entity_type: string; entity_id: string; created_at: string; metadata: Record<string, string | number | boolean> };
export type WindowEntry = { id: string; staff_id: string; start_date: string; end_date: string; duration_type: Duration; start_minute: number; end_minute: number; classification: Classification };
export type LeaveRow = WindowEntry & {
  leave_type_id: string; full_name: string; centre: string; team: string; centre_id: string; team_id: string;
  category: string; code: string; colour: string; public_remarks: string | null; private_reason?: string | null;
  updated_at?: string; recorded_by?: string; revision?: number; editable: boolean; days: number; expected_return: string;
};
export type Shift = { date: string; team_id: string; team: string; period: "AM" | "PM"; expected: number; leave: number; remote: number; duty: number; onsite: number; away: number; status: "normal" | "warning" | "critical" };

export const halfBoundary = 13 * 60;
export const minutes = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3));
export const timeText = (minute: number) => [Math.floor(minute / 60), minute % 60].map(part => String(part).padStart(2, "0")).join(":");
export const addDays = (date: string, days: number) => new Date(Date.parse(date + "T00:00:00Z") + days * 86400000).toISOString().slice(0, 10);
export const weekday = (date: string) => new Date(date + "T00:00:00Z").getUTCDay();
export const weekStart = (date: string, firstDay = 1) => addDays(date, -((weekday(date) - firstDay + 7) % 7));
export const monthEnd = (date: string) => addDays(new Date(Date.UTC(Number(date.slice(0, 4)), Number(date.slice(5, 7)), 1)).toISOString().slice(0, 10), -1);
export function dateRange(start: string, end: string) {
  const days: string[] = [];
  for (let day = start; day <= end; day = addDays(day, 1)) days.push(day);
  return days;
}
export function todayIn(zone: string, now = new Date()) {
  const parts = new Intl.DateTimeFormat("en", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(now);
  return ["year", "month", "day"].map(type => parts.find(part => part.type === type)?.value).join("-");
}
export function displayDate(date: string, format = defaults.dateFormat) {
  const [year, month, day] = date.slice(0, 10).split("-");
  if (format === "YYYY-MM-DD") return date.slice(0, 10);
  return (format === "MM/DD/YYYY" ? [month, day, year] : [day, month, year]).join("/");
}
export const shortDay = (date: string) => new Intl.DateTimeFormat("en-GB", { weekday: "short", timeZone: "UTC" }).format(new Date(date + "T00:00:00Z"));

export function windowFor(duration: Duration, start?: string, end?: string): [number, number] {
  if (duration === "custom" && start && end) return [minutes(start), minutes(end)];
  if (duration === "am") return [0, halfBoundary];
  if (duration === "pm") return [halfBoundary, 1440];
  return [0, 1440];
}

export function intersects(aStart: number, aEnd: number, bStart: number, bEnd: number) {
  return aStart < bEnd && bStart < aEnd;
}
export function isWorking(person: Person, date: string, settings: Settings, holidays: Holiday[]) {
  return (!person.employment_start || person.employment_start <= date)
    && (person.schedule ?? settings.schedule).days.includes(weekday(date))
    && !holidays.some(holiday => holiday.active && holiday.date === date && (!holiday.centre_id || holiday.centre_id === person.centre_id));
}

export function leaveDuration(entry: WindowEntry, person: Person, settings: Settings, holidays: Holiday[]) {
  if (entry.duration_type === "custom") {
    const schedule = person.schedule ?? settings.schedule;
    const from = minutes(schedule.start);
    const until = minutes(schedule.end);
    const covered = isWorking(person, entry.start_date, settings, holidays)
      ? Math.max(0, Math.min(entry.end_minute, until) - Math.max(entry.start_minute, from))
      : settings.countNonWorking ? Math.min(until - from, entry.end_minute - entry.start_minute) : 0;
    return Math.round(covered / (until - from) * 100) / 100;
  }
  const days = dateRange(entry.start_date, entry.end_date).filter(day => settings.countNonWorking || isWorking(person, day, settings, holidays)).length;
  return entry.duration_type === "full" ? days : days / 2;
}

export function nextWorkingDay(after: string, person: Person, settings: Settings, holidays: Holiday[]) {
  const followingDay = addDays(after, 1);
  let candidate = person.employment_start && person.employment_start > followingDay ? person.employment_start : followingDay;
  while (!isWorking(person, candidate, settings, holidays)) candidate = addDays(candidate, 1);
  return candidate;
}

export function expectedReturn(entry: WindowEntry, person: Person, settings: Settings, holidays: Holiday[]) {
  const work = person.schedule ?? settings.schedule;
  if (isWorking(person, entry.end_date, settings, holidays) && entry.end_minute < minutes(work.end)) return entry.end_date;
  return nextWorkingDay(entry.end_date, person, settings, holidays);
}

export function computeStaffing(dates: string[], people: Person[], entries: WindowEntry[], settings: Settings, holidays: Holiday[], rules: Rule[]): Shift[] {
  const teams = Map.groupBy(people.filter(person => person.active), person => person.team_id);
  const byPerson = Map.groupBy(entries, entry => entry.staff_id);
  const byTeam = new Map(rules.filter(rule => rule.active).map(rule => [rule.team_id, rule]));
  return dates.flatMap(date => [...teams].flatMap(([teamId, members]) => {
    const working = members.filter(person => isWorking(person, date, settings, holidays));
    return (["AM", "PM"] as const).flatMap(period => {
      const [start, end] = windowFor(period === "AM" ? "am" : "pm");
      const totals = { expected: 0, leave: 0, remote: 0, duty: 0, onsite: 0 };
      for (const person of working) {
        const schedule = person.schedule ?? settings.schedule;
        const from = Math.max(start, minutes(schedule.start));
        const until = Math.min(end, minutes(schedule.end));
        if (from >= until) continue;
        const records = (byPerson.get(person.id) ?? []).filter(entry =>
          entry.start_date <= date && entry.end_date >= date && intersects(from, until, entry.start_minute, entry.end_minute));
        // Use the most restrictive status for a portion of the shift, and count each person once.
        const classification = (["leave", "duty", "remote"] as const).find(kind => records.some(entry => entry.classification === kind)) ?? "onsite";
        totals.expected++;
        totals[classification]++;
      }
      if (!totals.expected) return [];
      const away = totals.expected - totals.onsite;
      const rule = byTeam.get(teamId);
      let status: Shift["status"] = "normal";
      if (rule && totals.onsite < rule.minimum) status = "critical";
      else if (away > 0 && (rule ? away > rule.maximum_away || away / totals.expected * 100 >= rule.percentage : away >= 2)) status = "warning";
      return [{ ...totals, date, team_id: teamId, team: members[0].team, period, away, status }];
    });
  }));
}

export function canManageStaff(actor: Actor, teamId: string) {
  return actor.role === "admin" || (actor.role === "manager" && actor.teams.includes(teamId));
}
export function canEditLeave(actor: Actor, person: Pick<Person, "id" | "team_id">) {
  return canManageStaff(actor, person.team_id) || (actor.role !== "viewer" && actor.staff_id === person.id);
}
export function canAddLeave(actor: Actor, person: Pick<Person, "id" | "active">) {
  return person.active && actor.role !== "viewer" && actor.staff_id === person.id;
}
export function canReadPrivate(actor: Actor, person: Pick<Person, "id" | "team_id">) {
  return canManageStaff(actor, person.team_id) || (actor.role !== "viewer" && actor.staff_id === person.id);
}

export function csvCell(value: unknown) {
  const text = String(value ?? "");
  const safe = /^[\s\p{Cc}]*[=+\-@]/u.test(text) || /^[\t\r\n]/.test(text) ? "'" + text : text;
  return '"' + safe.replaceAll('"', '""') + '"';
}
