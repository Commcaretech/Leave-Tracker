import { checkOrigin, initialise, jsonBody, requestPasswordReset, requireSession, resetPassword, setupOpen, throttle } from "@/server/auth";
import { settings, sql, write, RequestError } from "@/server/db";
import { errorReply, reply } from "@/server/http";
import { dashboard, directory, exportRecords, leaveDetail, leaveRecords, parseFilter, scheduleData, settingsData, staffDirectory, usersData } from "@/server/read";
import { mutate } from "@/server/write";

export async function GET(request: Request, context: RouteContext<"/api/tracker/[action]">) {
  try {
    const { actor } = await requireSession(request.headers);
    const { action } = await context.params;
    const query = new URL(request.url).searchParams;
    const filter = parseFilter(query);
    switch (action) {
      case "directory": return reply(await directory(actor));
      case "dashboard": return reply(await dashboard(actor, await settings()));
      case "calendar":
      case "availability": return reply(await scheduleData(actor, filter, await settings()));
      case "detail": return reply(await leaveDetail(actor, query.get("id") ?? ""));
      case "my-leave":
      case "records": return reply(await leaveRecords(actor, filter, action === "my-leave" ? "my" : "records", await settings()));
      case "export": return new Response("\ufeff" + await exportRecords(actor, filter, await settings()), {
        headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": 'attachment; filename="leave-records.csv"', "Cache-Control": "private, no-store" },
      });
      case "staff": return reply(await staffDirectory(actor, filter, query.get("status")));
      case "users": return reply(await usersData(actor));
      case "settings": return reply(await settingsData(actor, filter.page));
      default: return reply({ error: "Unavailable." }, 404);
    }
  } catch (error) { return errorReply(error); }
}

export async function POST(request: Request, context: RouteContext<"/api/tracker/[action]">) {
  try {
    checkOrigin(request);
    const { action } = await context.params;
    const body = await jsonBody(request);
    if (action === "setup") {
      await throttle(request, action, 12);
      if (!await setupOpen()) throw new RequestError("Initial setup is closed.", 404);
      await initialise(body);
      return reply({ ok: true });
    }
    if (action === "activate") return reply({ error: "Open the sign-in page to reset your password." }, 404);
    if (action === "password-reset-request" || action === "password-reset") {
      await (action === "password-reset-request" ? requestPasswordReset : resetPassword)(request, body);
      return reply({ ok: true });
    }
    const { actor, sessionId } = await requireSession(request.headers);
    if (action === "password") await throttle(request, action, 8, actor.id);
    return reply(await write(async transaction => {
      const { rows } = await sql<typeof actor>`
        SELECT u.id, u.name, u.email, u.role, u.staff_id, ARRAY(
          SELECT team_id FROM manager_team_assignments WHERE user_id = u.id
        ) AS teams FROM users u JOIN "session" ss ON ss."userId" = u.id
        WHERE u.id = ${actor.id} AND u.active AND ss.id = ${sessionId} AND ss."expiresAt" > now()
          AND ss."createdAt" > now() - make_interval(hours => ${(await settings(transaction)).sessionHours})`.execute(transaction);
      if (!rows[0]) throw new RequestError("Sign in again to continue.", 401);
      return mutate(transaction, rows[0], action, body);
    }));
  } catch (error) { return errorReply(error); }
}
