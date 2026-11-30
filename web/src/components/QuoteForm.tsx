"use client";

import {
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type FocusEvent,
  type FormEvent,
} from "react";
import type { Quote } from "@/lib/quote-api";
import { fetchQuote } from "@/lib/quote-client";
import {
  MAX_LOAN_AMOUNT,
  MAX_TERM_MONTHS,
  quoteInputSchema,
  RISK_BANDS,
  type FieldErrors,
  type QuoteField,
  type QuoteInput,
} from "@/lib/quote-schema";
import { QuoteResult } from "./QuoteResult";
import styles from "./QuoteForm.module.css";

type FormValues = Record<QuoteField, string>;
type FormErrors = Partial<Record<QuoteField, string>>;
type RequestError = { message: string; requestId?: string };

// Order matters: it decides which invalid field gets focus first.
const FIELDS: readonly QuoteField[] = ["loanAmount", "loanTermInMonths", "riskBand"];

const EMPTY_VALUES: FormValues = { loanAmount: "", loanTermInMonths: "", riskBand: "" };

const RISK_BAND_LABELS: Record<(typeof RISK_BANDS)[number], string> = {
  LOW: "Low",
  MEDIUM: "Medium",
  HIGH: "High",
};

// zod reports NaN with the same "Enter a ..." message as a missing value, so
// the form layer flags non-numeric text itself with a clearer message.
const NOT_A_NUMBER: Partial<Record<QuoteField, string>> = {
  loanAmount: "Loan amount must be a number",
  loanTermInMonths: "Loan term must be a number",
};

const DECIMAL = /^-?(\d+\.?\d*|\.\d+)$/;

/** "" -> undefined (missing), unparseable -> NaN (invalid), otherwise the number. */
function toNumber(raw: string, { currency = false } = {}): number | undefined {
  let text = raw.trim();
  if (currency) text = text.replace(/^\$/, "").replace(/[,\s]/g, "");
  if (text === "") return undefined;
  // Number() alone would accept "0x10", "1e3" and "Infinity"; we only want plain decimals.
  return DECIMAL.test(text) ? Number(text) : Number.NaN;
}

function toCandidate(values: FormValues) {
  return {
    loanAmount: toNumber(values.loanAmount, { currency: true }),
    loanTermInMonths: toNumber(values.loanTermInMonths),
    riskBand: values.riskBand === "" ? undefined : values.riskBand,
  };
}

function validate(values: FormValues): { data?: QuoteInput; errors: FormErrors } {
  const candidate = toCandidate(values);
  const result = quoteInputSchema.safeParse(candidate);
  if (result.success) return { data: result.data, errors: {} };

  const errors: FormErrors = {};
  for (const issue of result.error.issues) {
    const field = issue.path[0] as QuoteField;
    if (!errors[field]) errors[field] = issue.message;
  }
  for (const field of FIELDS) {
    const message = NOT_A_NUMBER[field];
    if (message && Number.isNaN(candidate[field])) errors[field] = message;
  }
  return { errors };
}

function firstMessages(fieldErrors: FieldErrors): FormErrors {
  const errors: FormErrors = {};
  for (const field of FIELDS) {
    const message = fieldErrors[field]?.[0];
    if (message) errors[field] = message;
  }
  return errors;
}

export function QuoteForm() {
  const [values, setValues] = useState<FormValues>(EMPTY_VALUES);
  const [errors, setErrors] = useState<FormErrors>({});
  const [touched, setTouched] = useState<Partial<Record<QuoteField, boolean>>>({});
  const [submitted, setSubmitted] = useState(false);
  const [pending, setPending] = useState(false);
  const [requestError, setRequestError] = useState<RequestError | null>(null);
  const [quote, setQuote] = useState<Quote | null>(null);

  const formRef = useRef<HTMLFormElement>(null);
  const controllerRef = useRef<AbortController | null>(null);
  const lastInputRef = useRef<QuoteInput | null>(null);

  useEffect(() => () => controllerRef.current?.abort(), []);

  function focusFirstInvalid(fieldErrors: FormErrors) {
    const field = FIELDS.find((name) => fieldErrors[name]);
    const element = field ? formRef.current?.elements.namedItem(field) : null;
    if (element instanceof HTMLElement) element.focus();
  }

  function revalidateField(field: QuoteField, nextValues: FormValues) {
    const message = validate(nextValues).errors[field];
    setErrors((current) => ({ ...current, [field]: message }));
  }

  async function send(input: QuoteInput) {
    controllerRef.current?.abort();
    const controller = new AbortController();
    controllerRef.current = controller;
    lastInputRef.current = input;
    setPending(true);
    setRequestError(null);

    try {
      const result = await fetchQuote(input, { signal: controller.signal });
      if (result.ok) {
        setQuote(result.quote);
        return;
      }
      const serverErrors = result.fieldErrors ? firstMessages(result.fieldErrors) : {};
      if (Object.keys(serverErrors).length > 0) {
        // Resubmitting the same input would fail the same way, so show the
        // problems on the fields rather than offering "Try again".
        setErrors(serverErrors);
        focusFirstInvalid(serverErrors);
      } else {
        setRequestError({ message: result.message, requestId: result.requestId });
      }
    } catch (error) {
      // Superseded by a newer submit, or unmounted: nothing to report.
      if (controller.signal.aborted) return;
      throw error;
    } finally {
      if (controllerRef.current === controller) {
        controllerRef.current = null;
        setPending(false);
      }
    }
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSubmitted(true);
    const { data, errors: nextErrors } = validate(values);
    setErrors(nextErrors);
    if (!data) {
      focusFirstInvalid(nextErrors);
      return;
    }
    void send(data);
  }

  function handleRetry() {
    if (lastInputRef.current && !pending) void send(lastInputRef.current);
  }

  function handleChange(event: ChangeEvent<HTMLInputElement | HTMLSelectElement>) {
    const field = event.target.name as QuoteField;
    const nextValues = { ...values, [field]: event.target.value };
    setValues(nextValues);
    setRequestError(null);
    // Once a field is showing an error, update it as the user fixes it.
    if (errors[field]) revalidateField(field, nextValues);
  }

  function handleBlur(event: FocusEvent<HTMLInputElement | HTMLSelectElement>) {
    const field = event.target.name as QuoteField;
    if (!touched[field]) setTouched((current) => ({ ...current, [field]: true }));
    // Don't nag about a field the user merely tabbed through before submitting.
    if (touched[field] || submitted || values[field] !== "") revalidateField(field, values);
  }

  function fieldProps(field: QuoteField, hint?: boolean) {
    const errorId = `${field}-error`;
    const describedBy = [hint ? `${field}-hint` : null, errors[field] ? errorId : null]
      .filter(Boolean)
      .join(" ");
    return {
      id: field,
      name: field,
      value: values[field],
      onChange: handleChange,
      onBlur: handleBlur,
      "aria-invalid": errors[field] ? true : undefined,
      "aria-describedby": describedBy || undefined,
    };
  }

  function errorFor(field: QuoteField) {
    return errors[field] ? (
      <p id={`${field}-error`} className={styles.error}>
        {errors[field]}
      </p>
    ) : null;
  }

  return (
    <>
      <form
        ref={formRef}
        className={styles.form}
        onSubmit={handleSubmit}
        noValidate
        aria-busy={pending}
      >
        <div className={styles.field}>
          <label htmlFor="loanAmount" className={styles.label}>
            Loan amount
          </label>
          <p id="loanAmount-hint" className={styles.hint}>
            In AUD, up to ${MAX_LOAN_AMOUNT.toLocaleString("en-AU")}
          </p>
          <input
            {...fieldProps("loanAmount", true)}
            type="text"
            inputMode="decimal"
            autoComplete="off"
            className={styles.input}
          />
          {errorFor("loanAmount")}
        </div>

        <div className={styles.field}>
          <label htmlFor="loanTermInMonths" className={styles.label}>
            Loan term (months)
          </label>
          <p id="loanTermInMonths-hint" className={styles.hint}>
            1 to {MAX_TERM_MONTHS} months
          </p>
          <input
            {...fieldProps("loanTermInMonths", true)}
            type="text"
            inputMode="numeric"
            autoComplete="off"
            className={styles.input}
          />
          {errorFor("loanTermInMonths")}
        </div>

        <div className={styles.field}>
          <label htmlFor="riskBand" className={styles.label}>
            Risk band
          </label>
          <select {...fieldProps("riskBand")} className={styles.input}>
            <option value="">Select…</option>
            {RISK_BANDS.map((band) => (
              <option key={band} value={band}>
                {RISK_BAND_LABELS[band]}
              </option>
            ))}
          </select>
          {errorFor("riskBand")}
        </div>

        <button type="submit" className={styles.submit} disabled={pending}>
          {pending ? (
            <>
              <span className={styles.spinner} aria-hidden="true" />
              Generating…
            </>
          ) : (
            "Generate Quote"
          )}
        </button>

        {requestError && (
          <div role="alert" className={styles.alert}>
            <p className={styles.alertMessage}>{requestError.message}</p>
            {requestError.requestId && (
              <p className={styles.requestId}>
                Reference: <code>{requestError.requestId}</code>
              </p>
            )}
            <button type="button" className={styles.retry} onClick={handleRetry} disabled={pending}>
              Try again
            </button>
          </div>
        )}
      </form>

      <QuoteResult quote={quote} />
    </>
  );
}
