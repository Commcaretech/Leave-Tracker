import env from "@next/env";
import { readFile, readdir } from "node:fs/promises";
import pg from "pg";

env.loadEnvConfig(process.cwd());
const connectionString = process.env.DATABASE_URL_UNPOOLED || process.env.DATABASE_URL;
if (!connectionString) throw new Error("Set DATABASE_URL in .env.local first.");
const client = new pg.Client({ connectionString });
await client.connect();
try {
  await client.query("BEGIN");
  await client.query("SELECT pg_advisory_xact_lock(3217782)");
  await client.query("CREATE TABLE IF NOT EXISTS schema_migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())");
  const applied = new Set((await client.query("SELECT name FROM schema_migrations")).rows.map(row => row.name));
  const directory = new URL("../migrations/", import.meta.url);
  for (const filename of (await readdir(directory)).filter(name => /^\d+.*\.sql$/.test(name)).sort()) {
    if (applied.has(filename)) continue;
    await client.query(await readFile(new URL(filename, directory), "utf8"));
    await client.query("INSERT INTO schema_migrations (name) VALUES ($1)", [filename]);
    console.log("Applied", filename);
  }
  await client.query("COMMIT");
} catch (error) {
  await client.query("ROLLBACK");
  throw error;
} finally {
  await client.end();
}
