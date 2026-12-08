import { defineConfig, devices } from "@playwright/test";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";

const database = process.env.TEST_DATABASE_URL;
if (!database || !new URL(database).pathname.endsWith("_e2e")) {
  throw new Error("Set TEST_DATABASE_URL to a fresh, migrated, disposable PostgreSQL database with a name ending in _e2e.");
}
if (!process.env.INITIAL_SETUP_SECRET || !process.env.BETTER_AUTH_SECRET) {
  throw new Error("Set disposable INITIAL_SETUP_SECRET and BETTER_AUTH_SECRET values for the test run.");
}
const origin = "http://localhost:3319";
const outbox = process.env.LEAVE_TEST_OUTBOX ?? join(tmpdir(), `leave-test-mail-${randomUUID()}.jsonl`);
process.env.LEAVE_TEST_OUTBOX = outbox;
const testMailer = new URL("./tests/mail-stub.mjs", import.meta.url).href;
export default defineConfig({
  testDir: "./tests", testMatch: "**/*.spec.ts", workers: 1, retries: 0, timeout: 90000,
  use: { ...devices["Desktop Chrome"], baseURL: origin, actionTimeout: 10000, trace: "off" },
  webServer: {
    command: "npm run start -- --hostname localhost --port 3319",
    url: origin + "/login", reuseExistingServer: false, timeout: 60000,
    env: {
      DATABASE_URL: database, BETTER_AUTH_URL: origin,
      NODE_OPTIONS: `${process.env.NODE_OPTIONS ?? ""} --import=${testMailer}`.trim(),
      LEAVE_TEST_OUTBOX: outbox, RESEND_API_KEY: "test-mailer", PASSWORD_RESET_FROM: "leave@example.test",
    },
  },
});
