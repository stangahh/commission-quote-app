import "server-only";
import { z } from "zod";
import { MESSAGES } from "@/lib/messages";
import {
  REQUEST_ID_HEADER,
  VENDOR_ATTEMPTS_HEADER,
  type ApiErrorBody,
  type ApiErrorCode,
} from "@/lib/quote-api";
import { quoteInputSchema, type QuoteInput } from "@/lib/quote-schema";
import { isVendorScenario, SCENARIO_HEADER } from "@/lib/scenarios";
import { ConfigError } from "./config";
import { VENDOR_ERRORS } from "./errors";
import type { RequestQuoteOptions, VendorResult } from "./vendor-client";

type QuoteHandlerDeps = {
  requestQuote: (input: QuoteInput, options: RequestQuoteOptions) => Promise<VendorResult>;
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
    const reply = (
      status: number,
      code: ApiErrorCode,
      message: string,
      fieldErrors?: ApiErrorBody["error"]["fieldErrors"],
    ) => Response.json({ error: { code, message, requestId, fieldErrors } }, { status, headers });

    try {
      let json: unknown;
      try {
        json = await request.json();
      } catch {
        log("warn", { requestId, kind: "invalid_json", status: 400 });
        return reply(400, "INVALID_INPUT", "The request body must be valid JSON.");
      }

      const parsed = quoteInputSchema.safeParse(json);
      if (!parsed.success) {
        log("warn", { requestId, kind: "invalid_input", status: 400 });
        const { fieldErrors } = z.flattenError(parsed.error);
        return reply(400, "INVALID_INPUT", MESSAGES.invalidInput, fieldErrors);
      }

      // Flag off: the header is ignored entirely (see scenarios.ts).
      let scenario: RequestQuoteOptions["scenario"];
      if (deps.scenariosEnabled()) {
        const value = request.headers.get(SCENARIO_HEADER);
        if (value !== null) {
          if (!isVendorScenario(value)) {
            log("warn", { requestId, kind: "invalid_scenario", status: 400 });
            return reply(400, "INVALID_INPUT", "Unknown demo scenario");
          }
          scenario = value;
        }
      }

      const result = await deps.requestQuote(parsed.data, { requestId, scenario });
      headers[VENDOR_ATTEMPTS_HEADER] = String(result.attempts);
      if (result.ok) return Response.json(result.quote, { headers });

      const { status, code, message } = VENDOR_ERRORS[result.kind];
      log("error", {
        requestId,
        kind: result.kind,
        status,
        vendorStatus: result.status,
        attempts: result.attempts,
      });
      return reply(status, code, message);
    } catch (error) {
      // ConfigError messages name the bad variables but never their values, so they
      // are safe to log. Other messages come from unknown sources: log the name only.
      log("error", {
        requestId,
        kind: `internal:${error instanceof Error ? error.name : "unknown"}`,
        status: 500,
        detail: error instanceof ConfigError ? error.message : undefined,
      });
      return reply(500, "INTERNAL_ERROR", MESSAGES.internal);
    }
  };
}
