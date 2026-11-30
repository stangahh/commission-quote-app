import { z } from "zod";
import type { Quote } from "./quote-api";
import type { FieldErrors, QuoteInput } from "./quote-schema";

// Browser-side client for our own POST /api/quotes route. It only ever talks
// to our server; the vendor api-key lives server-side and never comes near
// this file.

export type FetchQuoteResult =
  | { ok: true; quote: Quote }
  | { ok: false; message: string; fieldErrors?: FieldErrors; requestId?: string };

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

export async function fetchQuote(
  input: QuoteInput,
  { signal }: { signal?: AbortSignal } = {},
): Promise<FetchQuoteResult> {
  try {
    const response = await fetch("/api/quotes", {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify(input),
      signal,
    });

    // A non-JSON body (e.g. a proxy's HTML error page) lands in the catch below.
    const body: unknown = await response.json();

    if (response.ok) {
      const parsed = quoteSchema.safeParse(body);
      return parsed.success
        ? { ok: true, quote: parsed.data }
        : { ok: false, message: GENERIC_ERROR_MESSAGE };
    }

    const parsed = errorBodySchema.safeParse(body);
    if (!parsed.success) {
      return { ok: false, message: GENERIC_ERROR_MESSAGE };
    }
    const { message, requestId, fieldErrors } = parsed.data.error;
    return {
      ok: false,
      message,
      ...(requestId ? { requestId } : {}),
      ...(fieldErrors ? { fieldErrors: fieldErrors as FieldErrors } : {}),
    };
  } catch (error) {
    // The caller cancelled on purpose; let it know rather than reporting a failure.
    if (isAbortError(error, signal)) throw error;
    return { ok: false, message: GENERIC_ERROR_MESSAGE };
  }
}
