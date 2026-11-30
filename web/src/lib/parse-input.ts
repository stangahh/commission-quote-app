import { quoteInputSchema, type FieldErrors, type QuoteField, type QuoteInput } from "./quote-schema";

// Turns the form's raw text into a validated QuoteInput, or one message per field.

export type FormValues = Record<QuoteField, string>;
export type FormErrors = Partial<Record<QuoteField, string>>;

// Order matters: it decides which invalid field gets focus first.
export const FIELDS: readonly QuoteField[] = ["loanAmount", "loanTermInMonths", "riskBand"];

// zod reports NaN with the same "Enter a ..." message as a missing value, so
// non-numeric text gets its own, clearer message.
const NOT_A_NUMBER: Partial<Record<QuoteField, string>> = {
  loanAmount: "Loan amount must be a number",
  loanTermInMonths: "Loan term must be a number",
};

// Plain decimals only: Number() alone would also accept "0x10", "1e3" and "Infinity".
const DECIMAL = /^-?(\d+\.?\d*|\.\d+)$/;
// Commas are allowed only as thousands separators: "250,000.50", not "2,50".
const THOUSANDS = /^-?\d{1,3}(,\d{3})+(\.\d+)?$/;

/**
 * What a number field lets through as the user types or pastes: digits only for the term,
 * digits and one decimal point (up to 2 places) for the amount. Anything else ("-", "$",
 * ",", "e", letters) is dropped, so pasting "$250,000" gives "250000". Other fields pass through.
 */
export function keepNumeric(field: QuoteField, raw: string): string {
  if (field === "loanTermInMonths") return raw.replace(/\D/g, "");
  if (field !== "loanAmount") return raw;
  const [whole, ...fraction] = raw.replace(/[^\d.]/g, "").split(".");
  return fraction.length === 0 ? whole : `${whole}.${fraction.join("").slice(0, 2)}`;
}

/** "" -> undefined (missing), unparseable -> NaN (invalid), otherwise the number. */
export function toNumber(raw: string, { currency = false } = {}): number | undefined {
  let text = raw.trim();
  if (currency) {
    text = text.replace(/^\$/, "").trim();
    if (THOUSANDS.test(text)) text = text.replaceAll(",", "");
  }
  if (text === "") return undefined;
  return DECIMAL.test(text) ? Number(text) : Number.NaN;
}

function toCandidate(values: FormValues) {
  return {
    loanAmount: toNumber(values.loanAmount, { currency: true }),
    loanTermInMonths: toNumber(values.loanTermInMonths),
    riskBand: values.riskBand === "" ? undefined : values.riskBand,
  };
}

export function validate(values: FormValues): { data?: QuoteInput; errors: FormErrors } {
  const candidate = toCandidate(values);
  const result = quoteInputSchema.safeParse(candidate);
  if (result.success) return { data: result.data, errors: {} };

  const errors: FormErrors = {};
  for (const issue of result.error.issues) {
    const field = issue.path[0] as QuoteField;
    errors[field] ??= issue.message;
  }
  for (const field of FIELDS) {
    const message = NOT_A_NUMBER[field];
    if (message && Number.isNaN(candidate[field])) errors[field] = message;
  }
  return { errors };
}

/** The server sends a list of messages per field; the form shows the first. */
export function firstErrors(fieldErrors: FieldErrors = {}): FormErrors {
  const errors: FormErrors = {};
  for (const field of FIELDS) {
    const message = fieldErrors[field]?.[0];
    if (message) errors[field] = message;
  }
  return errors;
}
