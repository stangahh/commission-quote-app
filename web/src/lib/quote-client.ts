import { z } from "zod";
import { MESSAGES } from "./messages";
import { REQUEST_ID_HEADER, VENDOR_ATTEMPTS_HEADER, type Quote } from "./quote-api";
import type { FieldErrors } from "./quote-schema";
import { SCENARIO_HEADER, type VendorScenario } from "./scenarios";

/** What the server told us about the request, when it said anything. */
export type RequestDiagnostics = {
  requestId?: string;
  /** How many times the route called the vendor (from x-vendor-attempts). */
  attempts?: number;
};

export type FetchQuoteResult =
  | ({ ok: true; quote: Quote } & RequestDiagnostics)
  | ({ ok: false; message: string; fieldErrors?: FieldErrors } & RequestDiagnostics);

type FetchQuoteOptions = {
  signal?: AbortSignal;
  /** Demo only: asks the mock vendor for a deterministic behaviour (see scenarios.ts). */
  scenario?: VendorScenario;
  /** Defaults to the global fetch; the /scenarios page swaps it to simulate failures. */
  fetchImpl?: typeof fetch;
};

// Runtime shapes for what comes back over the wire. We don't trust the body
// just because the status code looks right.
const quoteSchema = z.object({
  quoteId: z.string(),
  commissionRate: z.number(),
  totalCommission: z.number(),
});

const errorBodySchema = z.object({
  error: z.object({
    message: z.string().min(1),
    requestId: z.string().optional(),
    fieldErrors: z.record(z.string(), z.array(z.string())).optional(),
  }),
});

function isAbortError(error: unknown, signal?: AbortSignal): boolean {
  return (
    signal?.aborted === true ||
    (error instanceof Error && error.name === "AbortError")
  );
}

function readDiagnostics(headers: Headers): RequestDiagnostics {
  const requestId = headers.get(REQUEST_ID_HEADER) || undefined;
  const attemptsHeader = headers.get(VENDOR_ATTEMPTS_HEADER);
  const attempts = attemptsHeader && /^\d+$/.test(attemptsHeader.trim()) ? Number(attemptsHeader) : undefined;
  return {
    ...(requestId ? { requestId } : {}),
    ...(attempts !== undefined ? { attempts } : {}),
  };
}

/** Posts the body to our own /api/quotes route. The body is not validated here, so the /scenarios demo can show the server's 400. */
export async function fetchQuote(
  body: unknown,
  { signal, scenario, fetchImpl = fetch }: FetchQuoteOptions = {},
): Promise<FetchQuoteResult> {
  let diagnostics: RequestDiagnostics = {};
  try {
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
      Accept: "application/json",
    };
    if (scenario) headers[SCENARIO_HEADER] = scenario;

    const response = await fetchImpl("/api/quotes", {
      method: "POST",
      headers,
      body: JSON.stringify(body),
      signal,
    });
    diagnostics = readDiagnostics(response.headers);

    // A non-JSON body (e.g. a proxy's HTML error page) lands in the catch below.
    const json: unknown = await response.json();

    if (response.ok) {
      const parsed = quoteSchema.safeParse(json);
      return parsed.success
        ? { ok: true, quote: parsed.data, ...diagnostics }
        : { ok: false, message: MESSAGES.generic, ...diagnostics };
    }

    const parsed = errorBodySchema.safeParse(json);
    if (!parsed.success) {
      return { ok: false, message: MESSAGES.generic, ...diagnostics };
    }
    const { message, requestId, fieldErrors } = parsed.data.error;
    return {
      ok: false,
      message,
      ...diagnostics,
      // The body's id wins; it is the one the server logged against this error.
      ...(requestId ? { requestId } : {}),
      ...(fieldErrors ? { fieldErrors: fieldErrors as FieldErrors } : {}),
    };
  } catch (error) {
    if (isAbortError(error, signal)) throw error;
    return { ok: false, message: MESSAGES.generic, ...diagnostics };
  }
}
