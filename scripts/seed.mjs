import env from "@next/env";
import pg from "pg";

env.loadEnvConfig(process.cwd(), true);
const connectionString = process.env.DEMO_DATABASE_URL;
if (process.env.NODE_ENV === "production" || !connectionString || !process.argv.includes("--demo")) {
  throw new Error("Set DEMO_DATABASE_URL to a separate development database and run npm run db:seed -- --demo.");
}
const target = new URL(connectionString);
if (!target.pathname.toLowerCase().includes("demo")) throw new Error("Use a dedicated PostgreSQL database with demo in its name.");
const client = new pg.Client({ connectionString });
await client.connect();
try {
  await client.query("BEGIN");
  await client.query("SELECT pg_advisory_xact_lock(3217783)");
  const marker = await client.query("SELECT 1 FROM system_settings WHERE key = 'demo_seed_complete'");
  if (!marker.rowCount) {
    const { rows: [admin] } = await client.query("SELECT id FROM users WHERE role = 'admin' AND active ORDER BY \"createdAt\" LIMIT 1");
    if (!admin) throw new Error("Complete first administrator setup on this demo database before seeding.");
    const { rows: [centre] } = await client.query("INSERT INTO centres (name) VALUES ('Riverside Centre') RETURNING id");
    const groups = [
      { team: "Community Services", names: ["Avery Tan", "Noah Lim", "Amira Rahim", "Chloe Ng", "Ethan Goh", "Priya Menon"], rule: [3, 2, 45] },
      { team: "Operations", names: ["Maya Lee", "Isaac Wong", "Sofia Ho", "Adam Koh", "Nadia Hassan", "Ryan Chua"], rule: [2, 3, 60] },
    ];
    const date = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Singapore" }).format(new Date());
    const { rows: [calendar] } = await client.query("SELECT (($1::date - extract(isodow FROM $1::date)::int + 1))::text AS monday", [date]);
    const samples = [
      [0, "AL", 0, 2, "full"], [1, "WFH", 0, 0, "full"], [2, "TR", 1, 1, "am"], [3, "MC", 0, 0, "pm"],
      [4, "EM", 1, 1, "pm"], [5, "CCL", 7, 8, "full"], [6, "OIL", 3, 3, "am"], [7, "AL", 7, 10, "full"],
      [8, "WFH", 2, 2, "full"], [9, "EM", 3, 3, "custom"], [10, "TR", 8, 8, "full"], [11, "AL", 0, 1, "full"],
    ];
    const people = [];
    for (const group of groups) {
      const { rows: [team] } = await client.query("INSERT INTO teams (centre_id, name) VALUES ($1, $2) RETURNING id", [centre.id, group.team]);
      await client.query("INSERT INTO staffing_rules (team_id, minimum, maximum_away, percentage) VALUES ($1, $2, $3, $4)", [team.id, ...group.rule]);
      for (const name of group.names) {
        const { rows: [person] } = await client.query("INSERT INTO staff (full_name, staff_code, centre_id, team_id) VALUES ($1, $2, $3, $4) RETURNING id", [name, "DEMO-" + String(people.length + 1).padStart(2, "0"), centre.id, team.id]);
        people.push(person.id);
      }
    }
    for (const [index, code, offset, end, duration] of samples) {
      const [from, until] = { full: [0, 1440], am: [0, 780], pm: [780, 1440], custom: [600, 690] }[duration];
      await client.query(`
        INSERT INTO leave_entries (staff_id, leave_type_id, start_date, end_date, duration_type, start_minute, end_minute, created_by, updated_by)
        SELECT $1, id, $2::date + $3::int, $2::date + $4::int, $5, $6, $7, $8, $8 FROM leave_types WHERE code = $9
      `, [people[index], calendar.monday, offset, end, duration, from, until, admin.id, code]);
    }
    await client.query("INSERT INTO system_settings (key, value) VALUES ('demo_seed_complete', 'true')");
    console.log("Added 12 fictional staff and sample records.");
  } else console.log("The demonstration data has already been added.");
  await client.query("COMMIT");
} catch (error) {
  await client.query("ROLLBACK");
  throw error;
} finally {
  await client.end();
}
