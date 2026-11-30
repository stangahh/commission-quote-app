import { defineConfig, devices } from "@playwright/test";

// Runs against the real Compose stack; e2e/run.sh starts it and runs both projects.

// Unscenarioed requests only pass reliably with random failures off, so require confirmation.
if (process.env.FAILURE_RATE !== "0") {
  throw new Error(
    "Set FAILURE_RATE=0 and run against a stack started with FAILURE_RATE=0 (e2e/run.sh does both)",
  );
}

const CI = !!process.env.CI;

export default defineConfig({
  testDir: "./tests",
  // The slowest test (timeout scenario) takes about 3s plus a page load; 15s leaves CI headroom.
  timeout: 15_000,
  // Parallel-safe: scenarios are deterministic and flaky-once is keyed per request id.
  fullyParallel: true,
  forbidOnly: CI,
  retries: CI ? 1 : 0,
  reporter: [["list"], ...(CI ? [["github"] as const] : []), ["html", { open: "never" }]],
  use: {
    baseURL: process.env.BASE_URL ?? "http://localhost:3000",
    trace: "on-first-retry",
    screenshot: "only-on-failure",
  },
  projects: [
    {
      name: "chromium",
      use: { ...devices["Desktop Chrome"] },
      testIgnore: /wrong-key\.spec\.ts/,
    },
    {
      // Needs web restarted with a wrong key (compose.wrong-key.yml); run.sh runs it after the main suite.
      name: "wrong-key",
      use: { ...devices["Desktop Chrome"] },
      testMatch: /wrong-key\.spec\.ts/,
    },
  ],
});
