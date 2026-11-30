import { afterEach, describe, expect, it, vi } from "vitest";
import { fetchQuote, GENERIC_ERROR_MESSAGE } from "./quote-client";

const INPUT = { loanAmount: 250000, loanTermInMonths: 360, riskBand: "MEDIUM" } as const;
const QUOTE = { quoteId: "q_123", commissionRate: 0.0275, totalCommission: 6875 };

function stubFetch(impl: () => Promise<Response>) {
  const mock = vi.fn(impl);
  vi.stubGlobal("fetch", mock);
  return mock;
}

function json(status: number, body: unknown) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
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
});
