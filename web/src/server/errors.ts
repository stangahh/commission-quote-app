import { MESSAGES } from "@/lib/messages";
import type { ApiErrorCode } from "@/lib/quote-api";
import type { VendorFailureKind } from "./vendor-client";

// Maps a vendor failure to what the browser sees. Messages are written for
// the end user and never include vendor details, status codes or the key.

export const VENDOR_ERRORS: Record<
  VendorFailureKind,
  { status: number; code: ApiErrorCode; message: string }
> = {
  rejected: { status: 502, code: "VENDOR_REJECTED", message: MESSAGES.rejected },
  auth: { status: 502, code: "VENDOR_AUTH", message: MESSAGES.auth },
  unavailable: { status: 502, code: "VENDOR_UNAVAILABLE", message: MESSAGES.unavailable },
  bad_response: { status: 502, code: "VENDOR_BAD_RESPONSE", message: MESSAGES.badResponse },
  timeout: { status: 504, code: "VENDOR_TIMEOUT", message: MESSAGES.timeout },
};
