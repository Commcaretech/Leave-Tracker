import type { AccountRow, Actor, AuditRow, Category, Centre, Holiday, LeaveRow, Person, Settings, Shift, Staff, Team, Rule } from "./domain";

export type PageName = "dashboard" | "calendar" | "availability" | "my-leave" | "records" | "staff" | "users" | "settings";
export type Workspace = {
  actor: Actor; settings: Settings; today: string; people: Person[]; centres: Centre[]; teams: Team[]; categories: Category[];
};
export type Filter = { q: string; centre: string; team: string; staff: string; category: string; start: string; end: string; page: number; sort: string; order: "asc" | "desc" };
export const emptyFilter: Filter = { q: "", centre: "", team: "", staff: "", category: "", start: "", end: "", page: 1, sort: "start", order: "desc" };
export type ScheduleData = { records: LeaveRow[]; people: Person[]; holidays: Holiday[]; shifts: Shift[]; visibleShifts: Shift[] };
export type DashboardData = { active: number; away: LeaveRow[]; upcoming: LeaveRow[]; onLeave: number; remote: number; onsite: number; shifts: Shift[] };
export type RecordsData = { records: LeaveRow[]; total: number };
export type StaffData = { staff: Staff[]; total: number };
export type UsersData = { accounts: AccountRow[]; staff: Person[] };
export type SettingsData = { holidays: Holiday[]; rules: Rule[]; audit: AuditRow[]; auditTotal: number };
