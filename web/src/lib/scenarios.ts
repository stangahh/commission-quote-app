// Deterministic vendor scenarios for the /scenarios demo page and the E2E tests.
// The browser sends one in SCENARIO_HEADER; the /api/quotes route forwards it to the
// vendor only when ENABLE_DEMO_SCENARIOS=true and the value is in this allowlist.
// vendor-edge (the mock vendor) then responds with exactly that behaviour. With the flag
// off the header is ignored entirely (not validated, not forwarded, not logged), so the
// real vendor never sees it.

export const SCENARIO_HEADER = "x-mock-scenario";

export const VENDOR_SCENARIOS = [
  "slow", // delays ~1.5s, then succeeds (shows the loading state)
  "flaky-once", // 503 on the first attempt, success on our retry
  "unavailable", // 503 on every attempt
  "server-error", // 500 (not retried)
  "unauthorized", // 401, as if our api-key were wrong
  "rejected", // 400, as if our validation had drifted from the vendor's
  "bad-response", // 200 with a body that breaks the contract
  "empty-response", // 204 with no body
  "timeout", // responds after our VENDOR_TIMEOUT_MS has elapsed
] as const;

export type VendorScenario = (typeof VENDOR_SCENARIOS)[number];

export function isVendorScenario(value: unknown): value is VendorScenario {
  return typeof value === "string" && (VENDOR_SCENARIOS as readonly string[]).includes(value);
}
