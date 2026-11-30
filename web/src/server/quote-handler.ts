import "server-only";
import { z } from "zod";
import type { Quote } from "@/lib/quote-api";
import { quoteInputSchema, type QuoteInput } from "@/lib/quote-schema";
import { ConfigError } from "./config";
import {
  errorBody,
  INTERNAL_ERROR_MESSAGE,
  INVALID_INPUT_MESSAGE,
  INVALID_JSON_MESSAGE,
  vendorError,
} from "./errors";
import type { VendorResult } from "./vendor-client";

export type QuoteHandlerDeps = {
  requestQuote: (input: QuoteInput) => Promise<VendorResult>;
};

type LogLine = {
  requestId: string;
  kind: string;
  status: number;
  vendorStatus?: number;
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
    const headers = { "x-request-id": requestId };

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

      const result = await deps.requestQuote(parsed.data);
      if (result.ok) {
        return Response.json(result.quote satisfies Quote, { headers });
      }

      const { status, code, message } = vendorError(result.kind);
      log("error", {
        requestId,
        kind: result.kind,
        status,
        ...(result.status !== undefined ? { vendorStatus: result.status } : {}),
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
