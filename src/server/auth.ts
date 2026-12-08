import { createHash, createHmac, randomInt, randomUUID, timingSafeEqual } from "node:crypto";
import { betterAuth } from "better-auth";
import { hashPassword, verifyPassword } from "better-auth/crypto";
import { after } from "next/server";
import { z } from "zod";
import { email, name, password, type Actor } from "@/lib/domain";
import { audit, db, pool, RequestError, settings, sql, write, type Database } from "./db";

function baseUrl() {
  return process.env.BETTER_AUTH_URL ?? "http://localhost:3000";
}

let auth: ReturnType<typeof createAuth> | undefined;
function createAuth() {
  if (!process.env.DATABASE_URL || !process.env.BETTER_AUTH_SECRET || process.env.BETTER_AUTH_SECRET.length < 32) {
    throw new RequestError("Configure the database and authentication secret before signing in.", 503);
  }
  return betterAuth({
    baseURL: baseUrl(),
    secret: process.env.BETTER_AUTH_SECRET,
    database: pool,
    user: { modelName: "users" },
    emailAndPassword: { enabled: true, disableSignUp: true, minPasswordLength: 12, maxPasswordLength: 128 },
    session: { expiresIn: 7 * 86400, disableSessionRefresh: true },
    advanced: { useSecureCookies: new URL(baseUrl()).protocol === "https:" },
    rateLimit: { enabled: false }, // The route applies database-backed limits before invoking Better Auth.
    databaseHooks: {
      session: {
        create: {
          before: async session => {
            const row = await sql<{ active: boolean }>`SELECT active FROM users WHERE id = ${session.userId}`.execute(db);
            return row.rows[0]?.active === true ? undefined : false;
          },
          after: async session => {
            await sql`UPDATE users SET last_login = now() WHERE id = ${session.userId}`.execute(db);
          },
        },
      },
    },
  });
}
export const getAuth = () => auth ??= createAuth();

export function checkOrigin(request: Request) {
  if (request.headers.get("origin") !== new URL(baseUrl()).origin) throw new RequestError("The request origin is not permitted.", 403);
  if (!request.headers.get("content-type")?.startsWith("application/json")) throw new RequestError("Expected JSON request.", 415);
}

export async function jsonBody(request: Request): Promise<unknown> {
  const reader = request.body?.getReader();
  if (!reader) throw new RequestError("Expected a request body.");
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let size = 0;
  let body = "";
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > 200000) {
        await reader.cancel();
        throw new RequestError("The request is too large.", 413);
      }
      body += decoder.decode(value, { stream: true });
    }
    return JSON.parse(body + decoder.decode());
  } catch (error) {
    if (error instanceof RequestError) throw error;
    throw new RequestError("Invalid JSON request.");
  }
}
const digest = (value: string) => createHash("sha256").update(value).digest("hex");

export async function throttle(request: Request, action: string, maximum: number, identifier?: string, scope: "ip" | "global" = "ip") {
  const ip = scope === "global" ? "global" : process.env.VERCEL ? request.headers.get("x-vercel-forwarded-for")?.split(",")[0]?.trim() : "local";
  const key = digest(action + ":" + (ip || "unknown") + ":" + (identifier ?? ""));
  // Expired keys are pruned as part of the authentication workload.
  if (Math.random() < 0.02) await sql`DELETE FROM auth_limits WHERE until_at < now() - interval '5 minutes'`.execute(db);
  const { rows } = await sql<{ hits: number }>`
    INSERT INTO auth_limits (key, hits, until_at) VALUES (${key}, 1, now() + interval '1 minute')
    ON CONFLICT (key) DO UPDATE SET
      hits = CASE WHEN auth_limits.until_at <= now() THEN 1 ELSE least(auth_limits.hits + 1, 10000) END,
      until_at = CASE WHEN auth_limits.until_at <= now() THEN excluded.until_at ELSE auth_limits.until_at END
    RETURNING hits`.execute(db);
  if (rows[0].hits > maximum) throw new RequestError("Too many attempts. Wait one minute and try again.", 429);
}

export async function actorFor(userId: string, database: Database = db) {
  const { rows } = await sql<Actor>`
    SELECT u.id, u.name, u.email, u.role, u.staff_id,
      ARRAY(SELECT team_id FROM manager_team_assignments WHERE user_id = u.id) AS teams
    FROM users u WHERE u.id = ${userId} AND u.active`.execute(database);
  return rows[0] ?? null;
}

export async function currentSession(headers: Headers) {
  const session = await getAuth().api.getSession({ headers });
  if (!session) return null;
  const config = await settings();
  if (Date.now() - new Date(session.session.createdAt).getTime() >= config.sessionHours * 3600000) return null;
  const actor = await actorFor(session.user.id);
  return actor ? { actor, sessionId: session.session.id } : null;
}

export async function currentActor(headers: Headers) {
  return (await currentSession(headers))?.actor ?? null;
}

export async function requireSession(headers: Headers) {
  const session = await currentSession(headers);
  if (!session) throw new RequestError("Sign in again to continue.", 401);
  return session;
}

export function requireAdmin(actor: Actor) {
  if (actor.role !== "admin") throw new RequestError("Administrator access is required.", 403);
}

export async function setupOpen() {
  if (!process.env.DATABASE_URL) return false;
  const { rows } = await sql<{ open: boolean }>`
    SELECT NOT EXISTS (SELECT 1 FROM system_settings WHERE key = 'setup_complete')
      AND NOT EXISTS (SELECT 1 FROM users WHERE role = 'admin') AS open`.execute(db);
  return rows[0].open;
}

const setupForm = z.object({ name, email, password, confirm: z.string(), secret: z.string().max(500) })
  .refine(value => value.password === value.confirm, { message: "Passwords must match.", path: ["confirm"] });

export async function initialise(body: unknown) {
  const form = setupForm.parse(body);
  const secret = process.env.INITIAL_SETUP_SECRET;
  if (!secret || secret.length < 32 || !timingSafeEqual(Buffer.from(digest(form.secret)), Buffer.from(digest(secret)))) {
    throw new RequestError("The setup secret is incorrect or setup has not been configured.", 403);
  }
  getAuth();
  const hash = await hashPassword(form.password);
  await write(async transaction => {
    const status = await sql<{ closed: boolean }>`SELECT EXISTS (SELECT 1 FROM system_settings WHERE key = 'setup_complete')
      OR EXISTS (SELECT 1 FROM users WHERE role = 'admin') AS closed`.execute(transaction);
    if (status.rows[0].closed) throw new RequestError("Initial setup is closed.", 404);
    const id = randomUUID();
    await sql`INSERT INTO users (id, name, email, role, "emailVerified") VALUES (${id}, ${form.name}, ${form.email}, 'admin', true)`.execute(transaction);
    await setCredential(transaction, id, hash);
    await sql`INSERT INTO system_settings (key, value) VALUES ('setup_complete', 'true')`.execute(transaction);
    await audit(transaction, id, "initialized", "system", "setup");
  });
}

export async function setCredential(transaction: Database, userId: string, hash: string) {
  await sql`INSERT INTO account (id, "accountId", "providerId", "userId", password)
    VALUES (${randomUUID()}, ${userId}, 'credential', ${userId}, ${hash})
    ON CONFLICT ("providerId", "accountId") DO UPDATE SET password = excluded.password, "updatedAt" = now()`.execute(transaction);
  await sql`DELETE FROM "session" WHERE "userId" = ${userId}`.execute(transaction);
  await sql`DELETE FROM password_reset_codes WHERE user_id = ${userId}`.execute(transaction);
}

function resetCodeHash(address: string, code: string) {
  const secret = process.env.BETTER_AUTH_SECRET;
  if (!secret || secret.length < 32) throw new RequestError("Password reset is temporarily unavailable.", 503);
  return createHmac("sha256", secret).update(JSON.stringify(["password-reset", address, code])).digest("hex");
}

export async function requestPasswordReset(request: Request, body: unknown) {
  const { email: address } = z.object({ email }).parse(body);
  const apiKey = process.env.RESEND_API_KEY;
  const from = process.env.PASSWORD_RESET_FROM;
  if (!apiKey || !from) throw new RequestError("Password reset email is unavailable. Contact your administrator.", 503);
  await throttle(request, "password-reset-send", 12);
  await throttle(request, "password-reset-send-address", 1, address, "global");

  const code = randomInt(100_000_000).toString().padStart(8, "0");
  const hash = resetCodeHash(address, code);
  const recipient = await write(async transaction => {
    const { rows } = await sql<{ id: string; email: string }>`SELECT id, email FROM users WHERE email = ${address} AND active`.execute(transaction);
    if (!rows[0]) return null;
    await sql`INSERT INTO password_reset_codes (user_id, code_hash, expires_at)
      VALUES (${rows[0].id}, ${hash}, now() + interval '10 minutes')
      ON CONFLICT (user_id) DO UPDATE SET code_hash = excluded.code_hash, expires_at = excluded.expires_at`.execute(transaction);
    return rows[0].email;
  });
  if (!recipient) return;

  after(async () => {
    try {
      const result = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          from,
          to: [recipient],
          subject: "Your Leave Tracker password reset code",
          text: `Your Leave Tracker password reset code is ${code}. It expires in 10 minutes and can be used once. If you did not request a code, you can ignore this email.`,
        }),
        signal: AbortSignal.timeout(5000),
      });
      if (!result.ok) console.error("Password reset email was rejected", { status: result.status });
    } catch {
      console.error("Password reset email delivery could not be confirmed");
    }
  });
}

const resetForm = z.object({ email, code: z.string().trim().regex(/^\d{8}$/, "Enter the eight-digit code."), password, confirm: z.string() })
  .refine(value => value.password === value.confirm, "Passwords must match.");

export async function resetPassword(request: Request, body: unknown) {
  const form = resetForm.parse(body);
  await throttle(request, "password-reset-verify", 30);
  await throttle(request, "password-reset-verify-address", 5, form.email, "global");
  const codeHash = resetCodeHash(form.email, form.code);
  await write(async transaction => {
    const { rows } = await sql<{ id: string }>`SELECT u.id FROM password_reset_codes r JOIN users u ON u.id = r.user_id
      WHERE u.email = ${form.email} AND r.code_hash = ${codeHash} AND r.expires_at > now() AND u.active`.execute(transaction);
    if (!rows[0]) throw new RequestError("This code is invalid or expired. Check the email and code or request a new one.");
    await setCredential(transaction, rows[0].id, await hashPassword(form.password));
    await sql`UPDATE users SET "emailVerified" = true, "updatedAt" = now() WHERE id = ${rows[0].id}`.execute(transaction);
    await audit(transaction, rows[0].id, "set_password", "user", rows[0].id);
  });
}

export async function changePassword(transaction: Database, actor: Actor, body: unknown) {
  const form = z.object({ current: z.string().max(128), password, confirm: z.string() })
    .refine(value => value.password === value.confirm, "Passwords must match.").parse(body);
  const { rows } = await sql<{ password: string }>`SELECT password FROM account WHERE "userId" = ${actor.id} AND "providerId" = 'credential'`.execute(transaction);
  if (!rows[0]?.password || !await verifyPassword({ hash: rows[0].password, password: form.current })) {
    throw new RequestError("The current password is incorrect.", 403);
  }
  await setCredential(transaction, actor.id, await hashPassword(form.password));
  await audit(transaction, actor.id, "changed_password", "user", actor.id);
}
