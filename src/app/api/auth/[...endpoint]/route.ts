import { checkOrigin, getAuth, jsonBody, throttle } from "@/server/auth";
import { errorReply, reply } from "@/server/http";

export async function POST(request: Request, context: RouteContext<"/api/auth/[...endpoint]">) {
  try {
    const { endpoint } = await context.params;
    const action = endpoint.join("/");
    if (action !== "sign-in/email" && action !== "sign-out") return reply({ error: "Unavailable." }, 404);
    checkOrigin(request);
    const body = await jsonBody(request.clone());
    if (action === "sign-in/email") {
      await throttle(request, "signin", 30);
      const identifier = body && typeof body === "object" && "email" in body && typeof body.email === "string"
        ? body.email.trim().toLowerCase().slice(0, 254) : "";
      await throttle(request, "signin-account", 8, identifier);
      // Allow only the fields used by the sign-in screen.
      if (!identifier || !body || typeof body !== "object" || !("password" in body) || typeof body.password !== "string" || body.password.length > 128) {
        return reply({ error: "Enter your email and password." }, 400);
      }
      return getAuth().handler(new Request(request.url, { method: "POST", headers: request.headers,
        body: JSON.stringify({ email: identifier, password: body.password }) }));
    }
    return getAuth().handler(request);
  } catch (error) { return errorReply(error); }
}
