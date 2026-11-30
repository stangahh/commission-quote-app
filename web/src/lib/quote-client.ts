import { z } from "zod";
import { REQUEST_ID_HEADER, VENDOR_ATTEMPTS_HEADER, type Quote } from "./quote-api";
import type { FieldErrors, QuoteInput } from "./quote-schema";
import { SCENARIO_HEADER, type VendorScenario } from "./scenarios";

// Browser-side client for our own POST /api/quotes route. It only ever talks
// to our server; the vendor api-key lives server-side and never comes near
// this file.

/** What the server told us about the request, when it said anything. */
export type RequestDiagnostics = {
  requestId?: string;
  /** How many times the route called the vendor (from x-vendor-attempts). */
  attempts?: number;
};

export type FetchQuoteResult =
  | ({ ok: true; quote: Quote } & RequestDiagnostics)
  | ({ ok: false; message: string; fieldErrors?: FieldErrors } & RequestDiagnostics);

export type FetchQuoteOptions = {
  signal?: AbortSignal;
  /** Demo only: asks the mock vendor for a deterministic behaviour (see scenarios.ts). */
  scenario?: VendorScenario;
  /** Defaults to the global fetch; the /scenarios page swaps it to simulate failures. */
  fetchImpl?: typeof fetch;
};

export const GENERIC_ERROR_MESSAGE =
  "Couldn't reach the server. Check your connection and try again.";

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

/** Validated input from the form: the normal path. */
export function fetchQuote(input: QuoteInput, options?: FetchQuoteOptions): Promise<FetchQuoteResult> {
  return fetchQuoteRaw(input, options);
}

/**
 * Sends any JSON body, unvalidated. Only the /scenarios page uses this directly,
 * to show the server's own validation (400 with fieldErrors).
 */
export async function fetchQuoteRaw(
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
        : { ok: false, message: GENERIC_ERROR_MESSAGE, ...diagnostics };
    }

    const parsed = errorBodySchema.safeParse(json);
    if (!parsed.success) {
      return { ok: false, message: GENERIC_ERROR_MESSAGE, ...diagnostics };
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
    // The caller cancelled on purpose; let it know rather than reporting a failure.
    if (isAbortError(error, signal)) throw error;
    return { ok: false, message: GENERIC_ERROR_MESSAGE, ...diagnostics };
  }
}
