import test from "node:test";
import assert from "node:assert/strict";
import { addDays, canAddLeave, canEditLeave, canReadPrivate, computeStaffing, csvCell, defaults, intersects, leaveDuration, nextWorkingDay, todayIn, windowFor, type Actor, type Holiday, type Person, type WindowEntry } from "../src/lib/domain";

const date = "2026-12-07";
const person: Person = { id: "A", team_id: "team", centre_id: "centre", active: true,
  full_name: "A", centre: "Centre", team: "Team", schedule: null, employment_start: null };
const personB = { ...person, id: "B" };
const record: WindowEntry = { id: "leave", staff_id: "A", start_date: date, end_date: date,
  duration_type: "am", start_minute: 0, end_minute: 780, classification: "leave" };
const holiday: Holiday = { id: "holiday", date, name: "Holiday", centre_id: "centre", active: true };
const actor: Actor = { id: "role", name: "Tester", email: "tester@example.test", role: "staff", staff_id: "A", teams: [] };

test("Singapore dates cross midnight independently of the host and retain leap days", () => {
  const time = new Date("2028-02-28T16:30:00.000Z");
  assert.equal(todayIn("Asia/Singapore", time), "2028-02-29");
  assert.equal(todayIn("America/Los_Angeles", time), "2028-02-28");
  assert.equal(addDays("2028-02-29", 1), "2028-03-01");
});

test("working-day duration and return dates respect weekends and centre holidays", () => {
  const entry: WindowEntry = { ...record, start_date: "2026-12-04", end_date: date, duration_type: "full" };
  assert.equal(leaveDuration(entry, person, defaults, [holiday]), 1);
  assert.equal(leaveDuration(entry, person, { ...defaults, countNonWorking: true }, [holiday]), 4);
  assert.equal(nextWorkingDay("2026-12-04", person, defaults, [holiday]), "2026-12-08");
  assert.equal(nextWorkingDay("2026-12-04", { ...person, centre_id: "other" }, defaults, [holiday]), date);
  assert.equal(leaveDuration(record, person, defaults, []), 0.5);
  assert.equal(leaveDuration({ ...record, duration_type: "custom", start_minute: 480, end_minute: 630 }, person, defaults, []), 0.17);
});

test("adjacent AM and PM intervals are permitted while custom time can overlap", () => {
  assert.equal(intersects(...windowFor("am"), ...windowFor("pm")), false);
  assert.equal(intersects(...windowFor("full"), ...windowFor("pm")), true);
  assert.equal(intersects(...windowFor("am"), ...windowFor("custom", "12:30", "13:30")), true);
});

test("availability uses working hours, team rules and distinct remote and leave counts", () => {
  const remote: WindowEntry = { ...record, id: "WFH", staff_id: "B", duration_type: "pm", start_minute: 780, end_minute: 1440, classification: "remote" };
  const rule = { team_id: "team", minimum: 2, maximum_away: 1, percentage: 50, active: true };
  const [am, pm] = computeStaffing([date], [person, personB], [record, remote], defaults, [], [rule]);
  assert.deepEqual([am.leave, am.remote, am.onsite, am.status], [1, 0, 1, "critical"]);
  assert.deepEqual([pm.leave, pm.remote, pm.onsite, pm.status], [0, 1, 1, "critical"]);
  const early = { ...person, schedule: { days: [1], start: "08:00", end: "12:00" } };
  assert.equal(computeStaffing([date], [early], [], defaults, [], []).length, 1);
  assert.equal(computeStaffing([date], [early], [], defaults, [holiday], []).length, 0);
});

test("roles and private reasons respect ownership, team scope and read-only access", () => {
  assert.equal(canEditLeave(actor, person), true);
  assert.equal(canEditLeave(actor, personB), false);
  assert.equal(canReadPrivate(actor, personB), false);
  assert.equal(canEditLeave({ ...actor, role: "manager", teams: ["team"] }, personB), true);
  assert.equal(canReadPrivate({ ...actor, role: "manager", teams: ["other"] }, personB), false);
  assert.equal(canReadPrivate({ ...actor, role: "viewer" }, person), false);
  assert.equal(canEditLeave({ ...actor, role: "viewer" }, person), false);
  for (const role of ["staff", "manager", "admin"] as const) {
    const signedIn = { ...actor, role, teams: ["team"] };
    assert.equal(canAddLeave(signedIn, person), true);
    assert.equal(canAddLeave(signedIn, personB), false);
    assert.equal(canAddLeave(signedIn, { ...person, active: false }), false);
  }
  assert.equal(canAddLeave({ ...actor, role: "viewer" }, person), false);
});

test("CSV quoting neutralises spreadsheet formulas and preserves delimiters", () => {
  assert.equal(csvCell('A, "B"'), '"A, ""B"""');
  assert.equal(csvCell(" =HYPERLINK()"), "\"' =HYPERLINK()\"");
});
