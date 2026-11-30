import { quoteInputSchema, type FieldErrors, type QuoteField, type QuoteInput } from "./quote-schema";

// Turns the form's raw text into a validated QuoteInput, or one message per field.

export type FormValues = Record<QuoteField, string>;
export type FormErrors = Partial<Record<QuoteField, string>>;

// Order matters: it decides which invalid field gets focus first.
export const FIELDS: readonly QuoteField[] = ["loanAmount", "loanTermInMonths", "riskBand"];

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

/** "" -> undefined (missing); otherwise a number (NaN for a lone "."). keepNumeric has already cleaned the text. */
export function toNumber(raw: string): number | undefined {
  return raw === "" ? undefined : Number(raw);
}

export function toCandidate(values: FormValues) {
  return {
    loanAmount: toNumber(values.loanAmount),
    loanTermInMonths: toNumber(values.loanTermInMonths),
    riskBand: values.riskBand === "" ? undefined : values.riskBand,
  };
}

export function validate(values: FormValues): { data?: QuoteInput; errors: FormErrors } {
  const result = quoteInputSchema.safeParse(toCandidate(values));
  if (result.success) return { data: result.data, errors: {} };

  const errors: FormErrors = {};
  for (const issue of result.error.issues) {
    const field = issue.path[0] as QuoteField;
    errors[field] ??= issue.message;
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
