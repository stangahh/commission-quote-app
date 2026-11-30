import { afterEach, describe, expect, it, vi } from "vitest";
import { fetchQuote, fetchQuoteRaw, GENERIC_ERROR_MESSAGE } from "./quote-client";

const INPUT = { loanAmount: 250000, loanTermInMonths: 360, riskBand: "MEDIUM" } as const;
const QUOTE = { quoteId: "q_123", commissionRate: 0.0275, totalCommission: 6875 };

function stubFetch(impl: () => Promise<Response>) {
  const mock = vi.fn(impl);
  vi.stubGlobal("fetch", mock);
  return mock;
}

function json(status: number, body: unknown, headers: Record<string, string> = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...headers },
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("fetchQuote", () => {
  it("POSTs the input as JSON and returns the quote on 200", async () => {
    const fetchMock = stubFetch(async () => json(200, QUOTE));

    await expect(fetchQuote(INPUT)).resolves.toEqual({ ok: true, quote: QUOTE });

    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("/api/quotes");
    expect(init.method).toBe("POST");
    expect(JSON.parse(init.body as string)).toEqual(INPUT);
    expect(new Headers(init.headers).has("api-key")).toBe(false);
  });

  it("returns the server's message for a JSON error body", async () => {
    stubFetch(async () =>
      json(504, {
        error: { code: "VENDOR_TIMEOUT", message: "The quote service took too long.", requestId: "req-9" },
      }),
    );

    await expect(fetchQuote(INPUT)).resolves.toEqual({
      ok: false,
      message: "The quote service took too long.",
      requestId: "req-9",
    });
  });

  it("passes through field errors on 400", async () => {
    const fieldErrors = { loanAmount: ["Loan amount must be greater than 0"] };
    stubFetch(async () =>
      json(400, { error: { code: "INVALID_INPUT", message: "Invalid input", requestId: "r", fieldErrors } }),
    );

    const result = await fetchQuote(INPUT);
    expect(result).toMatchObject({ ok: false, fieldErrors });
  });

  it("returns the generic message for a non-JSON error body", async () => {
    stubFetch(async () => new Response("<html>Bad Gateway</html>", { status: 502 }));

    await expect(fetchQuote(INPUT)).resolves.toEqual({ ok: false, message: GENERIC_ERROR_MESSAGE });
  });

  it("returns the generic message for an unexpected JSON shape", async () => {
    stubFetch(async () => json(500, { oops: true }));

    await expect(fetchQuote(INPUT)).resolves.toEqual({ ok: false, message: GENERIC_ERROR_MESSAGE });
  });

  it("returns the generic message when fetch rejects", async () => {
    stubFetch(async () => {
      throw new TypeError("Failed to fetch");
    });

    await expect(fetchQuote(INPUT)).resolves.toEqual({ ok: false, message: GENERIC_ERROR_MESSAGE });
  });

  it("re-throws when the request is aborted", async () => {
    stubFetch(async () => {
      throw new DOMException("The operation was aborted.", "AbortError");
    });
    const controller = new AbortController();
    controller.abort();

    await expect(fetchQuote(INPUT, { signal: controller.signal })).rejects.toMatchObject({ name: "AbortError" });
  });

  it("sends no scenario header by default", async () => {
    const fetchMock = stubFetch(async () => json(200, QUOTE));

    await fetchQuote(INPUT);

    const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(new Headers(init.headers).has("x-mock-scenario")).toBe(false);
  });

  it("adds the scenario header and uses fetchImpl instead of the global fetch", async () => {
    const globalFetch = stubFetch(async () => json(200, QUOTE));
    const fetchImpl = vi.fn<typeof fetch>(async () => json(200, QUOTE));

    await fetchQuote(INPUT, { scenario: "flaky-once", fetchImpl });

    expect(globalFetch).not.toHaveBeenCalled();
    const [, init] = fetchImpl.mock.calls[0];
    expect(new Headers(init?.headers).get("x-mock-scenario")).toBe("flaky-once");
  });

  it("returns the request id and vendor attempts from the headers on success", async () => {
    stubFetch(async () => json(200, QUOTE, { "x-request-id": "req-1", "x-vendor-attempts": "2" }));

    await expect(fetchQuote(INPUT)).resolves.toEqual({
      ok: true,
      quote: QUOTE,
      requestId: "req-1",
      attempts: 2,
    });
  });

  it("returns the attempts header on errors, preferring the body's request id", async () => {
    stubFetch(async () =>
      json(
        502,
        { error: { code: "VENDOR_UNAVAILABLE", message: "Unavailable.", requestId: "body-id" } },
        { "x-request-id": "header-id", "x-vendor-attempts": "2" },
      ),
    );

    await expect(fetchQuote(INPUT)).resolves.toEqual({
      ok: false,
      message: "Unavailable.",
      requestId: "body-id",
      attempts: 2,
    });
  });

  it("keeps the header diagnostics when the error body is not JSON", async () => {
    stubFetch(
      async () =>
        new Response("<html>Bad Gateway</html>", {
          status: 502,
          headers: { "Content-Type": "text/html", "x-request-id": "req-2", "x-vendor-attempts": "1" },
        }),
    );

    await expect(fetchQuote(INPUT)).resolves.toEqual({
      ok: false,
      message: GENERIC_ERROR_MESSAGE,
      requestId: "req-2",
      attempts: 1,
    });
  });

  it("ignores a malformed attempts header", async () => {
    stubFetch(async () => json(200, QUOTE, { "x-vendor-attempts": "lots" }));

    await expect(fetchQuote(INPUT)).resolves.toEqual({ ok: true, quote: QUOTE });
  });

  it("fetchQuoteRaw sends an unvalidated body as-is", async () => {
    const fetchMock = stubFetch(async () => json(200, QUOTE));
    const body = { loanAmount: -5, loanTermInMonths: 481, riskBand: "LOW" };

    await fetchQuoteRaw(body);

    const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(JSON.parse(init.body as string)).toEqual(body);
  });
});
