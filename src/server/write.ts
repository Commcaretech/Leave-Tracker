import { randomUUID } from "node:crypto";
import { z } from "zod";
import { canAddLeave, canEditLeave, canManageStaff, classifications, clock, computeStaffing, dateRange, durations, email, id,
  isoDate, leaveDuration, name, roles, settingsSchema, windowFor, workSchedule, type Actor, type Category, type Person } from "@/lib/domain";
import { changePassword, requireAdmin } from "./auth";
import { audit, RequestError, settings, sql, type Database } from "./db";
import { holidays, roster, staffingRules, windows } from "./read";

const optionalText = (max: number) => z.string().trim().max(max).default("").transform(value => value || null);
const entityId = id.optional();
const leaveForm = z.object({
  id: entityId, revision: z.number().int().positive().optional(), staff_id: id, leave_type_id: id, start_date: isoDate, end_date: isoDate,
  duration_type: z.enum(durations), start_time: z.union([clock, z.literal("")]).optional(),
  end_time: z.union([clock, z.literal("")]).optional(), public_remarks: optionalText(600), private_reason: optionalText(1500),
}).superRefine((form, context) => {
  const add = (message: string) => context.addIssue({ code: "custom", message });
  if (form.end_date < form.start_date || Date.parse(form.end_date) - Date.parse(form.start_date) > 365 * 86400000) add("Enter a valid date range of up to 366 days.");
  if (form.duration_type !== "full" && form.start_date !== form.end_date) add("Half-day and custom entries must be on one date.");
  if (form.duration_type === "custom" && (!form.start_time || !form.end_time || form.end_time <= form.start_time)) add("Enter a custom end time later than the start time.");
});

async function existingLeave(database: Database, actor: Actor, entryId: string) {
  const { rows } = await sql<{ staff_id: string; team_id: string; revision: number }>`
    SELECT e.staff_id, s.team_id, e.revision FROM leave_entries e JOIN staff s ON s.id = e.staff_id
    WHERE e.id = ${entryId} AND e.deleted_at IS NULL`.execute(database);
  if (!rows[0]) throw new RequestError("This leave record is unavailable.", 404);
  if (!canEditLeave(actor, { id: rows[0].staff_id, team_id: rows[0].team_id })) throw new RequestError("You cannot change this leave entry.", 403);
  return rows[0];
}

async function prepareLeave(database: Database, actor: Actor, input: unknown) {
  const form = leaveForm.parse(input);
  if (form.id) {
    const previous = await existingLeave(database, actor, form.id);
    if (form.revision !== previous.revision) throw new RequestError("This entry has changed. Close the form and reopen it for the latest version.", 409);
    if (form.staff_id !== previous.staff_id) throw new RequestError("An existing entry cannot be reassigned to another person.", 403);
  } else if (form.staff_id !== actor.staff_id) {
    throw new RequestError("You can only add leave for your own linked staff profile.", 403);
  }
  const found = await sql<Person>`SELECT s.id, s.team_id, s.centre_id, s.full_name, s.active, s.schedule,
    s.employment_start::text, t.name AS team, c.name AS centre
    FROM staff s JOIN teams t ON t.id = s.team_id JOIN centres c ON c.id = s.centre_id WHERE s.id = ${form.staff_id}`.execute(database);
  const person = found.rows[0];
  if (!person || !canEditLeave(actor, person)) throw new RequestError("You cannot submit leave for this staff member.", 403);
  if (!form.id && !canAddLeave(actor, person)) throw new RequestError("You need an active, linked staff profile to add leave.", 403);
  if (!person.active) throw new RequestError("Select an active staff member.");
  const { rows: categories } = await sql<Category>`SELECT * FROM leave_types WHERE id = ${form.leave_type_id}`.execute(database);
  const category = categories[0];
  if (!category?.active) throw new RequestError("Select an active leave category.");
  const [start_minute, end_minute] = windowFor(form.duration_type, form.start_time, form.end_time);
  const overlap = await sql`SELECT 1 FROM leave_entries
    WHERE deleted_at IS NULL AND id IS DISTINCT FROM ${form.id ?? null}::uuid AND staff_id = ${form.staff_id}
    AND start_date <= ${form.end_date} AND end_date >= ${form.start_date}
    AND start_minute < ${end_minute} AND end_minute > ${start_minute} LIMIT 1`.execute(database);
  if (overlap.rows.length) throw new RequestError("This entry overlaps an existing record for the same person.", 409);
  return { form, person, category, start_minute, end_minute };
}

async function previewLeave(database: Database, actor: Actor, input: unknown) {
  const { form, person, category, start_minute, end_minute } = await prepareLeave(database, actor, input);
  const [config, people, allHolidays, rules] = await Promise.all([
    settings(database), roster(database, person.team_id), holidays(database, form.start_date, form.end_date), staffingRules(database),
  ]);
  const old = (await windows(database, form.start_date, form.end_date, people.map(member => member.id))).filter(entry => entry.id !== form.id);
  const proposed = { ...form, id: form.id ?? "", classification: category.classification, start_minute, end_minute };
  const shifts = computeStaffing(dateRange(form.start_date, form.end_date), people, [...old, proposed], config, allHolidays, rules);
  const warnings = shifts.filter(shift => shift.status !== "normal" && (form.duration_type === "full" || form.duration_type === "custom" ||
    (form.duration_type === "am" ? shift.period === "AM" : shift.period === "PM")));
  return { warnings, days: leaveDuration(proposed, person, config, allHolidays) };
}

async function saveLeave(database: Database, actor: Actor, input: unknown) {
  const { form, start_minute, end_minute } = await prepareLeave(database, actor, input);
  const entry = form.id ?? randomUUID();
  if (form.id) {
    await sql`UPDATE leave_entries SET leave_type_id = ${form.leave_type_id}, start_date = ${form.start_date},
      end_date = ${form.end_date}, duration_type = ${form.duration_type}, start_minute = ${start_minute}, end_minute = ${end_minute},
      private_reason = ${form.private_reason}, public_remarks = ${form.public_remarks}, updated_by = ${actor.id}, updated_at = now(), revision = revision + 1
      WHERE id = ${entry}`.execute(database);
  } else {
    await sql`INSERT INTO leave_entries (id, staff_id, leave_type_id, start_date, end_date, duration_type, start_minute, end_minute,
      private_reason, public_remarks, created_by, updated_by)
      VALUES (${entry}, ${form.staff_id}, ${form.leave_type_id}, ${form.start_date}, ${form.end_date}, ${form.duration_type},
      ${start_minute}, ${end_minute}, ${form.private_reason}, ${form.public_remarks}, ${actor.id}, ${actor.id})`.execute(database);
  }
  await audit(database, actor.id, form.id ? "updated" : "created", "leave", entry);
  return { id: entry };
}

const staffForm = z.object({
  id: entityId, full_name: name, staff_code: optionalText(60),
  email: z.union([email, z.literal("")]).transform(value => value || null),
  designation: optionalText(120), employment_start: z.union([isoDate, z.literal("")]).transform(value => value || null),
  centre_id: id, team_id: id, active: z.boolean(), schedule: workSchedule.nullable(),
});

async function saveStaff(database: Database, actor: Actor, input: unknown, fromAccount = false) {
  const form = staffForm.parse(input);
  if (!form.id && !fromAccount) throw new RequestError("Assign an existing user from Staff Management to add them to the schedule.");
  if (!canManageStaff(actor, form.team_id)) throw new RequestError("You cannot manage staff for this team.", 403);
  const previous = form.id ? (await sql<{ team_id: string; active: boolean; linked: boolean }>`
    SELECT team_id, active, EXISTS (SELECT 1 FROM users WHERE staff_id = staff.id) AS linked
    FROM staff WHERE id = ${form.id}`.execute(database)).rows[0] : undefined;
  if (form.id && !previous) throw new RequestError("Staff profile unavailable.", 404);
  if (previous && !canManageStaff(actor, previous.team_id)) throw new RequestError("You cannot change this staff profile.", 403);
  const team = await sql<{ active: boolean }>`SELECT t.active AND c.active AS active FROM teams t JOIN centres c ON c.id = t.centre_id
    WHERE t.id = ${form.team_id} AND t.centre_id = ${form.centre_id}`.execute(database);
  if (!team.rows[0]) throw new RequestError("Select a team in the selected centre.");
  if (!team.rows[0].active && (form.active || previous?.team_id !== form.team_id)) throw new RequestError("Choose an active centre and team.");
  const staffId = form.id ?? randomUUID();
  const schedule = form.schedule ? JSON.stringify(form.schedule) : null;
  if (form.id) {
    await sql`UPDATE staff SET full_name = CASE WHEN ${previous!.linked} THEN full_name ELSE ${form.full_name} END,
      staff_code = ${form.staff_code}, email = CASE WHEN ${previous!.linked} THEN email ELSE ${form.email} END,
      designation = ${form.designation}, employment_start = ${form.employment_start}, team_id = ${form.team_id},
      centre_id = ${form.centre_id}, active = ${form.active}, schedule = ${schedule}::jsonb, updated_at = now()
      WHERE id = ${staffId}`.execute(database);
  } else {
    await sql`INSERT INTO staff (id, full_name, staff_code, email, designation, employment_start, team_id, centre_id, active, schedule)
      VALUES (${staffId}, ${form.full_name}, ${form.staff_code}, ${form.email}, ${form.designation}, ${form.employment_start},
      ${form.team_id}, ${form.centre_id}, ${form.active}, ${schedule}::jsonb)`.execute(database);
  }
  await audit(database, actor.id, !previous ? "created" : previous.active && !form.active ? "deactivated" : "updated", "staff", staffId);
  return { id: staffId };
}

const accountForm = z.object({
  id: entityId, name: z.string().trim().max(120).default(""), email, role: z.enum(roles),
  staff_id: z.union([id, z.literal("")]).transform(value => value || null).optional(),
  active: z.boolean(), team_ids: z.array(id).max(100),
}).refine(value => value.role !== "manager" || value.team_ids.length > 0, "Assign at least one team to a manager.");

async function saveUser(database: Database, actor: Actor, input: unknown) {
  const form = accountForm.parse(input);
  const userId = form.id ?? randomUUID();
  const old = form.id ? (await sql<{ name: string; role: Actor["role"]; active: boolean; email: string; staff_id: string | null }>`
    SELECT name, role, active, email, staff_id FROM users WHERE id = ${userId}`.execute(database)).rows[0] : null;
  if (form.id && !old) throw new RequestError("Account unavailable.", 404);
  const accountName = form.name || old?.name || form.email.split("@")[0].slice(0, 120);
  const staffId = form.staff_id === undefined ? old?.staff_id ?? null : form.staff_id;
  if (old?.role === "admin" && old.active && (!form.active || form.role !== "admin")) {
    const count = await sql<{ count: number }>`SELECT count(*)::int AS count FROM users WHERE role = 'admin' AND active
      AND id <> ${userId} AND EXISTS (SELECT 1 FROM account WHERE "userId" = users.id AND "providerId" = 'credential')`.execute(database);
    if (!count.rows[0].count) throw new RequestError("At least one active administrator with a password is required.", 409);
  }
  if (staffId && !(await sql`SELECT 1 FROM staff WHERE id = ${staffId}`.execute(database)).rows.length) throw new RequestError("Select an existing staff profile.");
  const teams = form.role === "manager" ? [...new Set(form.team_ids)] : [];
  const matched = await sql`SELECT id FROM teams WHERE id = ANY(${teams}::uuid[])`.execute(database);
  if (matched.rows.length !== teams.length) throw new RequestError("Select existing teams.");
  if (old) {
    await sql`UPDATE users SET name = ${accountName}, email = ${form.email}, "emailVerified" = "emailVerified" AND email = ${form.email}, role = ${form.role}, active = ${form.active},
      staff_id = ${staffId}, "updatedAt" = now() WHERE id = ${userId}`.execute(database);
    if (staffId && old.staff_id === staffId && (old.name !== accountName || old.email !== form.email)) {
      await sql`UPDATE staff SET full_name = CASE WHEN ${old.name !== accountName} THEN ${accountName} ELSE full_name END,
        email = CASE WHEN ${old.email !== form.email} THEN ${form.email} ELSE email END,
        updated_at = now() WHERE id = ${staffId}`.execute(database);
    }
    if (!form.active || old.role !== form.role || old.staff_id !== staffId || old.email !== form.email) {
      await sql`DELETE FROM "session" WHERE "userId" = ${userId}`.execute(database);
    }
    if (!form.active || old.email !== form.email) await sql`DELETE FROM password_reset_codes WHERE user_id = ${userId}`.execute(database);
  } else {
    await sql`INSERT INTO users (id, name, email, role, active, staff_id) VALUES
      (${userId}, ${accountName}, ${form.email}, ${form.role}, ${form.active}, ${staffId})`.execute(database);
  }
  await sql`DELETE FROM manager_team_assignments WHERE user_id = ${userId}`.execute(database);
  await sql`INSERT INTO manager_team_assignments (user_id, team_id) SELECT ${userId}, unnest(${teams}::uuid[])`.execute(database);
  await audit(database, actor.id, old ? "updated" : "created", "user", userId, {
    role: form.role, active: form.active, "assigned teams": teams.length,
  });
  return { id: userId };
}

async function assignStaff(database: Database, actor: Actor, input: unknown) {
  const form = z.union([
    z.object({ user_id: id, staff_id: id }).strict(),
    z.object({ user_id: id, centre_id: id, team_id: id }).strict(),
  ]).parse(input);
  const { rows: [account] } = await sql<{ name: string; email: string; staff_id: string | null; active: boolean }>`
    SELECT name, email, staff_id, active FROM users WHERE id = ${form.user_id}`.execute(database);
  if (!account?.active) throw new RequestError("Select an enabled user account.");
  if (account.staff_id) throw new RequestError("This user already has a staff assignment. Edit it in the staff directory.", 409);

  let staffId: string;
  if ("staff_id" in form) {
    const { rows } = await sql`SELECT 1 FROM staff WHERE id = ${form.staff_id}`.execute(database);
    if (!rows.length) throw new RequestError("Staff assignment unavailable.", 404);
    if ((await sql`SELECT 1 FROM users WHERE staff_id = ${form.staff_id}`.execute(database)).rows.length) {
      throw new RequestError("This staff assignment is already linked to a user.", 409);
    }
    staffId = form.staff_id;
  } else {
    if ((await sql`SELECT 1 FROM staff WHERE lower(email) = ${account.email} LIMIT 1`.execute(database)).rows.length) {
      throw new RequestError("A staff record already uses this email. Find it in the directory and choose Link User.", 409);
    }
    ({ id: staffId } = await saveStaff(database, actor, {
      ...form, full_name: account.name, email: account.email, active: true, employment_start: "", schedule: null,
    }, true));
  }
  await sql`UPDATE users SET staff_id = ${staffId}, "updatedAt" = now() WHERE id = ${form.user_id}`.execute(database);
  await audit(database, actor.id, "assigned_staff", "user", form.user_id, { staff_id: staffId });
  return { id: staffId };
}

const named = z.object({ id: entityId, name, active: z.boolean() });

async function saveCentre(database: Database, actor: Actor, input: unknown) {
  const form = named.parse(input);
  if (form.id && !form.active && (await sql`SELECT 1 FROM teams WHERE centre_id = ${form.id} AND active LIMIT 1`.execute(database)).rows.length) {
    throw new RequestError("Deactivate or move active teams before deactivating this centre.");
  }
  const key = form.id ?? randomUUID();
  const result = form.id ? await sql`UPDATE centres SET name = ${form.name}, active = ${form.active} WHERE id = ${key} RETURNING id`.execute(database)
    : await sql`INSERT INTO centres (id, name, active) VALUES (${key}, ${form.name}, ${form.active}) RETURNING id`.execute(database);
  if (!result.rows.length) throw new RequestError("Centre unavailable.", 404);
  await audit(database, actor.id, form.id ? "updated" : "created", "centre", key);
  return { id: key };
}

async function saveTeam(database: Database, actor: Actor, input: unknown) {
  const form = named.extend({ centre_id: id }).parse(input);
  const centre = await sql<{ active: boolean }>`SELECT active FROM centres WHERE id = ${form.centre_id}`.execute(database);
  if (!centre.rows[0] || (form.active && !centre.rows[0].active)) throw new RequestError("Select an active centre for an active team.");
  if (form.id) {
    const { rows } = await sql<{ centre_id: string }>`SELECT centre_id FROM teams WHERE id = ${form.id}`.execute(database);
    if (!rows[0]) throw new RequestError("Team unavailable.", 404);
    const members = await sql<{ active: boolean }>`SELECT active FROM staff WHERE team_id = ${form.id}`.execute(database);
    if (!form.active && members.rows.some(member => member.active)) throw new RequestError("Move or deactivate active staff before deactivating this team.");
    if (members.rows.length && rows[0].centre_id !== form.centre_id) throw new RequestError("Move staff to another team before changing this team's centre.");
  }
  const key = form.id ?? randomUUID();
  if (form.id) await sql`UPDATE teams SET name = ${form.name}, centre_id = ${form.centre_id}, active = ${form.active} WHERE id = ${key}`.execute(database);
  else await sql`INSERT INTO teams (id, name, centre_id, active) VALUES (${key}, ${form.name}, ${form.centre_id}, ${form.active})`.execute(database);
  await audit(database, actor.id, form.id ? "updated" : "created", "team", key);
}

async function saveCategory(database: Database, actor: Actor, input: unknown) {
  const form = named.extend({ code: z.string().trim().toUpperCase().regex(/^[A-Z0-9]{1,6}$/, "Use one to six letters or digits."),
    colour: z.string().regex(/^#[\da-fA-F]{6}$/), classification: z.enum(classifications), sensitive: z.boolean() })
    .refine(value => !value.sensitive || value.classification === "leave", "Only categories classified as On leave can use the shared On Leave label.").parse(input);
  const key = form.id ?? randomUUID();
  const result = form.id ? await sql`UPDATE leave_types SET name = ${form.name}, code = ${form.code}, colour = ${form.colour},
    classification = ${form.classification}, active = ${form.active}, sensitive = ${form.sensitive} WHERE id = ${key} RETURNING id`.execute(database)
    : await sql`INSERT INTO leave_types (id, name, code, colour, classification, active, sensitive) VALUES
      (${key}, ${form.name}, ${form.code}, ${form.colour}, ${form.classification}, ${form.active}, ${form.sensitive}) RETURNING id`.execute(database);
  if (!result.rows.length) throw new RequestError("Category unavailable.", 404);
  await audit(database, actor.id, form.id ? "updated" : "created", "leave_type", key);
}

async function saveHoliday(database: Database, actor: Actor, input: unknown) {
  const form = named.extend({ date: isoDate, centre_id: z.union([id, z.literal("")]).transform(value => value || null) }).parse(input);
  if (form.centre_id && !(await sql`SELECT 1 FROM centres WHERE id = ${form.centre_id}`.execute(database)).rows.length) throw new RequestError("Select an existing centre.");
  const key = form.id ?? randomUUID();
  const result = form.id ? await sql`UPDATE public_holidays SET name = ${form.name}, date = ${form.date},
    centre_id = ${form.centre_id}, active = ${form.active} WHERE id = ${key} RETURNING id`.execute(database)
    : await sql`INSERT INTO public_holidays (id, date, name, centre_id, active) VALUES
      (${key}, ${form.date}, ${form.name}, ${form.centre_id}, ${form.active}) RETURNING id`.execute(database);
  if (!result.rows.length) throw new RequestError("Public holiday unavailable.", 404);
  await audit(database, actor.id, form.id ? "updated" : "created", "public_holiday", key);
}

async function saveRule(database: Database, actor: Actor, input: unknown) {
  const form = z.object({ team_id: id, minimum: z.number().int().min(0).max(10000), maximum_away: z.number().int().min(0).max(10000),
    percentage: z.number().int().min(0).max(100), active: z.boolean() }).parse(input);
  if (!(await sql`SELECT 1 FROM teams WHERE id = ${form.team_id}`.execute(database)).rows.length) throw new RequestError("Select an existing team.");
  await sql`INSERT INTO staffing_rules (team_id, minimum, maximum_away, percentage, active)
    VALUES (${form.team_id}, ${form.minimum}, ${form.maximum_away}, ${form.percentage}, ${form.active})
    ON CONFLICT (team_id) DO UPDATE SET minimum = excluded.minimum, maximum_away = excluded.maximum_away,
      percentage = excluded.percentage, active = excluded.active`.execute(database);
  await audit(database, actor.id, "updated", "staffing_rule", form.team_id);
}

async function removeManagementRecord(database: Database, actor: Actor, input: unknown) {
  const { kind, id: key } = z.object({
    kind: z.enum(["centre", "team", "staff", "user", "holiday", "rule", "category"]), id,
  }).parse(input);
  let removed;
  switch (kind) {
    case "centre": {
      const { rows: [usage] } = await sql<{ staff: boolean; holidays: boolean; managers: boolean; rules: boolean }>`
        SELECT EXISTS (SELECT 1 FROM staff WHERE centre_id = ${key}) AS staff,
          EXISTS (SELECT 1 FROM public_holidays WHERE centre_id = ${key}) AS holidays,
          EXISTS (SELECT 1 FROM manager_team_assignments m JOIN teams t ON t.id = m.team_id WHERE t.centre_id = ${key}) AS managers,
          EXISTS (SELECT 1 FROM staffing_rules r JOIN teams t ON t.id = r.team_id WHERE t.centre_id = ${key}) AS rules`.execute(database);
      if (usage.staff || usage.holidays || usage.managers || usage.rules) throw new RequestError(
        "This centre is in use. Check its staff assignments, centre holidays, managed teams and staffing rules before deleting it.", 409);
      const teams = await sql<{ id: string }>`DELETE FROM teams WHERE centre_id = ${key} RETURNING id`.execute(database);
      for (const team of teams.rows) await audit(database, actor.id, "deleted", "team", team.id);
      removed = await sql`DELETE FROM centres WHERE id = ${key} RETURNING id`.execute(database);
      break;
    }
    case "team": {
      const { rows: [usage] } = await sql<{ staff: boolean; managers: boolean; rule: boolean }>`
        SELECT EXISTS (SELECT 1 FROM staff WHERE team_id = ${key}) AS staff,
          EXISTS (SELECT 1 FROM manager_team_assignments WHERE team_id = ${key}) AS managers,
          EXISTS (SELECT 1 FROM staffing_rules WHERE team_id = ${key}) AS rule`.execute(database);
      if (usage.staff || usage.managers || usage.rule) throw new RequestError(
        "This team is in use. Check its staff assignments, manager access and staffing rule before deleting it.", 409);
      removed = await sql`DELETE FROM teams WHERE id = ${key} RETURNING id`.execute(database);
      break;
    }
    case "staff": {
      if ((await sql`SELECT 1 FROM leave_entries WHERE staff_id = ${key} LIMIT 1`.execute(database)).rows.length) {
        throw new RequestError("This staff assignment has leave history. Use Edit to deactivate it and keep those records.", 409);
      }
      const accounts = await sql<{ id: string }>`
        UPDATE users SET staff_id = NULL, "updatedAt" = now() WHERE staff_id = ${key} RETURNING id`.execute(database);
      for (const account of accounts.rows) await audit(database, actor.id, "unassigned_staff", "user", account.id, { staff_id: key });
      removed = await sql`DELETE FROM staff WHERE id = ${key} RETURNING id`.execute(database);
      break;
    }
    case "user": {
      if (key === actor.id) throw new RequestError("You cannot delete the account you are signed in with.", 409);
      const { rows: [usage] } = await sql<{ history: boolean }>`
        SELECT EXISTS (SELECT 1 FROM audit_logs WHERE user_id = ${key})
          OR EXISTS (SELECT 1 FROM leave_entries WHERE created_by = ${key} OR updated_by = ${key}) AS history`.execute(database);
      if (usage.history) throw new RequestError("This account has recorded activity. Use Edit to disable its login and retain its history.", 409);
      removed = await sql`DELETE FROM users WHERE id = ${key} RETURNING id`.execute(database);
      break;
    }
    case "holiday":
      removed = await sql`DELETE FROM public_holidays WHERE id = ${key} RETURNING id`.execute(database);
      break;
    case "rule":
      removed = await sql`DELETE FROM staffing_rules WHERE team_id = ${key} RETURNING team_id`.execute(database);
      break;
    case "category":
      if ((await sql`SELECT 1 FROM leave_entries WHERE leave_type_id = ${key} LIMIT 1`.execute(database)).rows.length) {
        throw new RequestError("This category is used in leave records. Use Edit to deactivate it and keep those records.", 409);
      }
      removed = await sql`DELETE FROM leave_types WHERE id = ${key} RETURNING id`.execute(database);
      break;
  }
  if (!removed.rows.length) throw new RequestError("This record is no longer available.", 404);
  const entity = { category: "leave_type", holiday: "public_holiday", rule: "staffing_rule" } as const;
  await audit(database, actor.id, "deleted", kind === "category" || kind === "holiday" || kind === "rule" ? entity[kind] : kind, key);
  return { id: key };
}

export async function mutate(database: Database, actor: Actor, action: string, input: unknown) {
  if (actor.role === "viewer") throw new RequestError("Viewer accounts have read-only access.", 403);
  switch (action) {
    case "leave-preview": return previewLeave(database, actor, input);
    case "leave": return saveLeave(database, actor, input);
    case "leave-delete": {
      const entry = z.object({ id }).parse(input);
      await existingLeave(database, actor, entry.id);
      await sql`UPDATE leave_entries SET deleted_at = now(), updated_at = now(), updated_by = ${actor.id} WHERE id = ${entry.id}`.execute(database);
      return audit(database, actor.id, "deleted", "leave", entry.id);
    }
    case "staff": return saveStaff(database, actor, input);
    case "password": return changePassword(database, actor, input);
  }
  requireAdmin(actor);
  switch (action) {
    case "management-delete": return removeManagementRecord(database, actor, input);
    case "user": return saveUser(database, actor, input);
    case "staff-assign": return assignStaff(database, actor, input);
    case "staff-centre": {
      const { name: centreName } = z.object({ name }).parse(input);
      const centre = await saveCentre(database, actor, { name: centreName, active: true });
      await saveTeam(database, actor, { name: "General", centre_id: centre.id, active: true });
      return centre;
    }
    case "centre": return saveCentre(database, actor, input);
    case "team": return saveTeam(database, actor, input);
    case "category": return saveCategory(database, actor, input);
    case "holiday": return saveHoliday(database, actor, input);
    case "rule": return saveRule(database, actor, input);
    case "configuration": {
      const patch = z.discriminatedUnion("section", [
        z.object({ section: z.literal("organisation"), values: settingsSchema.pick({ organisation: true, appName: true, logo: true }) }),
        z.object({ section: z.literal("calendar"), values: settingsSchema.pick({
          calendarView: true, firstDay: true, dateFormat: true, timeZone: true, schedule: true, countNonWorking: true,
        }) }),
        z.object({ section: z.literal("security"), values: settingsSchema.pick({ sessionHours: true }) }),
      ]).parse(input);
      const config = { ...await settings(database), ...patch.values };
      await sql`INSERT INTO system_settings (key, value) VALUES ('configuration', ${JSON.stringify(config)}::jsonb)
        ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = now()`.execute(database);
      return audit(database, actor.id, "updated", "system", "configuration", { section: patch.section });
    }
    default: throw new RequestError("Action unavailable.", 404);
  }
}
