import { appendFile } from "node:fs/promises";

const fetchReal = globalThis.fetch;

globalThis.fetch = async (input, options) => {
  if (input !== "https://api.resend.com/emails") return fetchReal(input, options);
  if (options?.headers?.Authorization !== "Bearer test-mailer" || !process.env.LEAVE_TEST_OUTBOX) {
    throw new Error("The test mailer is not configured.");
  }
  await appendFile(process.env.LEAVE_TEST_OUTBOX, options.body + "\n");
  return Response.json({ id: "test-message" });
};
