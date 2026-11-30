// User-facing error strings, shared by the server (errors.ts, quote-handler.ts), the
// browser client (quote-client.ts) and the scenario catalogue. No server-only imports,
// so it is safe in the client bundle.

export const MESSAGES = {
  invalidInput: "Some loan details are invalid. Please correct them and try again.",
  rejected: "The quote service couldn't process these loan details. Please check them and try again.",
  auth: "We couldn't connect to the quote service. Please contact support if this continues.",
  unavailable: "The quote service is temporarily unavailable. Please try again.",
  badResponse: "The quote service returned an unexpected response. Please try again.",
  timeout: "The quote service took too long to respond. Please try again.",
  internal: "Something went wrong on our side. Please try again.",
  generic: "Couldn't reach the server. Check your connection and try again.",
} as const;
