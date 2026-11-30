"use client";

import { useEffect, useRef, useState, type ChangeEvent, type FormEvent, type ReactNode } from "react";
import type { Quote } from "@/lib/quote-api";
import { fetchQuote, fetchQuoteRaw, type FetchQuoteResult, type RequestDiagnostics } from "@/lib/quote-client";
import {
  MAX_LOAN_AMOUNT,
  MAX_TERM_MONTHS,
  RISK_BANDS,
  type QuoteField,
  type QuoteInput,
} from "@/lib/quote-schema";
import {
  FIELDS,
  firstErrors,
  keepNumeric,
  toNumber,
  validate,
  type FormErrors,
  type FormValues,
} from "@/lib/parse-input";
import type { VendorScenario } from "@/lib/scenarios";
import { QuoteResult } from "./QuoteResult";
import styles from "./QuoteForm.module.css";

type RequestError = { message: string; requestId?: string };

// What send() posts: validated input normally, or whatever was typed when the
// demo page skips client validation to show the server's.
type QuoteRequest = { raw: false; input: QuoteInput } | { raw: true; body: Record<string, unknown> };

const EMPTY_VALUES: FormValues = { loanAmount: "", loanTermInMonths: "", riskBand: "" };

// Common loan terms; each button fills the months field with years × 12.
const TERM_PRESET_YEARS = [5, 10, 15, 20, 25, 30] as const;

const RISK_BAND_LABELS: Record<(typeof RISK_BANDS)[number], string> = {
  LOW: "Low",
  MEDIUM: "Medium",
  HIGH: "High",
};

export type QuoteFormProps = {
  /** Demo only: sent as x-mock-scenario so the mock vendor behaves deterministically. */
  scenario?: VendorScenario;
  /** Demo only: skip client validation and send what was typed, to show the server's validation. */
  skipClientValidation?: boolean;
  /** Demo only: replaces fetch, to simulate failures the real stack can't produce on demand. */
  fetchImpl?: typeof fetch;
  initialValues?: Partial<FormValues>;
  /** Demo only: shows the request id and vendor attempts under the result or error. */
  showDiagnostics?: boolean;
  /** Rendered at the top of the outcome column, e.g. the demo's expected outcome. */
  outcomeHeader?: ReactNode;
};

/** Numbers where the text parses as one, otherwise the text itself; blanks are left out. */
function toRawBody(values: FormValues): Record<string, unknown> {
  const body: Record<string, unknown> = {};
  const numbers = {
    loanAmount: toNumber(values.loanAmount, { currency: true }),
    loanTermInMonths: toNumber(values.loanTermInMonths),
  };
  for (const [field, parsed] of Object.entries(numbers)) {
    if (parsed === undefined) continue;
    body[field] = Number.isNaN(parsed) ? values[field as QuoteField] : parsed;
  }
  if (values.riskBand !== "") body.riskBand = values.riskBand;
  return body;
}

export function QuoteForm({
  scenario,
  skipClientValidation = false,
  fetchImpl,
  initialValues,
  showDiagnostics = false,
  outcomeHeader,
}: QuoteFormProps = {}) {
  const [values, setValues] = useState<FormValues>(() => ({ ...EMPTY_VALUES, ...initialValues }));
  const [errors, setErrors] = useState<FormErrors>({});
  const [pending, setPending] = useState(false);
  const [requestError, setRequestError] = useState<RequestError | null>(null);
  const [quote, setQuote] = useState<Quote | null>(null);
  // True once the inputs have changed since the quote on screen was generated.
  const [quoteIsStale, setQuoteIsStale] = useState(false);
  // Set once a request completes; only rendered when showDiagnostics is on.
  const [diagnostics, setDiagnostics] = useState<RequestDiagnostics | null>(null);

  const formRef = useRef<HTMLFormElement>(null);
  const controllerRef = useRef<AbortController | null>(null);
  const lastRequestRef = useRef<QuoteRequest | null>(null);

  // Abort any in-flight request on unmount.
  useEffect(() => () => controllerRef.current?.abort(), []);

  function showErrors(nextErrors: FormErrors) {
    setErrors(nextErrors);
    const firstInvalid = FIELDS.find((field) => nextErrors[field]);
    const element = firstInvalid && formRef.current?.elements.namedItem(firstInvalid);
    if (element instanceof HTMLElement) element.focus();
  }

  async function send(request: QuoteRequest) {
    controllerRef.current?.abort();
    const controller = new AbortController();
    controllerRef.current = controller;
    lastRequestRef.current = request;
    setPending(true);
    setRequestError(null);
    setDiagnostics(null);
    setQuote(null); // The old quote doesn't belong to this request, whatever happens next.

    try {
      const options = { signal: controller.signal, scenario, fetchImpl };
      const result: FetchQuoteResult = request.raw
        ? await fetchQuoteRaw(request.body, options)
        : await fetchQuote(request.input, options);
      setDiagnostics({ requestId: result.requestId, attempts: result.attempts });
      if (result.ok) {
        setQuote(result.quote);
        setQuoteIsStale(false);
        return;
      }
      const serverErrors = firstErrors(result.fieldErrors);
      if (Object.keys(serverErrors).length > 0) {
        // Retrying the same input would fail the same way, so point at the fields instead.
        showErrors(serverErrors);
      } else {
        setRequestError({ message: result.message, requestId: result.requestId });
      }
    } catch (error) {
      if (controller.signal.aborted) return; // Superseded by a newer submit, or unmounted.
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
    if (skipClientValidation) {
      setErrors({});
      void send({ raw: true, body: toRawBody(values) });
      return;
    }
    const { data, errors: nextErrors } = validate(values);
    showErrors(nextErrors);
    if (data) void send({ raw: false, input: data });
  }

  function handleRetry() {
    if (lastRequestRef.current && !pending) void send(lastRequestRef.current);
  }

  function handleChange(event: ChangeEvent<HTMLInputElement | HTMLSelectElement>) {
    const field = event.target.name as QuoteField;
    // The number fields drop anything that isn't part of a number as it's typed or pasted.
    setField(field, keepNumeric(field, event.target.value));
  }

  // Shared by typing and the term presets, so both clear and recheck errors the same way.
  function setField(field: QuoteField, value: string) {
    const nextValues = { ...values, [field]: value };
    setValues(nextValues);
    setRequestError(null);
    setQuoteIsStale(true);
    // Once a field is showing an error, recheck it so the error clears as the user fixes it.
    // Without client validation the error came from the server, so just clear it.
    if (errors[field]) {
      setErrors({
        ...errors,
        [field]: skipClientValidation ? undefined : validate(nextValues).errors[field],
      });
    }
  }

  function fieldProps(field: QuoteField, { hasHint = false } = {}) {
    const describedBy = [hasHint && `${field}-hint`, errors[field] && `${field}-error`]
      .filter(Boolean)
      .join(" ");
    return {
      id: field,
      name: field,
      value: values[field],
      onChange: handleChange,
      className: styles.input,
      "aria-invalid": errors[field] ? true : undefined,
      "aria-describedby": describedBy || undefined,
    };
  }

  return (
    // Form on the left, outcome on the right (stacked on narrow screens), so the
    // result, error or loading state is always in view next to the button that made it.
    <div className={styles.container}>
      <div className={styles.layout}>
        <form ref={formRef} className={styles.form} onSubmit={handleSubmit} noValidate aria-busy={pending}>
          <Field
            field="loanAmount"
            label="Loan amount"
            hint={`In AUD, up to $${MAX_LOAN_AMOUNT.toLocaleString("en-AU")}`}
            error={errors.loanAmount}
          >
            <input
              {...fieldProps("loanAmount", { hasHint: true })}
              type="text"
              inputMode="decimal"
              autoComplete="off"
            />
          </Field>

          <Field
            field="loanTermInMonths"
            label="Loan term (months)"
            hint={`1 to ${MAX_TERM_MONTHS} months`}
            error={errors.loanTermInMonths}
          >
            <input
              {...fieldProps("loanTermInMonths", { hasHint: true })}
              type="text"
              inputMode="numeric"
              autoComplete="off"
            />
            <div role="group" aria-label="Loan term presets" className={styles.presets}>
              {TERM_PRESET_YEARS.map((years) => {
                const months = String(years * 12);
                return (
                  <button
                    key={years}
                    type="button"
                    className={styles.preset}
                    aria-pressed={values.loanTermInMonths === months}
                    onClick={() => setField("loanTermInMonths", months)}
                  >
                    {years} yrs
                  </button>
                );
              })}
            </div>
          </Field>

          <Field field="riskBand" label="Risk band" error={errors.riskBand}>
            <select {...fieldProps("riskBand")}>
              <option value="">Select…</option>
              {RISK_BANDS.map((band) => (
                <option key={band} value={band}>
                  {RISK_BAND_LABELS[band]}
                </option>
              ))}
            </select>
          </Field>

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

        </form>

        <div className={styles.outcome}>
          {outcomeHeader}
          <QuoteResult quote={quote} stale={quoteIsStale} />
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
          {!quote && !requestError && (
            <p className={styles.placeholder}>
              {pending ? "Generating your quote…" : "Your quote will appear here."}
            </p>
          )}
          {showDiagnostics && diagnostics && <Diagnostics {...diagnostics} />}
        </div>
      </div>
    </div>
  );
}

function Diagnostics({ requestId, attempts }: RequestDiagnostics) {
  return (
    <p className={styles.diagnostics} data-testid="diagnostics">
      <span className={styles.diagnosticsLabel}>Request details:</span>{" "}
      <span>
        Reference: {requestId ? <code>{requestId}</code> : "none returned"}
      </span>
      <span aria-hidden="true"> · </span>
      <span>Vendor attempts: {attempts ?? "not reported"}</span>
    </p>
  );
}

type FieldProps = {
  field: QuoteField;
  label: string;
  hint?: string;
  error?: string;
  children: ReactNode;
};

/** Label, optional hint, the control and its error. The ids match fieldProps' aria-describedby. */
function Field({ field, label, hint, error, children }: FieldProps) {
  return (
    <div className={styles.field}>
      <label htmlFor={field} className={styles.label}>
        {label}
      </label>
      {hint && (
        <p id={`${field}-hint`} className={styles.hint}>
          {hint}
        </p>
      )}
      {children}
      {error && (
        <p id={`${field}-error`} className={styles.error}>
          {error}
        </p>
      )}
    </div>
  );
}
