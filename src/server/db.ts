import { Kysely, PostgresDialect, sql, type Transaction } from "kysely";
import { Pool } from "pg";
import { defaults, settingsSchema } from "@/lib/domain";

const shared = globalThis as typeof globalThis & { leavePool?: Pool };
export const pool = shared.leavePool ?? new Pool({
  connectionString: process.env.DATABASE_URL,
  max: 5,
  idleTimeoutMillis: 15000,
  connectionTimeoutMillis: 8000,
});
if (process.env.NODE_ENV !== "production") shared.leavePool = pool;

export const db = new Kysely<Record<string, never>>({ dialect: new PostgresDialect({ pool }) });
export type Database = typeof db | Transaction<Record<string, never>>;
export { sql };

export class RequestError extends Error {
  constructor(message: string, readonly status = 400) { super(message); }
}

export async function settings(database: Database = db) {
  const row = (await sql<{ value: unknown }>`SELECT value FROM system_settings WHERE key = 'configuration'`.execute(database)).rows[0];
  return row ? settingsSchema.parse(row.value) : defaults;
}

export async function write<T>(action: (transaction: Database) => Promise<T>) {
  return db.transaction().execute(async transaction => {
    // Serialize tracker mutations across instances so scope, overlap and account guards are atomic.
    await sql`SELECT pg_advisory_xact_lock(3217783)`.execute(transaction);
    return action(transaction);
  });
}

export async function audit(database: Database, user: string | null, action: string, entity: string, id: string, metadata: Record<string, string | number | boolean> = {}) {
  await sql`INSERT INTO audit_logs (user_id, action, entity_type, entity_id, metadata)
    VALUES (${user}, ${action}, ${entity}, ${id}, ${JSON.stringify(metadata)}::jsonb)`.execute(database);
}
