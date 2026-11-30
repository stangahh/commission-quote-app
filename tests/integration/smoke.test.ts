import assert from "node:assert/strict";
import { before, test } from "node:test";
import { assertNoKeyLeak, BASE_URL, postQuote, request, UUID, VALID_MEDIUM } from "./helpers.ts";

// End-to-end smoke test through the real stack: browser-facing web -> vendor-edge -> Specmatic.
// Needs a stack started with FAILURE_RATE=0 (vendor-edge otherwise fails some requests at
// random), and FAILURE_RATE=0 set here too as the caller's confirmation. run.sh does both.

before(() => {
  assert.equal(
    process.env.FAILURE_RATE,
    "0",
    "Set FAILURE_RATE=0 and run against a stack started with FAILURE_RATE=0 (see tests/integration/run.sh)",
  );
});

test(`POST /api/quotes with a valid MEDIUM body returns the quote (${BASE_URL})`, async () => {
  const res = await postQuote(VALID_MEDIUM);
  assert.equal(res.status, 200, res.text);
  const quote = JSON.parse(res.text);
  assert.match(quote.quoteId, UUID);
  assert.equal(quote.commissionRate, 0.02);
  assert.equal(quote.totalCommission, 5000);
  assert.deepEqual(Object.keys(quote).sort(), ["commissionRate", "quoteId", "totalCommission"]);
  assert.match(res.headers.get("x-request-id") ?? "", UUID);
  assertNoKeyLeak(res);
});

test("POST /api/quotes with an invalid body returns 400 INVALID_INPUT with field errors", async () => {
  const res = await postQuote({ ...VALID_MEDIUM, loanAmount: -1 });
  assert.equal(res.status, 400, res.text);
  const { error } = JSON.parse(res.text);
  assert.equal(error.code, "INVALID_INPUT");
  assert.ok(Array.isArray(error.fieldErrors?.loanAmount) && error.fieldErrors.loanAmount.length > 0);
  assert.match(error.requestId, UUID);
  assertNoKeyLeak(res);
});

test("POST /api/quotes with malformed JSON returns 400 INVALID_INPUT", async () => {
  const res = await request("/api/quotes", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: "{not json",
  });
  assert.equal(res.status, 400, res.text);
  assert.equal(JSON.parse(res.text).error.code, "INVALID_INPUT");
  assertNoKeyLeak(res);
});

test("GET / serves the quote form page", async () => {
  const res = await request("/");
  assert.equal(res.status, 200);
  assert.match(res.headers.get("content-type") ?? "", /text\/html/);
  assert.ok(res.text.includes("Commission Quote"), "page is missing the heading");
  assertNoKeyLeak(res);
});
