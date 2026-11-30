// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import type { ApiErrorBody } from "@/lib/quote-api";
import { ConfigError } from "./config";
import { createQuoteHandler } from "./quote-handler";
import type { VendorResult } from "./vendor-client";

const valid = { loanAmount: 250_000, loanTermInMonths: 360, riskBand: "MEDIUM" };
const quote = {
  quoteId: "3f2b8c1e-6d4a-4f7b-9c2e-1a5d8e9f0b12",
  commissionRate: 0.02,
  totalCommission: 5000,
};
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

function post(body: string, extraHeaders: Record<string, string> = {}) {
  return new Request("http://localhost/api/quotes", {
    method: "POST",
    headers: { "content-type": "application/json", ...extraHeaders },
    body,
  });
}

function handlerReturning(
  result: VendorResult | (() => Promise<VendorResult>),
  { scenariosEnabled = false }: { scenariosEnabled?: boolean } = {},
) {
  const requestQuote = vi.fn(typeof result === "function" ? result : async () => result);
  return { POST: createQuoteHandler({ requestQuote, scenariosEnabled: () => scenariosEnabled }), requestQuote };
}

async function errorOf(res: Response) {
  const body = (await res.json()) as ApiErrorBody;
  expect(body.error.requestId).toBe(res.headers.get("x-request-id"));
  return body.error;
}

let warn: MockInstance;
let error: MockInstance;
beforeEach(() => {
  warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  error = vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

describe("POST /api/quotes", () => {
  it("returns 400 INVALID_INPUT for invalid JSON, without calling the vendor", async () => {
    const { POST, requestQuote } = handlerReturning({ ok: true, quote, attempts: 1 });
    const res = await POST(post("{not json"));
    expect(res.status).toBe(400);
    expect(res.headers.get("x-request-id")).toMatch(UUID);
    expect((await errorOf(res)).code).toBe("INVALID_INPUT");
    expect(requestQuote).not.toHaveBeenCalled();
  });

  it("returns 400 with fieldErrors for invalid input", async () => {
    const { POST, requestQuote } = handlerReturning({ ok: true, quote, attempts: 1 });
    const res = await POST(post(JSON.stringify({ loanAmount: -1, loanTermInMonths: 12.5 })));
    expect(res.status).toBe(400);
    const err = await errorOf(res);
    expect(err.code).toBe("INVALID_INPUT");
    expect(err.fieldErrors).toEqual({
      loanAmount: ["Loan amount must be greater than 0"],
      loanTermInMonths: ["Loan term must be a whole number of months"],
      riskBand: ["Select a risk band"],
    });
    expect(requestQuote).not.toHaveBeenCalled();
  });

  it("returns 200 with the quote and an x-request-id", async () => {
    const { POST, requestQuote } = handlerReturning({ ok: true, quote, attempts: 1 });
    const res = await POST(post(JSON.stringify(valid)));
    expect(res.status).toBe(200);
    expect(res.headers.get("x-request-id")).toMatch(UUID);
    await expect(res.json()).resolves.toEqual(quote);
    expect(res.headers.get("x-vendor-attempts")).toBe("1");
    expect(requestQuote).toHaveBeenCalledWith(valid, { requestId: res.headers.get("x-request-id") });
    expect(warn).not.toHaveBeenCalled();
    expect(error).not.toHaveBeenCalled();
  });

  it("returns 504 VENDOR_TIMEOUT on a timeout", async () => {
    const { POST } = handlerReturning({ ok: false, kind: "timeout", attempts: 1 });
    const res = await POST(post(JSON.stringify(valid)));
    expect(res.status).toBe(504);
    const err = await errorOf(res);
    expect(err.code).toBe("VENDOR_TIMEOUT");
    expect(err.message).toBe("The quote service took too long to respond. Please try again.");
  });

  it("returns 502 VENDOR_AUTH without mentioning the key, and logs one structured line", async () => {
    const { POST } = handlerReturning({ ok: false, kind: "auth", status: 401, attempts: 1 });
    const res = await POST(post(JSON.stringify(valid)));
    expect(res.status).toBe(502);
    const err = await errorOf(res);
    expect(err.code).toBe("VENDOR_AUTH");
    expect(err.message).not.toMatch(/key|api|401/i);

    expect(error).toHaveBeenCalledTimes(1);
    expect(JSON.parse(error.mock.calls[0]![0] as string)).toEqual({
      requestId: res.headers.get("x-request-id"),
      kind: "auth",
      status: 502,
      vendorStatus: 401,
      attempts: 1,
    });
  });

  it.each([
    ["rejected", 502, "VENDOR_REJECTED"],
    ["unavailable", 502, "VENDOR_UNAVAILABLE"],
    ["bad_response", 502, "VENDOR_BAD_RESPONSE"],
  ] as const)("maps %s to %i %s", async (kind, status, code) => {
    const { POST } = handlerReturning({ ok: false, kind, attempts: 1 });
    const res = await POST(post(JSON.stringify(valid)));
    expect(res.status).toBe(status);
    expect((await errorOf(res)).code).toBe(code);
  });

  it("returns 500 INTERNAL_ERROR when something unexpected throws, without leaking details", async () => {
    const { POST } = handlerReturning(async () => {
      throw new Error("Invalid vendor configuration: secret-ish detail");
    });
    const res = await POST(post(JSON.stringify(valid)));
    expect(res.status).toBe(500);
    expect(res.headers.get("x-request-id")).toMatch(UUID);
    const err = await errorOf(res);
    expect(err.code).toBe("INTERNAL_ERROR");
    expect(err.message).not.toContain("secret-ish");
    expect(String(error.mock.calls[0]?.[0])).not.toContain("secret-ish");
  });

  it("logs which config variable is wrong on a ConfigError", async () => {
    const { POST } = handlerReturning(async () => {
      throw new ConfigError("Invalid vendor configuration: VENDOR_API_KEY is required");
    });
    const res = await POST(post(JSON.stringify(valid)));
    expect(res.status).toBe(500);
    expect(JSON.parse(error.mock.calls[0]![0] as string)).toMatchObject({
      kind: "internal:ConfigError",
      detail: "Invalid vendor configuration: VENDOR_API_KEY is required",
    });
  });

  it("never logs the request body", async () => {
    const { POST } = handlerReturning({ ok: false, kind: "unavailable", status: 503, attempts: 2 });
    await POST(post(JSON.stringify({ ...valid, loanAmount: 987654 })));
    await POST(post(JSON.stringify({ loanAmount: 987654 })));
    const logged = [...warn.mock.calls, ...error.mock.calls].flat().join("\n");
    expect(logged).not.toContain("987654");
  });

  it("sets x-vendor-attempts on a vendor failure", async () => {
    const { POST } = handlerReturning({ ok: false, kind: "unavailable", status: 503, attempts: 2 });
    const res = await POST(post(JSON.stringify(valid)));
    expect(res.status).toBe(502);
    expect(res.headers.get("x-vendor-attempts")).toBe("2");
    expect(JSON.parse(error.mock.calls[0]![0] as string)).toMatchObject({ attempts: 2 });
  });

  it("does not set x-vendor-attempts when the vendor was not called", async () => {
    const { POST } = handlerReturning({ ok: true, quote, attempts: 1 });
    const res = await POST(post("{not json"));
    expect(res.headers.get("x-vendor-attempts")).toBeNull();
  });

  describe("demo scenarios", () => {
    it("ignores the scenario header when scenarios are disabled", async () => {
      const { POST, requestQuote } = handlerReturning({ ok: true, quote, attempts: 1 });
      const res = await POST(post(JSON.stringify(valid), { "x-mock-scenario": "slow" }));
      expect(res.status).toBe(200);
      expect(requestQuote).toHaveBeenCalledWith(valid, { requestId: res.headers.get("x-request-id") });
      expect(warn).not.toHaveBeenCalled();
      expect(error).not.toHaveBeenCalled();
    });

    it("ignores even an unknown scenario when disabled", async () => {
      const { POST, requestQuote } = handlerReturning({ ok: true, quote, attempts: 1 });
      const res = await POST(post(JSON.stringify(valid), { "x-mock-scenario": "nope" }));
      expect(res.status).toBe(200);
      expect(requestQuote).toHaveBeenCalledTimes(1);
      expect(warn).not.toHaveBeenCalled();
    });

    it("forwards a known scenario when enabled", async () => {
      const { POST, requestQuote } = handlerReturning({ ok: true, quote, attempts: 1 }, { scenariosEnabled: true });
      const res = await POST(post(JSON.stringify(valid), { "x-mock-scenario": "flaky-once" }));
      expect(res.status).toBe(200);
      expect(requestQuote).toHaveBeenCalledWith(valid, {
        requestId: res.headers.get("x-request-id"),
        scenario: "flaky-once",
      });
    });

    it("does not pass a scenario when enabled but no header is sent", async () => {
      const { POST, requestQuote } = handlerReturning({ ok: true, quote, attempts: 1 }, { scenariosEnabled: true });
      const res = await POST(post(JSON.stringify(valid)));
      expect(requestQuote).toHaveBeenCalledWith(valid, { requestId: res.headers.get("x-request-id") });
    });

    it("returns 400 INVALID_INPUT for an unknown scenario when enabled, without calling the vendor", async () => {
      const { POST, requestQuote } = handlerReturning({ ok: true, quote, attempts: 1 }, { scenariosEnabled: true });
      const res = await POST(post(JSON.stringify(valid), { "x-mock-scenario": "nope" }));
      expect(res.status).toBe(400);
      expect(res.headers.get("x-vendor-attempts")).toBeNull();
      const err = await errorOf(res);
      expect(err.code).toBe("INVALID_INPUT");
      expect(err.message).toBe("Unknown demo scenario");
      expect(requestQuote).not.toHaveBeenCalled();
    });
  });
});
