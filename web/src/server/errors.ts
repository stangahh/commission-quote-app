import type { ApiErrorBody, ApiErrorCode } from "@/lib/quote-api";
import type { VendorFailureKind } from "./vendor-client";

// Maps a vendor failure to what the browser sees. Messages are written for
// the end user and never include vendor details, status codes or the key.

type MappedError = { status: number; code: ApiErrorCode; message: string };

const TRY_AGAIN = "Please try again.";

const VENDOR_ERRORS: Record<VendorFailureKind, MappedError> = {
  rejected: {
    status: 502,
    code: "VENDOR_REJECTED",
    message: "The quote service couldn't process these loan details. Please check them and try again.",
  },
  auth: {
    status: 502,
    code: "VENDOR_AUTH",
    message: "We couldn't connect to the quote service. Please contact support if this continues.",
  },
  unavailable: {
    status: 502,
    code: "VENDOR_UNAVAILABLE",
    message: `The quote service is temporarily unavailable. ${TRY_AGAIN}`,
  },
  bad_response: {
    status: 502,
    code: "VENDOR_BAD_RESPONSE",
    message: `The quote service returned an unexpected response. ${TRY_AGAIN}`,
  },
  timeout: {
    status: 504,
    code: "VENDOR_TIMEOUT",
    message: `The quote service took too long to respond. ${TRY_AGAIN}`,
  },
};

export const INVALID_JSON_MESSAGE = "The request body must be valid JSON.";
export const INVALID_INPUT_MESSAGE = "Some loan details are invalid. Please correct them and try again.";
export const INVALID_SCENARIO_MESSAGE = "Unknown demo scenario";
export const INTERNAL_ERROR_MESSAGE = `Something went wrong on our side. ${TRY_AGAIN}`;

export function vendorError(kind: VendorFailureKind): MappedError {
  return VENDOR_ERRORS[kind];
}

export function errorBody(
  code: ApiErrorCode,
  message: string,
  requestId: string,
  fieldErrors?: ApiErrorBody["error"]["fieldErrors"],
): ApiErrorBody {
  return { error: { code, message, requestId, ...(fieldErrors ? { fieldErrors } : {}) } };
}
