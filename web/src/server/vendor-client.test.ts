// @vitest-environment node
import { createServer, type IncomingHttpHeaders, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { POST } from "@/app/api/quotes/route";
import type { QuoteInput } from "@/lib/quote-schema";
import type { VendorConfig } from "./config";
import { requestQuote, type RequestQuoteOptions } from "./vendor-client";

// A real HTTP stub on an ephemeral port. Each call takes the next queued
// response (the last one repeats), so a test can script 503-then-200 etc.
type StubResponse = {
  status: number;
  body?: unknown; // objects are sent as JSON, strings as-is
  contentType?: string | null; // null sends no Content-Type
  headers?: Record<string, string>;
  delayMs?: number;
};

const API_KEY = "test-key-123";
const input: QuoteInput = { loanAmount: 250_000, loanTermInMonths: 360, riskBand: "MEDIUM" };
const quote = {
  quoteId: "3f2b8c1e-6d4a-4f7b-9c2e-1a5d8e9f0b12",
  commissionRate: 0.02,
  totalCommission: 5000,
};
const apiError = (code: string) => ({ code, message: code });

let server: Server;
let baseUrl: string;
let queue: StubResponse[];
let calls: { method?: string; url?: string; headers: IncomingHttpHeaders; body: string }[];

beforeAll(async () => {
  server = createServer((req, res) => {
    let body = "";
    req.on("data", (chunk) => (body += chunk));
    req.on("end", () => {
      calls.push({ method: req.method, url: req.url, headers: req.headers, body });
      const next = (queue.length > 1 ? queue.shift() : queue[0]) ?? { status: 500 };
      const send = () => {
        if (res.destroyed) return;
        const payload = typeof next.body === "string" ? next.body : JSON.stringify(next.body ?? "");
        const contentType = next.contentType === undefined ? "application/json" : next.contentType;
        if (contentType) res.setHeader("Content-Type", contentType);
        for (const [name, value] of Object.entries(next.headers ?? {})) res.setHeader(name, value);
        res.writeHead(next.status).end(payload);
      };
      if (next.delayMs) setTimeout(send, next.delayMs);
      else send();
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
});

beforeEach(() => {
  queue = [];
  calls = [];
});

function call(overrides: Partial<VendorConfig> = {}, options: RequestQuoteOptions = {}) {
  return requestQuote(input, options, {
    config: { baseUrl, apiKey: API_KEY, timeoutMs: 1000, ...overrides },
    retryDelayMs: 0,
  });
}

describe("requestQuote", () => {
  it("returns the quote on success", async () => {
    queue = [{ status: 200, body: quote }];
    await expect(call()).resolves.toEqual({ ok: true, quote, attempts: 1 });
    expect(calls).toHaveLength(1);
  });

  it("sends the api-key header and the generated JSON body to POST /quotes", async () => {
    queue = [{ status: 200, body: quote }];
    await call();
    expect(calls[0]?.method).toBe("POST");
    expect(calls[0]?.url).toBe("/quotes");
    expect(calls[0]?.headers["api-key"]).toBe(API_KEY);
    expect(JSON.parse(calls[0]!.body)).toEqual(input);
  });

  it("drops fields outside our contract", async () => {
    queue = [{ status: 200, body: { ...quote, internalMargin: 0.5 } }];
    await expect(call()).resolves.toEqual({ ok: true, quote, attempts: 1 });
  });

  it("parses and validates a 200 with no Content-Type as JSON", async () => {
    queue = [{ status: 200, body: quote, contentType: null }];
    await expect(call()).resolves.toEqual({ ok: true, quote, attempts: 1 });
  });

  it("retries a 503 once and succeeds", async () => {
    queue = [{ status: 503, body: apiError("SERVICE_UNAVAILABLE") }, { status: 200, body: quote }];
    await expect(call()).resolves.toEqual({ ok: true, quote, attempts: 2 });
    expect(calls).toHaveLength(2);
  });

  it("gives up after two 503s", async () => {
    queue = [{ status: 503, body: apiError("SERVICE_UNAVAILABLE") }];
    await expect(call()).resolves.toEqual({ ok: false, kind: "unavailable", status: 503, attempts: 2 });
    expect(calls).toHaveLength(2);
  });

  it("retries a text/plain 503 too", async () => {
    queue = [{ status: 503, body: "busy", contentType: "text/plain" }, { status: 200, body: quote }];
    await expect(call()).resolves.toEqual({ ok: true, quote, attempts: 2 });
    expect(calls).toHaveLength(2);
  });

  it("does not retry a 500", async () => {
    queue = [{ status: 500, body: apiError("INTERNAL_ERROR") }, { status: 200, body: quote }];
    await expect(call()).resolves.toEqual({ ok: false, kind: "unavailable", status: 500, attempts: 1 });
    expect(calls).toHaveLength(1);
  });

  it("maps 401 to auth", async () => {
    queue = [{ status: 401, body: apiError("UNAUTHORIZED") }];
    await expect(call()).resolves.toEqual({ ok: false, kind: "auth", status: 401, attempts: 1 });
    expect(calls).toHaveLength(1);
  });

  it("maps 400 to rejected", async () => {
    queue = [{ status: 400, body: apiError("INVALID_REQUEST") }];
    await expect(call()).resolves.toEqual({ ok: false, kind: "rejected", status: 400, attempts: 1 });
    expect(calls).toHaveLength(1);
  });

  it("times out a slow response without retrying", async () => {
    queue = [{ status: 200, body: quote, delayMs: 500 }];
    await expect(call({ timeoutMs: 100 })).resolves.toEqual({ ok: false, kind: "timeout", attempts: 1 });
    expect(calls).toHaveLength(1);
  });

  it("treats connection refused as unavailable, after one retry", async () => {
    const closed = createServer();
    await new Promise<void>((resolve) => closed.listen(0, "127.0.0.1", resolve));
    const port = (closed.address() as AddressInfo).port;
    await new Promise((resolve) => closed.close(resolve));

    const fetchSpy = vi.fn(fetch);
    const result = await requestQuote(input, {}, {
      config: { baseUrl: `http://127.0.0.1:${port}`, apiKey: API_KEY, timeoutMs: 1000 },
      retryDelayMs: 0,
      fetch: fetchSpy,
    });
    expect(result).toEqual({ ok: false, kind: "unavailable", attempts: 2 });
    expect(fetchSpy).toHaveBeenCalledTimes(2);
  });

  it.each<[string, StubResponse]>([
    ["a missing totalCommission", { status: 200, body: { quoteId: quote.quoteId, commissionRate: 0.02 } }],
    ["a non-uuid quoteId", { status: 200, body: { ...quote, quoteId: "not-a-uuid" } }],
    ["a commissionRate above 1", { status: 200, body: { ...quote, commissionRate: 2 } }],
    ["a non-JSON body", { status: 200, body: "<html>oops</html>", contentType: "text/html" }],
    ["no Content-Type and an invalid body", { status: 200, body: { quoteId: 1 }, contentType: null }],
    ["an empty body", { status: 200, body: "" }],
  ])("returns bad_response for a 200 with %s", async (_label, response) => {
    queue = [response];
    await expect(call()).resolves.toEqual({ ok: false, kind: "bad_response", status: 200, attempts: 1 });
    expect(calls).toHaveLength(1);
  });

  // The generated client skips its response validator for these and returns data = {}.
  it.each<[string, StubResponse, number]>([
    ["a 204", { status: 204, body: "" }, 204],
    ["a 200 with an empty body and Content-Length: 0", { status: 200, body: "", headers: { "Content-Length": "0" } }, 200],
  ])("returns bad_response for %s", async (_label, response, status) => {
    queue = [response];
    await expect(call()).resolves.toEqual({ ok: false, kind: "bad_response", status, attempts: 1 });
    expect(calls).toHaveLength(1);
  });

  it("does not follow a redirect, so the api-key never reaches another origin", async () => {
    const otherCalls: IncomingHttpHeaders[] = [];
    const other = createServer((req, res) => {
      otherCalls.push(req.headers);
      res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify(quote));
    });
    await new Promise<void>((resolve) => other.listen(0, "127.0.0.1", resolve));
    const otherUrl = `http://127.0.0.1:${(other.address() as AddressInfo).port}/quotes`;
    try {
      queue = [{ status: 302, body: "", headers: { Location: otherUrl } }];
      // A refused redirect is a network error: unavailable, retried once.
      await expect(call()).resolves.toEqual({ ok: false, kind: "unavailable", attempts: 2 });
      expect(calls).toHaveLength(2);
      expect(otherCalls).toHaveLength(0);
    } finally {
      other.closeAllConnections();
      await new Promise((resolve) => other.close(resolve));
    }
  });

  describe("correlation and demo-scenario headers", () => {
    it("sends the given x-request-id", async () => {
      queue = [{ status: 200, body: quote }];
      await call({}, { requestId: "req-123" });
      expect(calls[0]?.headers["x-request-id"]).toBe("req-123");
    });

    it("generates an x-request-id when none is given", async () => {
      queue = [{ status: 200, body: quote }];
      await call();
      expect(calls[0]?.headers["x-request-id"]).toMatch(/^[0-9a-f-]{36}$/);
    });

    it("sends the same x-request-id on both attempts of a retry", async () => {
      queue = [{ status: 503, body: apiError("SERVICE_UNAVAILABLE") }, { status: 200, body: quote }];
      await expect(call({}, { requestId: "req-retry" })).resolves.toMatchObject({ ok: true, attempts: 2 });
      expect(calls.map((c) => c.headers["x-request-id"])).toEqual(["req-retry", "req-retry"]);
    });

    it("does not send x-mock-scenario without a scenario", async () => {
      queue = [{ status: 200, body: quote }];
      await call({}, { requestId: "r" });
      expect(calls[0]?.headers).not.toHaveProperty("x-mock-scenario");
    });

    it("sends x-mock-scenario on every attempt when a scenario is given", async () => {
      queue = [{ status: 503, body: apiError("SERVICE_UNAVAILABLE") }, { status: 200, body: quote }];
      await call({}, { requestId: "r", scenario: "flaky-once" });
      expect(calls.map((c) => c.headers["x-mock-scenario"])).toEqual(["flaky-once", "flaky-once"]);
    });

    it("keeps the JSON content type and api-key alongside the extra headers", async () => {
      queue = [{ status: 200, body: quote }];
      await call({}, { requestId: "r", scenario: "slow" });
      expect(calls[0]?.headers["content-type"]).toMatch(/application\/json/);
      expect(calls[0]?.headers["api-key"]).toBe(API_KEY);
    });
  });
});

// The real route (route.ts wiring, env-driven flag, real vendor client) against the stub.
describe("POST /api/quotes against the stub vendor", () => {
  beforeEach(() => {
    vi.stubEnv("VENDOR_BASE_URL", baseUrl);
    vi.stubEnv("VENDOR_API_KEY", API_KEY);
    vi.stubEnv("VENDOR_TIMEOUT_MS", "1000");
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  const post = (headers: Record<string, string> = {}) =>
    POST(
      new Request("http://localhost/api/quotes", {
        method: "POST",
        headers: { "content-type": "application/json", ...headers },
        body: JSON.stringify(input),
      }),
    );

  it("does not forward x-mock-scenario when scenarios are disabled", async () => {
    vi.stubEnv("ENABLE_DEMO_SCENARIOS", "");
    queue = [{ status: 200, body: quote }];
    const res = await post({ "x-mock-scenario": "unavailable" });
    expect(res.status).toBe(200);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.headers).not.toHaveProperty("x-mock-scenario");
  });

  it("forwards x-mock-scenario when enabled", async () => {
    vi.stubEnv("ENABLE_DEMO_SCENARIOS", "true");
    queue = [{ status: 200, body: quote }];
    const res = await post({ "x-mock-scenario": "slow" });
    expect(res.status).toBe(200);
    expect(calls[0]?.headers["x-mock-scenario"]).toBe("slow");
  });

  it("returns 400 for an unknown scenario when enabled, without calling the vendor", async () => {
    vi.stubEnv("ENABLE_DEMO_SCENARIOS", "true");
    queue = [{ status: 200, body: quote }];
    const res = await post({ "x-mock-scenario": "nope" });
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: { message: string } }).error.message).toBe("Unknown demo scenario");
    expect(calls).toHaveLength(0);
  });

  it("forwards our x-request-id to the vendor and sets x-vendor-attempts", async () => {
    queue = [{ status: 503, body: apiError("SERVICE_UNAVAILABLE") }, { status: 200, body: quote }];
    const res = await post();
    expect(res.status).toBe(200);
    expect(res.headers.get("x-vendor-attempts")).toBe("2");
    const requestId = res.headers.get("x-request-id");
    expect(calls.map((c) => c.headers["x-request-id"])).toEqual([requestId, requestId]);
  });
});
