import "server-only";
import { ZodError } from "zod";
import { createClient, createConfig } from "@/generated/vendor/client";
import { createQuote } from "@/generated/vendor/sdk.gen";
import { zQuoteResponse } from "@/generated/vendor/zod.gen";
import type { Quote } from "@/lib/quote-api";
import type { QuoteInput } from "@/lib/quote-schema";
import { SCENARIO_HEADER, type VendorScenario } from "@/lib/scenarios";
import { loadVendorConfig, type VendorConfig } from "./config";

export type VendorFailureKind = "rejected" | "auth" | "unavailable" | "timeout" | "bad_response";

// The outcome of one HTTP attempt.
type AttemptResult =
  | { ok: true; quote: Quote }
  | { ok: false; kind: VendorFailureKind; status?: number };

// `attempts` is how many HTTP calls were made: 1, or 2 after a retry.
export type VendorResult = AttemptResult & { attempts: number };

export type VendorClientDeps = {
  config?: VendorConfig;
  retryDelayMs?: number;
  fetch?: typeof fetch;
};

export type RequestQuoteOptions = {
  // Sent as x-request-id on every attempt (the same id on the retry), so vendor
  // logs can be correlated with ours. Defaults to a fresh UUID.
  requestId?: string;
  // Demo-only: forwarded as x-mock-scenario. The route passes one only when
  // ENABLE_DEMO_SCENARIOS=true; otherwise the header is never sent.
  scenario?: VendorScenario;
};

const DEFAULT_RETRY_DELAY_MS = 200;

// The non-throwing result shape. Note `error` is typed as the spec's ApiError, but at
// runtime it can also be a ZodError, TypeError, DOMException, string or {}.
type Attempt = Awaited<ReturnType<typeof createQuote<false>>>;

export async function requestQuote(
  input: QuoteInput,
  deps: VendorClientDeps = {},
  options: RequestQuoteOptions = {},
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

  // Extra headers outside the vendor spec. x-mock-scenario is understood only by
  // vendor-edge (our mock vendor) and is never sent unless a scenario was passed,
  // which the route does only when the demo-scenarios flag is on.
  const headers: Record<string, string> = {
    "x-request-id": options.requestId ?? crypto.randomUUID(),
    ...(options.scenario ? { [SCENARIO_HEADER]: options.scenario } : {}),
  };

  const attempt = async (): Promise<AttemptResult> =>
    classify(
      await createQuote({
        client,
        auth: () => config.apiKey,
        // Typed as the generated QuoteRequest, so tsc fails if QuoteInput drifts from the spec.
        body: input,
        headers,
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
  if (!isRetryable(first)) return { ...first, attempts: 1 };
  await sleep(retryDelayMs);
  return { ...(await attempt()), attempts: 2 };
}

// 503, or "unavailable" with no status (a network error).
function isRetryable(result: AttemptResult): boolean {
  return !result.ok && result.kind === "unavailable" && (result.status ?? 503) === 503;
}

function classify({ data, error, response }: Attempt): AttemptResult {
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

function fail(kind: VendorFailureKind, status?: number): AttemptResult {
  return status === undefined ? { ok: false, kind } : { ok: false, kind, status };
}

function isTimeout(error: unknown): boolean {
  return error instanceof DOMException && error.name === "TimeoutError";
}

function sleep(ms: number): Promise<void> {
  return ms > 0 ? new Promise((resolve) => setTimeout(resolve, ms)) : Promise.resolve();
}
