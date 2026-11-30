import { MESSAGES } from "@/lib/messages";
import type { FormValues } from "@/lib/parse-input";
import { REQUEST_ID_HEADER } from "@/lib/quote-api";
import { RISK_BAND_LABELS, type RiskBand } from "@/lib/quote-schema";
import type { VendorScenario } from "@/lib/scenarios";

// Every success and failure the quote form can show, for the /scenarios demo page
// and the E2E tests. Vendor scenarios go through the real stack (browser -> Next.js
// route -> vendor-edge -> Specmatic mock); the rest are handled in the browser.

export type ScenarioKind =
  | "vendor" // real stack; vendor-edge behaves as asked by x-mock-scenario
  | "client-validation" // the form's own validation; no request is sent
  | "server-validation" // client validation skipped; our route returns 400
  | "browser-simulated"; // fetch replaced in the browser; can't be triggered for real on demand

export type ScenarioEntry = {
  id: string;
  label: string;
  /** Short text for the compact chip; `label` stays the accessible name. */
  chip: string;
  /** What is simulated, and by which layer. */
  description: string;
  /** Shown to the user, e.g. "502: The quote service is temporarily unavailable." */
  expected: string;
  /** The exact error message the form should show, when it fails with one. */
  expectedMessage?: string;
  /** The x-vendor-attempts value the diagnostics should show, when the vendor is called. */
  expectedAttempts?: number;
  kind: ScenarioKind;
  initialValues: FormValues;
  /** Sent as x-mock-scenario. Absent for the plain success path. */
  vendorScenario?: VendorScenario;
  skipClientValidation?: boolean;
  fetchImpl?: typeof fetch;
};

const VALID: FormValues = { loanAmount: "250000", loanTermInMonths: "360", riskBand: "MEDIUM" };

// The browser-simulated responses arrive after a short pause, so the loading state shows.
const SIMULATED_DELAY_MS = 300;
const SIMULATED_REQUEST_ID = "simulated-request-id";

function after<T>(signal: AbortSignal | null | undefined, produce: () => T): Promise<T> {
  return new Promise((resolve, reject) => {
    const abort = () => {
      clearTimeout(timer);
      reject(new DOMException("The operation was aborted.", "AbortError"));
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", abort);
      try {
        resolve(produce());
      } catch (error) {
        reject(error);
      }
    }, SIMULATED_DELAY_MS);
    if (signal?.aborted) abort();
    else signal?.addEventListener("abort", abort, { once: true });
  });
}

/** As if the network failed or our server was down: fetch itself rejects. */
const unreachableFetch: typeof fetch = (_input, init) =>
  after(init?.signal, () => {
    throw new TypeError("Failed to fetch");
  });

/** As if our route crashed: a 500 shaped exactly like our API's INTERNAL_ERROR. */
const crashFetch: typeof fetch = (_input, init) =>
  after(
    init?.signal,
    () =>
      new Response(
        JSON.stringify({
          error: { code: "INTERNAL_ERROR", message: MESSAGES.internal, requestId: SIMULATED_REQUEST_ID },
        }),
        {
          status: 500,
          headers: { "Content-Type": "application/json", [REQUEST_ID_HEADER]: SIMULATED_REQUEST_ID },
        },
      ),
  );

/** As if a proxy or load balancer in front of us answered with its own HTML page. */
const gatewayErrorFetch: typeof fetch = (_input, init) =>
  after(
    init?.signal,
    () =>
      new Response("<!doctype html><html><body><h1>502 Bad Gateway</h1></body></html>", {
        status: 502,
        headers: { "Content-Type": "text/html" },
      }),
  );

/** An entry that goes through the real stack; the form starts with valid input unless told otherwise. */
function vendor(entry: Omit<ScenarioEntry, "kind" | "initialValues"> & { initialValues?: FormValues }): ScenarioEntry {
  return { initialValues: VALID, ...entry, kind: "vendor" };
}

/** A vendor scenario that ends in an error, so `expected` follows from the status, message and attempts. */
function vendorFailure({
  status,
  message,
  attempts,
  ...entry
}: Omit<ScenarioEntry, "kind" | "initialValues" | "expected" | "expectedMessage" | "expectedAttempts"> & {
  status: string;
  message: string;
  attempts: number;
}): ScenarioEntry {
  return vendor({
    ...entry,
    expected: `${status}: ${message} Vendor attempts: ${attempts}.`,
    expectedMessage: message,
    expectedAttempts: attempts,
  });
}

function success(band: RiskBand, rate: string, total: string): ScenarioEntry {
  const name = RISK_BAND_LABELS[band];
  return vendor({
    id: `success-${band.toLowerCase()}`,
    label: `Success: ${name} risk`,
    chip: name,
    description: `No scenario header. The route calls vendor-edge, which proxies to the Specmatic mock; it returns the ${band} example from the contract.`,
    expected: `200: a quote with a ${rate} commission rate and ${total} total commission. Vendor attempts: 1.`,
    expectedAttempts: 1,
    initialValues: { ...VALID, riskBand: band },
  });
}

export const SCENARIO_CATALOGUE: readonly ScenarioEntry[] = [
  success("LOW", "1.50%", "$3,750.00"),
  success("MEDIUM", "2.00%", "$5,000.00"),
  success("HIGH", "2.75%", "$6,875.00"),
  vendor({
    id: "slow",
    chip: "Slow",
    label: "Slow vendor",
    description: "vendor-edge waits about 1.5s before proxying to the Specmatic mock. Within our timeout, so it still succeeds.",
    expected: "The loading state shows for about 1.5s, then 200 with the Medium quote. Vendor attempts: 1.",
    expectedAttempts: 1,
    vendorScenario: "slow",
  }),
  vendor({
    id: "flaky-once",
    chip: "Flaky once",
    label: "Flaky vendor (fails once)",
    description: "vendor-edge returns 503 on the first attempt and proxies the retry to the Specmatic mock. Our route retries once.",
    expected: "200 with the Medium quote. Vendor attempts: 2.",
    expectedAttempts: 2,
    vendorScenario: "flaky-once",
  }),
  vendorFailure({
    id: "unavailable",
    chip: "Unavailable",
    label: "Vendor unavailable",
    description: "vendor-edge returns 503 on every attempt. Our route retries once, then gives up.",
    vendorScenario: "unavailable",
    status: "502",
    message: MESSAGES.unavailable,
    attempts: 2,
  }),
  vendorFailure({
    id: "server-error",
    chip: "Server error",
    label: "Vendor server error",
    description: "vendor-edge returns 500. Our route doesn't retry a 500, only a 503.",
    vendorScenario: "server-error",
    status: "502",
    message: MESSAGES.unavailable,
    attempts: 1,
  }),
  vendorFailure({
    id: "unauthorized",
    chip: "Bad api-key",
    label: "Vendor rejects our api-key",
    description: "vendor-edge returns 401, as if our api-key were wrong. Our route reports it as VENDOR_AUTH.",
    vendorScenario: "unauthorized",
    status: "502",
    message: MESSAGES.auth,
    attempts: 1,
  }),
  vendorFailure({
    id: "rejected",
    chip: "Rejected",
    label: "Vendor rejects the request",
    description: "vendor-edge returns 400, as if our validation had drifted from the vendor's. Our route reports it as VENDOR_REJECTED.",
    vendorScenario: "rejected",
    status: "502",
    message: MESSAGES.rejected,
    attempts: 1,
  }),
  vendorFailure({
    id: "bad-response",
    chip: "Bad contract",
    label: "Vendor breaks the contract",
    description: "vendor-edge returns 200 with a body that fails our schema (a non-UUID id and a string rate).",
    vendorScenario: "bad-response",
    status: "502",
    message: MESSAGES.badResponse,
    attempts: 1,
  }),
  vendorFailure({
    id: "empty-response",
    chip: "No body",
    label: "Vendor returns no body",
    description: "vendor-edge returns 204 with no body, which our route treats as a broken response.",
    vendorScenario: "empty-response",
    status: "502",
    message: MESSAGES.badResponse,
    attempts: 1,
  }),
  vendorFailure({
    id: "timeout",
    chip: "Timeout",
    label: "Vendor times out",
    description: "vendor-edge holds the response past our vendor timeout (3s by default). Our route aborts and doesn't retry.",
    vendorScenario: "timeout",
    status: "504 after about 3s",
    message: MESSAGES.timeout,
    attempts: 1,
  }),
  {
    id: "client-validation",
    chip: "Browser",
    label: "Invalid input caught in the browser",
    description: "Prefilled with numbers out of range and no risk band, so the form's own validation rejects them. Nothing is sent to the server.",
    expected: "Field errors on all three fields, focus on Loan amount, and no request.",
    kind: "client-validation",
    initialValues: { loanAmount: "0", loanTermInMonths: "481", riskBand: "" },
  },
  {
    id: "server-validation",
    chip: "Server",
    label: "Invalid input caught by the server",
    description: "Client validation is switched off, so numbers that break the rules reach our route, which validates them with the same schema.",
    expected: "400: field errors from the server on Loan amount and Loan term. The vendor isn't called.",
    kind: "server-validation",
    skipClientValidation: true,
    initialValues: { loanAmount: "20000000", loanTermInMonths: "481", riskBand: "LOW" },
  },
  {
    id: "server-unreachable",
    chip: "Unreachable",
    label: "Server unreachable (simulated in the browser)",
    description: "fetch is replaced in the browser and rejects with a TypeError, as if the network were down or our server unreachable.",
    expected: `No response: ${MESSAGES.generic}`,
    expectedMessage: MESSAGES.generic,
    kind: "browser-simulated",
    fetchImpl: unreachableFetch,
    initialValues: VALID,
  },
  {
    id: "server-crash",
    chip: "Server crash",
    label: "Server crash (simulated in the browser)",
    description: "fetch is replaced in the browser and returns a 500 INTERNAL_ERROR body shaped like our API's, as if our route had thrown.",
    expected: `500: ${MESSAGES.internal}`,
    expectedMessage: MESSAGES.internal,
    kind: "browser-simulated",
    fetchImpl: crashFetch,
    initialValues: VALID,
  },
  {
    id: "gateway-error",
    chip: "Gateway HTML",
    label: "Gateway error page (simulated in the browser)",
    description: "fetch is replaced in the browser and returns a 502 HTML page, as if a proxy in front of our server had answered.",
    expected: `502 (HTML, not JSON): ${MESSAGES.generic}`,
    expectedMessage: MESSAGES.generic,
    kind: "browser-simulated",
    fetchImpl: gatewayErrorFetch,
    initialValues: VALID,
  },
];

export const DEFAULT_SCENARIO_ID = "success-medium";

export function findScenario(id: string | undefined): ScenarioEntry | undefined {
  return SCENARIO_CATALOGUE.find((entry) => entry.id === id);
}
