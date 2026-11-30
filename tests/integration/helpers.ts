import assert from "node:assert/strict";

// Shared bits for the integration tests. Zero dependencies: Node's fetch and test runner,
// run as TypeScript via Node 24 type stripping (so erasable syntax only).

export const BASE_URL = (process.env.BASE_URL ?? "http://localhost:3000").replace(/\/$/, "");

export const VALID_MEDIUM = { loanAmount: 250_000, loanTermInMonths: 360, riskBand: "MEDIUM" };

export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type Fetched = { status: number; headers: Headers; text: string };

export async function request(path: string, init?: RequestInit): Promise<Fetched> {
  const res = await fetch(`${BASE_URL}${path}`, { ...init, signal: AbortSignal.timeout(15_000) });
  return { status: res.status, headers: res.headers, text: await res.text() };
}

export function postQuote(body: unknown): Promise<Fetched> {
  return request("/api/quotes", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
}

// The vendor key must never reach the browser: no api-key header, and the key's value
// appears in no header and not in the body. Only checks the value when it's known.
export function assertNoKeyLeak(res: Fetched, apiKey = process.env.VENDOR_API_KEY) {
  assert.equal(res.headers.get("api-key"), null, "response has an api-key header");
  if (!apiKey) return;
  for (const [name, value] of res.headers) {
    assert.ok(!value.includes(apiKey), `response header ${name} contains the vendor key`);
  }
  assert.ok(!res.text.includes(apiKey), "response body contains the vendor key");
}
