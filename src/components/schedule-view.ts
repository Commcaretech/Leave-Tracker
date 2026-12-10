import type { ScheduleData } from "@/lib/contracts";
import type { Shift } from "@/lib/domain";

export const dateLimits = { start: "1900-02-01", end: "2199-11-30" };
export const calendarViews = { month: "dayGridMonth", week: "dayGridWeek", day: "dayGridDay", agenda: "listWeek" } as const;

export function holidaysOn(data: ScheduleData | undefined, date: string) {
  return data?.holidays.filter(holiday => holiday.date === date) ?? [];
}

export function severity(shifts: Shift[]) {
  return shifts.some(shift => shift.status === "critical") ? "critical" : shifts.some(shift => shift.status === "warning") ? "warning" : "normal";
}
