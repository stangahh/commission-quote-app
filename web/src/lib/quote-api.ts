import type { FieldErrors } from "./quote-schema";

// The contract between the browser and our own POST /api/quotes route.
// This is deliberately separate from the vendor's contract, so vendor
// details (and the api-key) never leak to the client.

export type Quote = {
  quoteId: string;
  commissionRate: number;
  totalCommission: number;
};

export type ApiErrorCode =
  | "INVALID_INPUT" // 400: request failed our validation
  | "VENDOR_REJECTED" // 502: vendor returned 400 (our validation has drifted from theirs)
  | "VENDOR_AUTH" // 502: vendor returned 401 (misconfigured key)
  | "VENDOR_UNAVAILABLE" // 502: vendor 5xx or unreachable after retry
  | "VENDOR_BAD_RESPONSE" // 502: vendor response failed schema validation
  | "VENDOR_TIMEOUT" // 504: vendor did not respond in time
  | "INTERNAL_ERROR"; // 500: anything unexpected

export type ApiErrorBody = {
  error: {
    code: ApiErrorCode;
    message: string;
    requestId: string;
    fieldErrors?: FieldErrors;
  };
};

// Response header: how many times the route called the vendor (1, or 2 after a retry).
export const VENDOR_ATTEMPTS_HEADER = "x-vendor-attempts";
// Request/response correlation id, also forwarded to the vendor.
export const REQUEST_ID_HEADER = "x-request-id";
