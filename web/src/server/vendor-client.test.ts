// @vitest-environment node
import { createServer, type IncomingHttpHeaders, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { QuoteInput } from "@/lib/quote-schema";
import type { VendorConfig } from "./config";
import { requestQuote } from "./vendor-client";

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

function call(overrides: Partial<VendorConfig> = {}) {
  return requestQuote(input, {
    config: { baseUrl, apiKey: API_KEY, timeoutMs: 1000, ...overrides },
    retryDelayMs: 0,
  });
}

describe("requestQuote", () => {
  it("returns the quote on success", async () => {
    queue = [{ status: 200, body: quote }];
    await expect(call()).resolves.toEqual({ ok: true, quote });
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
    await expect(call()).resolves.toEqual({ ok: true, quote });
  });

  it("parses and validates a 200 with no Content-Type as JSON", async () => {
    queue = [{ status: 200, body: quote, contentType: null }];
    await expect(call()).resolves.toEqual({ ok: true, quote });
  });

  it("retries a 503 once and succeeds", async () => {
    queue = [{ status: 503, body: apiError("SERVICE_UNAVAILABLE") }, { status: 200, body: quote }];
    await expect(call()).resolves.toEqual({ ok: true, quote });
    expect(calls).toHaveLength(2);
  });

  it("gives up after two 503s", async () => {
    queue = [{ status: 503, body: apiError("SERVICE_UNAVAILABLE") }];
    await expect(call()).resolves.toEqual({ ok: false, kind: "unavailable", status: 503 });
    expect(calls).toHaveLength(2);
  });

  it("retries a text/plain 503 too", async () => {
    queue = [{ status: 503, body: "busy", contentType: "text/plain" }, { status: 200, body: quote }];
    await expect(call()).resolves.toEqual({ ok: true, quote });
    expect(calls).toHaveLength(2);
  });

  it("does not retry a 500", async () => {
    queue = [{ status: 500, body: apiError("INTERNAL_ERROR") }, { status: 200, body: quote }];
    await expect(call()).resolves.toEqual({ ok: false, kind: "unavailable", status: 500 });
    expect(calls).toHaveLength(1);
  });

  it("maps 401 to auth", async () => {
    queue = [{ status: 401, body: apiError("UNAUTHORIZED") }];
    await expect(call()).resolves.toEqual({ ok: false, kind: "auth", status: 401 });
    expect(calls).toHaveLength(1);
  });

  it("maps 400 to rejected", async () => {
    queue = [{ status: 400, body: apiError("INVALID_REQUEST") }];
    await expect(call()).resolves.toEqual({ ok: false, kind: "rejected", status: 400 });
    expect(calls).toHaveLength(1);
  });

  it("times out a slow response without retrying", async () => {
    queue = [{ status: 200, body: quote, delayMs: 500 }];
    await expect(call({ timeoutMs: 100 })).resolves.toEqual({ ok: false, kind: "timeout" });
    expect(calls).toHaveLength(1);
  });

  it("treats connection refused as unavailable, after one retry", async () => {
    const closed = createServer();
    await new Promise<void>((resolve) => closed.listen(0, "127.0.0.1", resolve));
    const port = (closed.address() as AddressInfo).port;
    await new Promise((resolve) => closed.close(resolve));

    const fetchSpy = vi.fn(fetch);
    const result = await requestQuote(input, {
      config: { baseUrl: `http://127.0.0.1:${port}`, apiKey: API_KEY, timeoutMs: 1000 },
      retryDelayMs: 0,
      fetch: fetchSpy,
    });
    expect(result).toEqual({ ok: false, kind: "unavailable" });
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
    await expect(call()).resolves.toEqual({ ok: false, kind: "bad_response", status: 200 });
    expect(calls).toHaveLength(1);
  });

  // The generated client skips its response validator for these and returns data = {}.
  it.each<[string, StubResponse, number]>([
    ["a 204", { status: 204, body: "" }, 204],
    ["a 200 with an empty body and Content-Length: 0", { status: 200, body: "", headers: { "Content-Length": "0" } }, 200],
  ])("returns bad_response for %s", async (_label, response, status) => {
    queue = [response];
    await expect(call()).resolves.toEqual({ ok: false, kind: "bad_response", status });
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
      await expect(call()).resolves.toEqual({ ok: false, kind: "unavailable" });
      expect(calls).toHaveLength(2);
      expect(otherCalls).toHaveLength(0);
    } finally {
      other.closeAllConnections();
      await new Promise((resolve) => other.close(resolve));
    }
  });
});
