import "server-only";
import { ZodError } from "zod";
import { createClient, createConfig } from "@/generated/vendor/client";
import { createQuote } from "@/generated/vendor/sdk.gen";
import type { CreateQuoteData } from "@/generated/vendor/types.gen";
import type { Quote } from "@/lib/quote-api";
import type { QuoteInput } from "@/lib/quote-schema";
import { loadVendorConfig, type VendorConfig } from "./config";

// Compile-time contract check: our input schema must produce a valid vendor request body.
const _contractCheck = (input: QuoteInput): CreateQuoteData["body"] => input;
void _contractCheck;

export type VendorFailureKind = "rejected" | "auth" | "unavailable" | "timeout" | "bad_response";

export type VendorResult =
  | { ok: true; quote: Quote }
  | { ok: false; kind: VendorFailureKind; status?: number };

export type VendorClientDeps = {
  config?: VendorConfig;
  retryDelayMs?: number;
  fetch?: typeof fetch;
};

const DEFAULT_RETRY_DELAY_MS = 200;

// The non-throwing result shape. Note `error` is typed as the spec's ApiError, but at
// runtime it can also be a ZodError, TypeError, DOMException, string or {}.
type Attempt = Awaited<ReturnType<typeof createQuote<false>>>;

export async function requestQuote(
  input: QuoteInput,
  deps: VendorClientDeps = {},
): Promise<VendorResult> {
  const config = deps.config ?? loadVendorConfig();
  const retryDelayMs = deps.retryDelayMs ?? DEFAULT_RETRY_DELAY_MS;
  const client = createClient(
    createConfig({
      baseUrl: config.baseUrl,
      // Always parse and validate 2xx bodies as JSON. The default ('auto') returns
      // a missing or non-JSON Content-Type as a raw stream/string, skipping validation.
      parseAs: "json",
      ...(deps.fetch ? { fetch: deps.fetch } : {}),
    }),
  );

  const attempt = async (): Promise<VendorResult> =>
    classify(
      await createQuote({
        client,
        auth: () => config.apiKey,
        body: input,
        // Fresh signal per attempt, so a retry gets its own full timeout.
        signal: AbortSignal.timeout(config.timeoutMs),
      }),
    );

  // Retry once, only on 503 or a network error. Both mean the vendor almost
  // certainly did not process the request. We don't retry 500s or timeouts: the
  // POST isn't idempotent (the vendor may already have created a quote), and a
  // timeout has already spent the caller's time budget. 4xx won't change on retry.
  const first = await attempt();
  if (!isRetryable(first)) return first;
  await sleep(retryDelayMs);
  return attempt();
}

// 503, or "unavailable" with no status (a network error).
function isRetryable(result: VendorResult): boolean {
  return !result.ok && result.kind === "unavailable" && (result.status ?? 503) === 503;
}

function classify({ data, error, response }: Attempt): VendorResult {
  // Checked first because the signal can also fire while reading the body,
  // after headers have arrived (so `response` may be set).
  if (isTimeout(error)) return fail("timeout");

  if (!response) {
    // The request validator ran and failed, so nothing was sent. Our own schema
    // should have caught this first; if not, our rules have drifted from the vendor's.
    if (error instanceof ZodError) return fail("rejected");
    return fail("unavailable"); // network error: DNS, refused, reset
  }

  const status = response.status;
  if (status === 401 || status === 403) return fail("auth", status);
  if (status >= 500) return fail("unavailable", status);
  if (status >= 400) return fail("rejected", status);

  // A 2xx is only a success if the body passed the response validator. A ZodError
  // (schema mismatch) or SyntaxError (not JSON) lands in `error` with status 200.
  if (error !== undefined || !data) return fail("bad_response", status);
  // Copy only our contract fields, so extra vendor fields never reach the browser.
  const { quoteId, commissionRate, totalCommission } = data;
  return { ok: true, quote: { quoteId, commissionRate, totalCommission } };
}

function fail(kind: VendorFailureKind, status?: number): VendorResult {
  return status === undefined ? { ok: false, kind } : { ok: false, kind, status };
}

function isTimeout(error: unknown): boolean {
  return error instanceof DOMException && error.name === "TimeoutError";
}

function sleep(ms: number): Promise<void> {
  return ms > 0 ? new Promise((resolve) => setTimeout(resolve, ms)) : Promise.resolve();
}
