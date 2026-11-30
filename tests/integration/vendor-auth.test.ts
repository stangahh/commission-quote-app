import assert from "node:assert/strict";
import { test } from "node:test";
import { assertNoKeyLeak, postQuote, VALID_MEDIUM } from "./helpers.ts";

// Run against a stack where only web has the wrong key (compose.wrong-key.yml), so
// vendor-edge rejects it with 401. run.sh starts that stack after the smoke tests.

test("a wrong vendor key surfaces as 502 VENDOR_AUTH without leaking either key", async () => {
  const res = await postQuote(VALID_MEDIUM);
  assert.equal(res.status, 502, res.text);
  const { error } = JSON.parse(res.text);
  assert.equal(error.code, "VENDOR_AUTH");
  assertNoKeyLeak(res); // the real key
  assertNoKeyLeak(res, process.env.WRONG_VENDOR_API_KEY); // and the one web sent
});
