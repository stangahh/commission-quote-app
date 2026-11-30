import "server-only";
import { z } from "zod";
import { REQUEST_ID_HEADER, VENDOR_ATTEMPTS_HEADER, type Quote } from "@/lib/quote-api";
import { quoteInputSchema, type QuoteInput } from "@/lib/quote-schema";
import { isVendorScenario, SCENARIO_HEADER } from "@/lib/scenarios";
import { ConfigError } from "./config";
import {
  errorBody,
  INTERNAL_ERROR_MESSAGE,
  INVALID_INPUT_MESSAGE,
  INVALID_JSON_MESSAGE,
  INVALID_SCENARIO_MESSAGE,
  vendorError,
} from "./errors";
import type { RequestQuoteOptions, VendorResult } from "./vendor-client";

export type QuoteHandlerDeps = {
  requestQuote: (input: QuoteInput, options: RequestQuoteOptions) => Promise<VendorResult>;
  // Whether to honour the x-mock-scenario header (ENABLE_DEMO_SCENARIOS in route.ts).
  scenariosEnabled: () => boolean;
};

type LogLine = {
  requestId: string;
  kind: string;
  status: number;
  vendorStatus?: number;
  attempts?: number;
  detail?: string;
};

// One structured line per failure. Never includes the request body or the key.
function log(level: "warn" | "error", line: LogLine) {
  console[level](JSON.stringify(line));
}

// Factory so tests can inject a stubbed vendor call; route.ts wires the real one.
export function createQuoteHandler(deps: QuoteHandlerDeps) {
  return async function POST(request: Request): Promise<Response> {
    const requestId = crypto.randomUUID();
    const headers: Record<string, string> = { [REQUEST_ID_HEADER]: requestId };

    try {
      let json: unknown;
      try {
        json = await request.json();
      } catch {
        log("warn", { requestId, kind: "invalid_json", status: 400 });
        return Response.json(errorBody("INVALID_INPUT", INVALID_JSON_MESSAGE, requestId), {
          status: 400,
          headers,
        });
      }

      const parsed = quoteInputSchema.safeParse(json);
      if (!parsed.success) {
        log("warn", { requestId, kind: "invalid_input", status: 400 });
        const { fieldErrors } = z.flattenError(parsed.error);
        return Response.json(
          errorBody("INVALID_INPUT", INVALID_INPUT_MESSAGE, requestId, fieldErrors),
          { status: 400, headers },
        );
      }

      // Demo scenarios: when the flag is off the header is ignored entirely (not
      // validated, not forwarded, not logged), so production behaves as if it were absent.
      let scenario: RequestQuoteOptions["scenario"];
      if (deps.scenariosEnabled()) {
        const value = request.headers.get(SCENARIO_HEADER);
        if (value !== null) {
          if (!isVendorScenario(value)) {
            log("warn", { requestId, kind: "invalid_scenario", status: 400 });
            return Response.json(errorBody("INVALID_INPUT", INVALID_SCENARIO_MESSAGE, requestId), {
              status: 400,
              headers,
            });
          }
          scenario = value;
        }
      }

      const result = await deps.requestQuote(parsed.data, {
        requestId,
        ...(scenario ? { scenario } : {}),
      });
      headers[VENDOR_ATTEMPTS_HEADER] = String(result.attempts);
      if (result.ok) {
        return Response.json(result.quote satisfies Quote, { headers });
      }

      const { status, code, message } = vendorError(result.kind);
      log("error", {
        requestId,
        kind: result.kind,
        status,
        ...(result.status !== undefined ? { vendorStatus: result.status } : {}),
        attempts: result.attempts,
      });
      return Response.json(errorBody(code, message, requestId), { status, headers });
    } catch (error) {
      // ConfigError messages name the bad variables but never their values, so they
      // are safe to log. Other messages come from unknown sources: log the name only.
      log("error", {
        requestId,
        kind: `internal:${error instanceof Error ? error.name : "unknown"}`,
        status: 500,
        ...(error instanceof ConfigError ? { detail: error.message } : {}),
      });
      return Response.json(errorBody("INTERNAL_ERROR", INTERNAL_ERROR_MESSAGE, requestId), {
        status: 500,
        headers,
      });
    }
  };
}
