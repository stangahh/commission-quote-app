import { VENDOR_SCENARIOS as WEB_SCENARIOS } from "../../web/src/lib/scenarios";
import { SCENARIOS as EDGE_SCENARIOS } from "../../vendor-edge/src/scenarios";
import { apiTest as test, BAND_QUOTES, expect, QUOTES_PATH, UUID, VALID_MEDIUM } from "./support";

// POST /api/quotes through the real stack, with no browser. The apiTest fixture checks every
// response for the vendor key.

const SCENARIO_HEADER = "x-mock-scenario";

for (const band of ["LOW", "MEDIUM", "HIGH"] as const) {
  test(`a valid ${band} body returns the ${band} quote`, async ({ api }) => {
    const res = await api.post(QUOTES_PATH, { data: { ...VALID_MEDIUM, riskBand: band } });
    expect(res.status(), await res.text()).toBe(200);
    const quote = await res.json();
    expect(Object.keys(quote).sort()).toEqual(["commissionRate", "quoteId", "totalCommission"]);
    expect(quote.quoteId).toMatch(UUID);
    expect(quote.commissionRate).toBe(BAND_QUOTES[band].rate);
    expect(quote.totalCommission).toBe(BAND_QUOTES[band].total);
    expect(res.headers()["x-request-id"]).toMatch(UUID);
    expect(res.headers()["x-vendor-attempts"]).toBe("1");
  });
}

test("an invalid body returns 400 INVALID_INPUT with field errors", async ({ api }) => {
  const res = await api.post(QUOTES_PATH, {
    data: { loanAmount: -1, loanTermInMonths: 481, riskBand: "EXTREME" },
  });
  expect(res.status(), await res.text()).toBe(400);
  const { error } = await res.json();
  expect(error.code).toBe("INVALID_INPUT");
  expect(error.fieldErrors.loanAmount).toEqual(["Loan amount must be greater than 0"]);
  expect(error.fieldErrors.loanTermInMonths).toEqual(["Loan term can be at most 480 months"]);
  expect(error.fieldErrors.riskBand).toEqual(["Select a risk band"]);
  expect(error.requestId).toMatch(UUID);
  expect(res.headers()["x-request-id"]).toBe(error.requestId);
  // Rejected before the vendor is called.
  expect(res.headers()["x-vendor-attempts"]).toBeUndefined();
});

test("malformed JSON returns 400 INVALID_INPUT", async ({ api }) => {
  const res = await api.post(QUOTES_PATH, {
    headers: { "content-type": "application/json" },
    // A Buffer goes out as-is; a string would be JSON-encoded into a valid JSON string.
    data: Buffer.from("{not json"),
  });
  expect(res.status(), await res.text()).toBe(400);
  const { error } = await res.json();
  expect(error.code).toBe("INVALID_INPUT");
  expect(error.message).toBe("The request body must be valid JSON.");
  expect(res.headers()["x-request-id"]).toMatch(UUID);
});

test("an unknown x-mock-scenario returns 400 INVALID_INPUT", async ({ api }) => {
  const res = await api.post(QUOTES_PATH, {
    headers: { [SCENARIO_HEADER]: "no-such-scenario" },
    data: VALID_MEDIUM,
  });
  expect(res.status(), await res.text()).toBe(400);
  const { error } = await res.json();
  expect(error.code).toBe("INVALID_INPUT");
  expect(error.message).toBe("Unknown demo scenario");
  expect(res.headers()["x-vendor-attempts"]).toBeUndefined();
});

const VENDOR_SCENARIOS = [
  { scenario: "slow", status: 200, attempts: 1 },
  { scenario: "flaky-once", status: 200, attempts: 2 },
  { scenario: "unavailable", status: 502, code: "VENDOR_UNAVAILABLE", attempts: 2 },
  { scenario: "server-error", status: 502, code: "VENDOR_UNAVAILABLE", attempts: 1 },
  { scenario: "unauthorized", status: 502, code: "VENDOR_AUTH", attempts: 1 },
  { scenario: "rejected", status: 502, code: "VENDOR_REJECTED", attempts: 1 },
  { scenario: "bad-response", status: 502, code: "VENDOR_BAD_RESPONSE", attempts: 1 },
  { scenario: "empty-response", status: 502, code: "VENDOR_BAD_RESPONSE", attempts: 1 },
  { scenario: "timeout", status: 504, code: "VENDOR_TIMEOUT", attempts: 1 },
] as const;

test("the table covers every vendor scenario web forwards and vendor-edge implements", () => {
  const ids = VENDOR_SCENARIOS.map((row) => row.scenario);
  expect(ids).toEqual([...WEB_SCENARIOS]);
  expect(ids).toEqual([...EDGE_SCENARIOS]);
});

test.describe("vendor scenarios", () => {
  for (const { scenario, status, attempts, ...rest } of VENDOR_SCENARIOS) {
    const code = "code" in rest ? rest.code : undefined;
    test(`${scenario}: ${status}${code ? ` ${code}` : ""}, ${attempts} vendor attempt(s)`, async ({ api }) => {
      const res = await api.post(QUOTES_PATH, {
        headers: { [SCENARIO_HEADER]: scenario },
        data: VALID_MEDIUM,
      });
      expect(res.status(), await res.text()).toBe(status);
      expect(res.headers()["x-vendor-attempts"]).toBe(String(attempts));
      const requestId = res.headers()["x-request-id"];
      expect(requestId).toMatch(UUID);
      const body = await res.json();
      if (code) {
        expect(body.error.code).toBe(code);
        expect(body.error.requestId).toBe(requestId);
      } else {
        expect(body.totalCommission).toBe(BAND_QUOTES.MEDIUM.total);
      }
    });
  }
});
