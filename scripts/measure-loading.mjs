import { chromium, expect, request } from "@playwright/test";
import { performance } from "node:perf_hooks";
const origin = new URL(process.env.LEAVE_BENCH_URL ?? "http://localhost:3000").origin;
const email = process.env.LEAVE_BENCH_EMAIL;
const password = process.env.LEAVE_BENCH_PASSWORD;
const runs = Number(process.env.LEAVE_BENCH_RUNS ?? 5);
if (!email || !password || !Number.isInteger(runs) || runs < 1) {
  throw new Error("Set LEAVE_BENCH_EMAIL and LEAVE_BENCH_PASSWORD to a test administrator. LEAVE_BENCH_RUNS defaults to five.");
}

const api = await request.newContext({ baseURL: origin });
let storageState;
try {
  const login = await api.post("/api/auth/sign-in/email", { headers: { origin }, data: { email, password } });
  if (!login.ok()) throw new Error(`Benchmark sign-in failed (${login.status()}).`);
  storageState = await api.storageState();
} finally { await api.dispose(); }

const browser = await chromium.launch();
const samples = [];
try {
  for (let run = 0; run < runs; run++) {
    const context = await browser.newContext({ baseURL: origin, storageState });
    try {
      const page = await context.newPage();
      const cdp = await context.newCDPSession(page);
      await cdp.send("Network.emulateNetworkConditions", {
        offline: false, latency: 80, downloadThroughput: 1_250_000, uploadThroughput: 625_000,
      });
      let reads = 0;
      let dashboardReads = 0;
      page.on("request", req => {
        const path = new URL(req.url()).pathname;
        if (req.method() !== "GET" || !path.startsWith("/api/tracker/")) return;
        reads++;
        if (path === "/api/tracker/dashboard") dashboardReads++;
      });
      const started = performance.now();
      await page.goto("/dashboard", { waitUntil: "commit" });
      await expect(page.locator(".metric").first().locator("strong")).toHaveText(/^\d+$/);
      const dashboardMs = performance.now() - started;
      const initialReads = reads;
      await page.waitForLoadState("load");
      const scriptBytes = await page.evaluate(() => performance.getEntriesByType("resource")
        .filter(entry => new URL(entry.name).pathname.endsWith(".js"))
        .reduce((bytes, entry) => bytes + entry.encodedBodySize, 0));
      const staffStarted = performance.now();
      await page.getByRole("link", { name: "Staff Management", exact: true }).click();
      await expect(page.getByRole("table")).toBeVisible();
      const staffMs = performance.now() - staffStarted;
      const beforeReturn = dashboardReads;
      const returnStarted = performance.now();
      await page.getByRole("link", { name: "Dashboard", exact: true }).click();
      await expect(page.locator(".metric").first().locator("strong")).toHaveText(/^\d+$/);
      const returnMs = performance.now() - returnStarted;
      await expect(page.getByRole("heading", { name: "Dashboard", exact: true })).toBeVisible();
      const calendarStarted = performance.now();
      await page.getByRole("link", { name: "Leave Calendar", exact: true }).click();
      await expect(page.getByText(/\d+ leave entr(?:y|ies) in view/)).toBeVisible();
      const calendarMs = performance.now() - calendarStarted;
      samples.push({ dashboardMs, initialReads, scriptBytes, staffMs, returnMs, returnReads: dashboardReads - beforeReturn, calendarMs });
    } finally { await context.close(); }
  }
} finally { await browser.close(); }

const median = values => {
  const sorted = values.toSorted((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return Math.round(sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2);
};
console.log(JSON.stringify({
  runs, networkLatencyMs: 80,
  medians: Object.fromEntries(Object.keys(samples[0]).map(key => [key, median(samples.map(sample => sample[key]))])),
}, null, 2));
