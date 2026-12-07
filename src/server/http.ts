import { z } from "zod";
import { RequestError } from "./db";

export function reply(data: unknown, status = 200) {
  return Response.json(data ?? { ok: true }, { status, headers: { "Cache-Control": "private, no-store" } });
}

export function errorReply(error: unknown) {
  if (error instanceof RequestError) return reply({ error: error.message }, error.status);
  if (error instanceof z.ZodError) return reply({ error: error.issues.map(issue => issue.message).join(" ") }, 400);
  const code = error && typeof error === "object" && "code" in error ? error.code : undefined;
  if (code === "23505") return reply({ error: "A record already uses that name, code, date, email or staff link." }, 409);
  if (code === "23503" || code === "23514") return reply({ error: "Check that the selected records and values are valid." }, 400);
  console.error("Tracker request failed", { code: typeof code === "string" ? code : "unexpected" });
  return reply({ error: "The tracker could not complete this request. Try again or contact your administrator." }, 500);
}
