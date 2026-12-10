import { test, expect, request, type APIRequestContext, type APIResponse } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import { readFile, rm } from "node:fs/promises";
import { Client } from "pg";
import { addDays, todayIn, weekStart, type AccountRow, type Actor, type Category, type Centre, type Holiday, type LeaveRow, type Staff, type Team } from "../src/lib/domain";

const origin = "http://localhost:3319";
const password = process.env.LEAVE_TEST_PASSWORD ?? ("Test only " + randomUUID());
const today = todayIn("Asia/Singapore");
const monday = weekStart(today);
const target = addDays(monday, 9);
const secretReason = "test private reason";
const paths = "/api/tracker/";
const post = (client: APIRequestContext, action: string, data: unknown) => client.post(paths + action, { data, headers: { origin } });
const get = (client: APIRequestContext, path: string) => client.get(paths + path);

async function json<T>(response: APIResponse): Promise<T> {
  expect(response.ok(), await response.text()).toBeTruthy();
  return response.json();
}
async function login(client: APIRequestContext, email: string) {
  await json(await client.post("/api/auth/sign-in/email", { data: { email, password }, headers: { origin } }));
}
async function newClient() { return request.newContext({ baseURL: origin }); }

const outbox = process.env.LEAVE_TEST_OUTBOX!;
async function messages() {
  const contents = await readFile(outbox, "utf8").catch(error => {
    if (error.code === "ENOENT") return "";
    throw error;
  });
  return contents.trim().split("\n").filter(Boolean).map(line => JSON.parse(line) as { to: string[]; text: string });
}
async function codeFor(email: string) {
  let code: string | undefined;
  await expect.poll(async () => {
    const message = (await messages()).findLast(item => item.to.includes(email));
    code = message?.text.match(/\b\d{8}\b/)?.[0];
    return code;
  }).toMatch(/^\d{8}$/);
  return code!;
}

test.afterAll(async () => { await rm(outbox, { force: true }); });

test("PostgreSQL-backed setup, access, leave workflows and responsive schedules", async ({ page, browser }, testInfo) => {
  const guest = await newClient();
  const admin = await newClient();
  const member = await newClient();
  const manager = await newClient();
  const viewer = await newClient();
  const charlieLogin = await newClient();
  const clients = [guest, admin, member, manager, viewer, charlieLogin];
  try {
    await expect(page.goto("/setup")).resolves.toBeTruthy();
    await expect(page.getByRole("heading", { name: "Create the first administrator" })).toBeVisible();
    expect((await get(guest, "dashboard")).status()).toBe(401);
    expect((await guest.post("/api/auth/sign-up/email", { data: {}, headers: { origin } })).status()).toBe(404);
    const form = { name: "Test Administrator", email: "owner@example.test", password, confirm: password };
    expect((await post(guest, "setup", { ...form, secret: "incorrect" })).status()).toBe(403);
    const attempts = await Promise.all([
      post(guest, "setup", { ...form, secret: process.env.INITIAL_SETUP_SECRET }),
      post(guest, "setup", { ...form, secret: process.env.INITIAL_SETUP_SECRET }),
    ]);
    expect(attempts.map(response => response.status()).sort()).toEqual([200, 404]);
    await page.goto("/setup");
    await expect(page.getByText("This page could not be found.")).toBeVisible();
    expect((await post(guest, "setup", { ...form, secret: process.env.INITIAL_SETUP_SECRET })).status()).toBe(404);
    await login(admin, form.email);
    const directory = await json<{ actor: Actor; today: string; centres: Centre[]; teams: Team[]; categories: Category[] }>(await get(admin, "directory"));
    expect(directory.today).toBe(today);
    const centre = directory.centres[0].id, team = directory.teams[0].id;
    await json(await post(admin, "team", { name: "Support", active: true, centre_id: centre }));
    const other = (await json<{ teams: Team[] }>(await get(admin, "directory"))).teams.find(item => item.name === "Support")!.id;
    const staffBody = { staff_code: "", email: "", designation: "Coordinator", employment_start: "", centre_id: centre, team_id: team, active: true, schedule: null };
    expect((await post(admin, "staff", { ...staffBody, full_name: "Duplicate entry" })).status()).toBe(400);
    async function createUser(name: string, email: string, role = "staff", teamIds: string[] = []) {
      const result = await json<{ id: string }>(await post(admin, "user", { name, email, role, active: true, team_ids: teamIds }));
      expect(result).not.toHaveProperty("link");
      return result.id;
    }
    const staffAccount = await createUser("Alice Example", "staff@example.test");
    const bobAccount = await createUser("Bob Example", "bob@example.test");
    const charlieAccount = await createUser("Charlie Example", "charlie@example.test");
    const assign = (user_id: string, team_id = team) => post(admin, "staff-assign", { user_id, team_id, centre_id: centre });
    const alice = await json<{ id: string }>(await assign(staffAccount));
    // Simulate a staff record that predates account-based assignments.
    const fixtureDb = new Client({ connectionString: process.env.TEST_DATABASE_URL });
    await fixtureDb.connect();
    const bob = await fixtureDb.query<{ id: string }>(
      "INSERT INTO staff (full_name, email, team_id, centre_id) VALUES ($1, $2, $3, $4) RETURNING id",
      ["Bob Example", "bob@example.test", team, centre],
    ).then(result => result.rows[0]).finally(() => fixtureDb.end());
    const charlie = await json<{ id: string }>(await assign(charlieAccount, other));
    expect((await assign(staffAccount)).status()).toBe(409);

    async function setPasswordAndLogin(client: APIRequestContext, email: string) {
      expect(await json(await post(guest, "password-reset-request", { email }))).toEqual({ ok: true });
      const code = await codeFor(email);
      await json(await post(guest, "password-reset", { email, code, password, confirm: password }));
      expect((await post(guest, "password-reset", { email, code, password, confirm: password })).status()).toBe(400);
      await login(client, email);
    }
    await createUser("Manager", "manager@example.test", "manager", [team]);
    await createUser("Viewer", "viewer@example.test", "viewer");
    await setPasswordAndLogin(member, "staff@example.test");
    await setPasswordAndLogin(manager, "manager@example.test");
    await setPasswordAndLogin(viewer, "viewer@example.test");
    await setPasswordAndLogin(charlieLogin, "charlie@example.test");
    expect((await post(manager, "staff-centre", { name: "Restricted centre" })).status()).toBe(403);
    expect((await post(manager, "staff-assign", { user_id: charlieAccount, centre_id: centre, team_id: team })).status()).toBe(403);
    expect(await json(await post(guest, "password-reset-request", { email: "unknown@example.test" }))).toEqual({ ok: true });
    expect((await messages()).map(item => item.to[0]).sort()).toEqual(["charlie@example.test", "manager@example.test", "staff@example.test", "viewer@example.test"]);
    expect((await post(admin, "user", { id: directory.actor.id, name: form.name, email: form.email, role: "viewer", staff_id: "", active: true, team_ids: [] })).status()).toBe(409);
    expect((await post(admin, "user", { id: directory.actor.id, name: form.name, email: form.email, role: "admin", staff_id: "", active: false, team_ids: [] })).status()).toBe(409);
    expect((await post(manager, "staff", { ...staffBody, team_id: other, id: charlie.id, full_name: "Reassigned Example" })).status()).toBe(403);
    expect((await post(manager, "staff", { ...staffBody, id: charlie.id, full_name: "Attempted transfer" })).status()).toBe(403);

    const category = (code: string) => directory.categories.find(item => item.code === code)!.id;
    const leave = { staff_id: alice.id, leave_type_id: category("MC"), start_date: today, end_date: today,
      duration_type: "am", private_reason: secretReason, public_remarks: "Out in the morning" };
    for (const client of [viewer, manager, admin]) {
      expect((await post(client, "leave", leave)).status()).toBe(403);
      expect((await post(client, "leave-preview", leave)).status()).toBe(403);
    }
    expect((await post(member, "leave", { ...leave, start_date: "2028-02-30", end_date: "2028-02-30" })).status()).toBe(400);
    expect((await post(member, "leave", { ...leave, duration_type: "custom", start_time: "14:00", end_time: "12:00" })).status()).toBe(400);
    expect((await member.post(paths + "leave", { data: leave, headers: { origin: "https://another.example" } })).status()).toBe(403);
    const concurrent = await Promise.all([post(member, "leave", leave), post(member, "leave", leave)]);
    expect(concurrent.map(response => response.status()).sort()).toEqual([200, 409]);
    const morning = await json<{ id: string }>(concurrent.find(response => response.ok())!);
    const afternoon = await json<{ id: string }>(await post(member, "leave", { ...leave, leave_type_id: category("WFH"), duration_type: "pm", private_reason: "" }));
    expect((await post(member, "leave", { ...leave, duration_type: "full" })).status()).toBe(409);
    const remoteBody = { ...leave, staff_id: bob.id, leave_type_id: category("WFH"), duration_type: "full", private_reason: "" };
    expect((await post(member, "leave", remoteBody)).status()).toBe(403);
    const legacyDb = new Client({ connectionString: process.env.TEST_DATABASE_URL });
    await legacyDb.connect();
    const remote = await legacyDb.query<{ id: string }>(
      `INSERT INTO leave_entries (staff_id, leave_type_id, start_date, end_date, duration_type, start_minute, end_minute, created_by, updated_by)
       VALUES ($1, $2, $3, $3, 'full', 0, 1440, $4, $4) RETURNING id`,
      [bob.id, remoteBody.leave_type_id, today, directory.actor.id],
    ).then(result => result.rows[0]).finally(() => legacyDb.end());
    expect((await assign(bobAccount)).status()).toBe(409);
    expect(await json(await post(admin, "staff-assign", { user_id: bobAccount, staff_id: bob.id }))).toEqual(bob);
    expect((await json<LeaveRow>(await get(admin, "detail?id=" + remote.id))).staff_id).toBe(bob.id);
    const multiDay = await json<{ id: string }>(await post(charlieLogin, "leave", { ...leave, staff_id: charlie.id, start_date: target, end_date: addDays(target, 2),
      duration_type: "full", leave_type_id: category("AL") }));
    const multiDayDetail = await json<LeaveRow>(await get(admin, "detail?id=" + multiDay.id));
    expect((await post(admin, "leave", { ...leave, id: multiDay.id, revision: multiDayDetail.revision })).status()).toBe(403);
    expect((await post(member, "leave", { ...remoteBody, id: remote.id })).status()).toBe(403);
    expect((await post(manager, "leave-delete", multiDay)).status()).toBe(403);
    expect((await post(viewer, "leave-delete", morning)).status()).toBe(403);
    expect((await get(viewer, "settings")).status()).toBe(403);
    expect((await get(member, "export")).status()).toBe(403);
    expect((await get(viewer, "staff")).status()).toBe(403);
    const detail = await json<LeaveRow>(await get(viewer, "detail?id=" + morning.id));
    expect(detail.category).toBe("On Leave");
    expect(detail.leave_type_id).toBe("masked");
    expect(detail).not.toHaveProperty("private_reason");
    const ownerDetail = await json<LeaveRow>(await get(member, "detail?id=" + morning.id));
    expect(ownerDetail.private_reason).toBe(secretReason);
    expect((await json<LeaveRow>(await get(manager, "detail?id=" + morning.id))).private_reason).toBe(secretReason);
    expect((await json<LeaveRow>(await get(manager, "detail?id=" + multiDay.id))).private_reason).toBeUndefined();
    const maskedFilter = await json<{ records: LeaveRow[] }>(await get(viewer, "calendar?start=" + today + "&end=" + today + "&category=" + category("MC")));
    expect(maskedFilter.records).toHaveLength(0);
    await json(await post(admin, "rule", { team_id: team, minimum: 2, maximum_away: 1, percentage: 50, active: true }));
    const staffingDate = addDays(monday, 7);
    const preview = await json<{ warnings: { status: string }[] }>(await post(member, "leave-preview", { ...leave, start_date: staffingDate, end_date: staffingDate }));
    expect(preview.warnings.some(warning => warning.status === "critical")).toBeTruthy();
    const summary = await json<{ onLeave: number; remote: number; onsite: number }>(await get(admin, "dashboard"));
    const isWeekday = today >= monday && today <= addDays(monday, 4);
    expect([summary.onLeave, summary.remote, summary.onsite]).toEqual(isWeekday ? [1, 2, 1] : [0, 0, 0]);
    if (process.env.LEAVE_MEASURE_LOADING === "1") {
      execFileSync(process.execPath, ["scripts/measure-loading.mjs"], {
        env: { ...process.env, LEAVE_BENCH_URL: origin, LEAVE_BENCH_EMAIL: form.email, LEAVE_BENCH_PASSWORD: password },
        stdio: "inherit",
      });
    }

    // Confirm the database records and one multi-day bar are visible in the real browser.
    await page.goto("/login");
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    await page.getByLabel("Email address").fill(form.email);
    await page.getByRole("button", { name: "Continue", exact: true }).click();
    await page.getByLabel("Password", { exact: true }).fill(password);
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    await expect(page).toHaveURL(/\/dashboard$/);
    await expect(page.getByRole("heading", { name: "Staff away today" })).toBeVisible();
    await expect(page.getByText(/working remotely today/)).toBeVisible();
    await page.getByRole("link", { name: "User Management", exact: true }).click();
    await page.getByRole("button", { name: "Create Account", exact: true }).click();
    const newAddress = "new.colleague@example.test";
    await page.getByLabel("Login email").fill(newAddress);
    await page.getByRole("button", { name: "Save changes" }).click();
    await expect(page.getByRole("row").filter({ hasText: newAddress })).toContainText("Password not set");
    expect((await messages()).some(item => item.to.includes(newAddress))).toBe(false);
    await page.getByRole("link", { name: "Staff Management", exact: true }).click();
    await page.getByRole("button", { name: "Add Centre", exact: true }).click();
    await page.getByLabel("Centre name").fill("North Centre");
    await page.getByRole("button", { name: "Save changes" }).click();
    await expect(page.getByRole("status").getByText("Centre added.")).toBeVisible();
    await page.getByRole("button", { name: "Assign User", exact: true }).click();
    await page.getByLabel("User account").selectOption({ label: "new.colleague · " + newAddress });
    const assignment = page.getByRole("dialog", { name: "Assign User" });
    await assignment.getByRole("combobox", { name: "Centre", exact: true }).selectOption({ label: "North Centre" });
    await expect(assignment.getByRole("combobox", { name: "Team", exact: true }).locator("option:checked")).toHaveText("General");
    await page.getByRole("button", { name: "Save changes" }).click();
    await expect(page.getByRole("row").filter({ hasText: newAddress })).toContainText("North Centre");
    await page.getByRole("link", { name: "User Management", exact: true }).click();
    await expect(page.getByRole("row").filter({ hasText: newAddress })).toContainText("North Centre");
    const firstLogin = await browser.newPage();
    try {
      await firstLogin.goto(origin + "/login");
      await firstLogin.getByRole("button", { name: "Sign in", exact: true }).click();
      await firstLogin.getByLabel("Email address").fill(newAddress);
      await firstLogin.getByRole("button", { name: "Continue", exact: true }).click();
      await firstLogin.getByRole("button", { name: "Reset password", exact: true }).click();
      await firstLogin.getByLabel("Email code").fill(await codeFor(newAddress));
      await firstLogin.getByLabel("New password", { exact: true }).fill(password);
      await firstLogin.getByLabel("Confirm password", { exact: true }).fill(password);
      await firstLogin.getByRole("button", { name: "Save password" }).click();
      await expect(firstLogin.getByText("Password saved. Sign in to continue.")).toBeVisible();
      await firstLogin.getByLabel("Password", { exact: true }).fill(password);
      await firstLogin.getByRole("button", { name: "Sign in", exact: true }).click();
      await expect(firstLogin).toHaveURL(/\/dashboard$/);
      await expect(firstLogin.getByRole("button", { name: "Add Leave" })).toBeVisible();
    } finally { await firstLogin.close(); }
    await page.getByRole("link", { name: "Leave Calendar", exact: true }).click();
    await expect(page.getByRole("heading", { name: "Leave Calendar" })).toBeVisible();
    await expect(page.locator(".calendar-event").filter({ hasText: "Bob Example" }).first()).toBeVisible();
    await expect(page.getByRole("button", { name: "Add Leave", exact: true })).toHaveCount(0);
    const aliceBars = page.locator(".calendar-event").filter({ hasText: "Alice Example" });
    const bobBar = page.locator(".calendar-event").filter({ hasText: "Bob Example" }).first();
    await expect(aliceBars).toHaveCount(2);
    const personColour = (element: Element) => getComputedStyle(element).getPropertyValue("--person-colour");
    expect(await aliceBars.first().evaluate(personColour)).toBe(await aliceBars.last().evaluate(personColour));
    expect(await aliceBars.first().evaluate(personColour)).not.toBe(await bobBar.evaluate(personColour));
    if (process.env.LEAVE_CAPTURE_UI === "1") await page.screenshot({ path: testInfo.outputPath("calendar-colours.png") });
    const emptyDate = addDays(today, 1);
    const selfService = await browser.newPage({ storageState: await member.storageState() });
    try {
      await selfService.goto(origin + "/calendar");
      await expect(selfService.getByRole("button", { name: "Add Leave", exact: true })).toBeVisible();
      if (emptyDate.slice(0, 7) !== today.slice(0, 7)) await selfService.getByLabel("Jump to date").fill(emptyDate);
      await selfService.locator('.fc-daygrid-day[data-date="' + emptyDate + '"] .fc-daygrid-day-frame').click({ position: { x: 25, y: 65 } });
      const quickLeave = selfService.getByRole("dialog", { name: "Add my leave" });
      await expect(quickLeave).toContainText("Alice Example");
      await expect(quickLeave.getByLabel("Start date")).toHaveValue(emptyDate);
      await expect(quickLeave.getByRole("combobox", { name: "Staff member" })).toHaveCount(0);
      await expect(quickLeave.getByLabel("End date")).toHaveCount(0);
      if (process.env.LEAVE_CAPTURE_UI === "1") await selfService.screenshot({ path: testInfo.outputPath("quick-leave.png") });
      await quickLeave.getByLabel("Multiple days").check();
      await expect(quickLeave.getByLabel("End date")).toHaveValue(emptyDate);
      await quickLeave.getByLabel("Multiple days").uncheck();
      await quickLeave.getByRole("combobox", { name: "Leave category", exact: true }).selectOption(category("EM"));
      const saveRequest = selfService.waitForRequest(req => req.method() === "POST" && req.url().includes("/api/tracker/leave"));
      await quickLeave.getByRole("button", { name: "Save Leave", exact: true }).click();
      expect(new URL((await saveRequest).url()).pathname).toBe("/api/tracker/leave");
      await expect(selfService.getByText("Leave added.", { exact: true })).toBeVisible();
    } finally { await selfService.close(); }
    await page.reload();
    if (emptyDate.slice(0, 7) !== today.slice(0, 7)) await page.getByLabel("Jump to date").fill(emptyDate);
    await page.getByRole("button", { name: "Alice Example EM", exact: true }).click();
    await page.getByRole("button", { name: "Edit leave" }).click();
    await page.getByRole("combobox", { name: "Leave category", exact: true }).selectOption(category("TR"));
    await page.getByRole("button", { name: "Check staffing" }).click();
    await page.getByRole("button", { name: "Save Leave", exact: true }).click();
    await expect(page.getByText("Leave updated.", { exact: true })).toBeVisible();
    await page.getByLabel("Jump to date").fill(target);
    await expect(page.locator(".calendar-event").filter({ hasText: "Charlie Example" })).toHaveCount(1);
    if (process.env.LEAVE_CAPTURE_UI === "1") await page.screenshot({ path: testInfo.outputPath("calendar.png") });
    await page.getByRole("combobox", { name: "View", exact: true }).selectOption("week");
    await expect(page.locator(".fc-dayGridWeek-view")).toBeVisible();
    await page.getByRole("combobox", { name: "View", exact: true }).selectOption("day");
    await expect(page.locator(".calendar-event").filter({ hasText: "Charlie Example" })).toBeVisible();
    await page.getByRole("combobox", { name: "View", exact: true }).selectOption("agenda");
    await expect(page.locator(".fc-listWeek-view")).toBeVisible();
    await page.getByRole("link", { name: "Staff Availability", exact: true }).click();
    await expect(page.getByRole("table")).toBeVisible();
    await expect(page.getByRole("button", { name: "MC AM", exact: true })).toBeVisible();
    await page.getByRole("combobox", { name: "Period", exact: true }).selectOption("month");
    await expect(page.getByRole("table")).toBeVisible();
    await page.getByRole("button", { name: "Toggle appearance" }).click();
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
    const mobile = await browser.newPage({ viewport: { width: 390, height: 844 }, storageState: await page.context().storageState(), isMobile: true, hasTouch: true });
    await mobile.goto(origin + "/availability");
    await expect(mobile.getByRole("table")).toBeVisible();
    expect(await mobile.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(391);
    await mobile.getByRole("button", { name: "Open navigation" }).click();
    await expect(mobile.getByRole("link", { name: "Leave Calendar", exact: true })).toBeVisible();
    if (process.env.LEAVE_CAPTURE_UI === "1") await mobile.screenshot({ path: testInfo.outputPath("mobile-navigation.png") });
    await mobile.getByRole("link", { name: "Staff Management", exact: true }).click();
    await mobile.getByRole("button", { name: "Centres and teams", exact: true }).click();
    await expect(mobile.getByRole("heading", { name: "North Centre", exact: true })).toBeVisible();
    expect(await mobile.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(391);
    if (process.env.LEAVE_CAPTURE_UI === "1") await mobile.screenshot({ path: testInfo.outputPath("mobile-management.png") });
    await mobile.close();

    const before = await json<{ ids?: string[]; records: LeaveRow[] }>(await get(manager, "records?staff=" + bob.id));
    expect(before.records.some(row => row.id === remote.id)).toBeTruthy();
    const csv = await get(manager, "export?staff=" + bob.id);
    expect(csv.ok()).toBeTruthy();
    expect(await csv.text()).toContain("Bob Example");
    expect(await csv.text()).not.toMatch(/Alice Example|Charlie Example|test private reason/);
    expect(await (await get(manager, "export?staff=" + charlie.id)).text()).not.toContain("Charlie Example");
    const pmDetails = await json<LeaveRow>(await get(member, "detail?id=" + afternoon.id));
    const edit = { ...leave, id: afternoon.id, revision: pmDetails.revision, leave_type_id: category("TR"), duration_type: "pm", private_reason: "" };
    await json(await post(member, "leave", edit));
    expect((await post(member, "leave", edit)).status()).toBe(409);
    const fresh = await json<{ records: LeaveRow[] }>(await get(member, "calendar?start=" + today + "&end=" + today));
    expect(fresh.records.find(row => row.id === afternoon.id)?.code).toBe("TR");
    await json(await post(manager, "leave-delete", remote));
    const availability = await json<{ records: LeaveRow[] }>(await get(manager, "availability?start=" + today + "&end=" + today));
    expect(availability.records.find(row => row.id === remote.id)).toBeUndefined();
    await json(await post(admin, "staff", { ...staffBody, team_id: other, id: charlie.id, full_name: "Charlie Example", active: false }));
    expect((await json<{ records: LeaveRow[] }>(await get(admin, "records?staff=" + charlie.id))).records[0].id).toBe(multiDay.id);
    await json(await post(admin, "user", { id: staffAccount, name: "Alice Renamed", email: "staff@example.test", role: "staff", active: false, team_ids: [] }));
    const staffDirectory = await json<{ staff: Staff[] }>(await get(admin, "staff"));
    expect(staffDirectory.staff.find(record => record.id === alice.id)?.full_name).toBe("Alice Renamed");
    expect((await get(member, "my-leave")).status()).toBe(401);

    const remove = (client: APIRequestContext, kind: string, id: string) => post(client, "management-delete", { kind, id });
    expect((await remove(manager, "staff", bob.id)).status()).toBe(403);
    expect((await remove(admin, "staff", bob.id)).status()).toBe(409); // Includes soft-deleted leave.
    expect((await remove(admin, "user", staffAccount)).status()).toBe(409);
    expect((await remove(admin, "user", directory.actor.id)).status()).toBe(409);
    expect((await remove(admin, "centre", centre)).status()).toBe(409);
    expect((await remove(admin, "team", team)).status()).toBe(409);
    expect((await remove(admin, "category", category("AL"))).status()).toBe(409);
    await json(await post(admin, "category", {
      name: "Unused category", code: "TEST", colour: "#123456", classification: "leave", active: true, sensitive: false,
    }));
    const categories = await json<{ categories: Category[] }>(await get(admin, "directory"));
    await json(await remove(admin, "category", categories.categories.find(item => item.code === "TEST")!.id));

    await page.getByRole("link", { name: "Staff Management", exact: true }).click();
    await page.getByRole("combobox", { name: "Staff status" }).selectOption("inactive");
    await expect(page.getByRole("row").filter({ hasText: "Charlie Example" })).toContainText("Inactive");
    await expect(page.getByRole("row").filter({ hasText: "Alice Renamed" })).toHaveCount(0);
    await page.getByRole("button", { name: "Centres and teams", exact: true }).click();
    await page.getByRole("button", { name: "Add Centre", exact: true }).click();
    await page.getByLabel("Centre name").fill("Temporary Centre");
    await page.getByRole("button", { name: "Save changes" }).click();
    const tempCentre = page.getByRole("region", { name: "Temporary Centre", exact: true });
    await tempCentre.getByRole("button", { name: "Edit Centre" }).click();
    await page.getByLabel("Centre name").fill("Training Centre");
    await page.getByRole("button", { name: "Save changes" }).click();
    const training = page.getByRole("region", { name: "Training Centre", exact: true });
    await training.getByRole("button", { name: "Add Team" }).click();
    await page.getByLabel("Team name").fill("Practice");
    await page.getByRole("button", { name: "Save changes" }).click();
    await expect(training.getByText("Practice", { exact: true })).toBeVisible();
    await training.getByRole("button", { name: "Delete Training Centre Practice team", exact: true }).click();
    await page.getByRole("button", { name: "Delete team", exact: true }).click();
    await expect(training.getByText("Practice", { exact: true })).toHaveCount(0);
    await expect(training.getByText("General", { exact: true })).toBeVisible();

    const structure = await json<{ centres: Centre[]; teams: Team[] }>(await get(admin, "directory"));
    const trainingId = structure.centres.find(item => item.name === "Training Centre")!.id;
    const generalId = structure.teams.find(item => item.centre_id === trainingId)!.id;
    const unusedUser = await createUser("Temporary Account", "temporary@example.test");
    const unusedAssignment = await json<{ id: string }>(await post(admin, "staff-assign",
      { user_id: unusedUser, centre_id: trainingId, team_id: generalId }));
    expect((await remove(admin, "centre", trainingId)).status()).toBe(409);
    await json(await remove(admin, "staff", unusedAssignment.id));
    const accounts = await json<{ accounts: AccountRow[] }>(await get(admin, "users"));
    expect(accounts.accounts.find(account => account.id === unusedUser)?.staff_id).toBeNull();
    await json(await post(admin, "holiday", { name: "Training Day", centre_id: trainingId, date: target, active: true }));
    const setupSettings = await json<{ holidays: Holiday[] }>(await get(admin, "settings"));
    const trainingDay = setupSettings.holidays.find(holiday => holiday.centre_id === trainingId);
    expect(trainingDay?.id).toBeTruthy();
    expect((await remove(admin, "centre", trainingId)).status()).toBe(409);
    await json(await remove(admin, "holiday", trainingDay!.id));
    await json(await post(admin, "rule", { team_id: generalId, minimum: 1, maximum_away: 1, percentage: 50, active: true }));
    expect((await remove(admin, "team", generalId)).status()).toBe(409);
    await json(await remove(admin, "rule", generalId));
    await training.getByRole("button", { name: "Delete Training Centre", exact: true }).click();
    const deleteCentre = page.getByRole("dialog", { name: "Delete centre?" });
    await deleteCentre.getByRole("button", { name: "Cancel" }).click();
    await expect(training).toBeVisible();
    await training.getByRole("button", { name: "Delete Training Centre", exact: true }).click();
    await deleteCentre.getByRole("button", { name: "Delete centre", exact: true }).click();
    await expect(page.getByText("Training Centre deleted.", { exact: true })).toBeVisible();
    await expect(training).toHaveCount(0);
    const afterDelete = await json<{ centres: Centre[]; teams: Team[] }>(await get(admin, "directory"));
    expect(afterDelete.centres.some(item => item.id === trainingId)).toBe(false);
    expect(afterDelete.teams.some(item => item.id === generalId)).toBe(false);
    await page.getByRole("link", { name: "User Management", exact: true }).click();
    await page.getByRole("button", { name: "Delete Temporary Account", exact: true }).click();
    await page.getByRole("button", { name: "Delete account", exact: true }).click();
    await expect(page.getByText("Temporary Account deleted.", { exact: true })).toBeVisible();
    await expect(page.getByRole("row").filter({ hasText: "temporary@example.test" })).toHaveCount(0);

    await page.getByRole("button", { name: "Log out" }).click();
    await expect(page).toHaveURL(/\/login$/);
    await login(admin, form.email);
    expect((await json<LeaveRow>(await get(admin, "detail?id=" + multiDay.id))).full_name).toBe("Charlie Example");
  } finally { await Promise.all(clients.map(client => client.dispose())); }
});
