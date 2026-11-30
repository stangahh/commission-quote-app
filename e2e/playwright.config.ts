import { defineConfig, devices } from "@playwright/test";

// End-to-end tests against the real Compose stack (web -> vendor-edge -> Specmatic mock).
// run.sh starts the stack and runs both projects; see the README's Testing section.

// Requests without a scenario header (the / tests, the API band tests) only pass reliably when
// vendor-edge never fails at random, so require the caller to confirm the stack has it off.
if (process.env.FAILURE_RATE !== "0") {
  throw new Error(
    "Set FAILURE_RATE=0 and run against a stack started with FAILURE_RATE=0 (e2e/run.sh does both)",
  );
}

const CI = !!process.env.CI;

export default defineConfig({
  testDir: "./tests",
  // The slowest test, the timeout scenario, takes VENDOR_TIMEOUT_MS (3s) plus a page load.
  // 15s leaves room for that on a loaded CI runner without letting a hang drag on.
  timeout: 15_000,
  // Safe in parallel: every vendor scenario is deterministic, and flaky-once is keyed
  // per request id, so concurrent tests can't consume each other's failure.
  fullyParallel: true,
  forbidOnly: CI,
  retries: CI ? 1 : 0,
  reporter: CI
    ? [["list"], ["github"], ["html", { open: "never" }]]
    : [["list"], ["html", { open: "never" }]],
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
      // Needs web restarted with a wrong vendor key (compose.wrong-key.yml); run.sh runs it
      // on its own after the main suite. Skipped when WRONG_VENDOR_API_KEY isn't set.
      name: "wrong-key",
      use: { ...devices["Desktop Chrome"] },
      testMatch: /wrong-key\.spec\.ts/,
    },
  ],
});
