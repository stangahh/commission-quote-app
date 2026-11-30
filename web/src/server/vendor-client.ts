import "server-only";
import { ZodError } from "zod";
import { createClient, createConfig } from "@/generated/vendor/client";
import { createQuote } from "@/generated/vendor/sdk.gen";
import { zQuoteResponse } from "@/generated/vendor/zod.gen";
import type { Quote } from "@/lib/quote-api";
import type { QuoteInput } from "@/lib/quote-schema";
import { loadVendorConfig, type VendorConfig } from "./config";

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
      // Always parse 2xx bodies as JSON. The default ('auto') returns a missing or
      // non-JSON Content-Type as a raw stream/string, skipping the response validator.
      parseAs: "json",
      ...(deps.fetch ? { fetch: deps.fetch } : {}),
    }),
  );

  const attempt = async (): Promise<VendorResult> =>
    classify(
      await createQuote({
        client,
        auth: () => config.apiKey,
        // Typed as the generated QuoteRequest, so tsc fails if QuoteInput drifts from the spec.
        body: input,
        // Never follow redirects: fetch would resend the api-key header to the new origin.
        // A redirect instead throws a TypeError with no response, which classify maps to "unavailable".
        redirect: "error",
        // Fresh signal per attempt, so a retry gets its own full timeout.
        signal: AbortSignal.timeout(config.timeoutMs),
      }),
    );

  // Retry once, only on 503 or a network error. Both mean the vendor almost
  // certainly did not process the request. We don't retry 500s or timeouts: the
  // POST isn't idempotent (the vendor may already have created a quote), and a
  // timeout has already spent the caller's time budget. 4xx won't change on retry.
  // Worst case (e.g. two connects that hang until the timeout): 2 x VENDOR_TIMEOUT_MS + 200ms.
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
    // Network error (DNS, refused, reset) or a refused redirect. Both get the one
    // retry; pointless for a redirect, but harmless and not worth a special case.
    return fail("unavailable");
  }

  const status = response.status;
  if (status === 401 || status === 403) return fail("auth", status);
  if (status >= 500) return fail("unavailable", status);
  if (status >= 400) return fail("rejected", status);

  // Validate here rather than trusting the generated client: it skips its response
  // validator for a 204 or Content-Length: 0 and returns data = {}. When its validator
  // does run and fail (ZodError, or SyntaxError for non-JSON), `data` is undefined, so
  // this rejects that too. Parsing also strips extra vendor fields before they reach
  // the browser.
  const parsed = zQuoteResponse.safeParse(data);
  if (!parsed.success) return fail("bad_response", status);
  return { ok: true, quote: parsed.data };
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
