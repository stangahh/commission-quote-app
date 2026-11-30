"use client";

import { useEffect, useRef, useState, type ChangeEvent, type FormEvent } from "react";
import type { Quote } from "@/lib/quote-api";
import { fetchQuote, type RequestDiagnostics } from "@/lib/quote-client";
import {
  MAX_LOAN_AMOUNT,
  MAX_TERM_MONTHS,
  RISK_BAND_LABELS,
  RISK_BANDS,
  type QuoteField,
} from "@/lib/quote-schema";
import {
  FIELDS,
  firstErrors,
  keepNumeric,
  toCandidate,
  validate,
  type FormErrors,
  type FormValues,
} from "@/lib/parse-input";
import type { VendorScenario } from "@/lib/scenarios";
import { CopyButton } from "./CopyButton";
import { Field } from "./Field";
import { QuoteResult } from "./QuoteResult";
import styles from "./QuoteForm.module.css";

type RequestError = { message: string; requestId?: string };

const EMPTY_VALUES: FormValues = { loanAmount: "", loanTermInMonths: "", riskBand: "" };

// Common loan terms; each button fills the months field with years × 12.
const TERM_PRESET_YEARS = [5, 10, 15, 20, 25, 30] as const;

type QuoteFormProps = {
  /** Demo only: sent as x-mock-scenario so the mock vendor behaves deterministically. */
  scenario?: VendorScenario;
  /** Demo only: skip client validation and send what was typed, to show the server's validation. */
  skipClientValidation?: boolean;
  /** Demo only: replaces fetch, to simulate failures the real stack can't produce on demand. */
  fetchImpl?: typeof fetch;
  initialValues?: Partial<FormValues>;
  /** Demo only: called with null when a request starts, then with its request id and vendor attempts. */
  onDiagnostics?: (diagnostics: RequestDiagnostics | null) => void;
  /** Demo only: submits once on mount with the initial values, as if the user had pressed the button. */
  autoSubmit?: boolean;
};

export function QuoteForm({
  scenario,
  skipClientValidation,
  fetchImpl,
  initialValues,
  onDiagnostics,
  autoSubmit,
}: QuoteFormProps) {
  const [values, setValues] = useState<FormValues>(() => ({ ...EMPTY_VALUES, ...initialValues }));
  const [errors, setErrors] = useState<FormErrors>({});
  const [pending, setPending] = useState(false);
  const [requestError, setRequestError] = useState<RequestError | null>(null);
  const [quote, setQuote] = useState<Quote | null>(null);
  // True once the inputs have changed since the quote on screen was generated.
  const [quoteIsStale, setQuoteIsStale] = useState(false);

  const formRef = useRef<HTMLFormElement>(null);
  const controllerRef = useRef<AbortController | null>(null);
  const lastRequestRef = useRef<object | null>(null);

  // Abort any in-flight request on unmount.
  useEffect(() => () => controllerRef.current?.abort(), []);

  function showErrors(nextErrors: FormErrors) {
    setErrors(nextErrors);
    const firstInvalid = FIELDS.find((field) => nextErrors[field]);
    const element = firstInvalid && formRef.current?.elements.namedItem(firstInvalid);
    if (element instanceof HTMLElement) element.focus();
  }

  async function send(body: object) {
    controllerRef.current?.abort();
    const controller = new AbortController();
    controllerRef.current = controller;
    lastRequestRef.current = body;
    setPending(true);
    setRequestError(null);
    onDiagnostics?.(null);
    setQuote(null); // The old quote doesn't belong to this request, whatever happens next.

    try {
      const options = { signal: controller.signal, scenario, fetchImpl };
      const result = await fetchQuote(body, options);
      // A request superseded by a newer one (or by unmount) must not report.
      if (!controller.signal.aborted) {
        onDiagnostics?.({ requestId: result.requestId, attempts: result.attempts });
      }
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

  function submit() {
    if (skipClientValidation) {
      setErrors({});
      // Send what was typed, blanks left out, to show the server's validation.
      const entries = Object.entries(toCandidate(values)).filter(([, value]) => value !== undefined);
      void send(Object.fromEntries(entries));
      return;
    }
    const { data, errors: nextErrors } = validate(values);
    showErrors(nextErrors);
    if (data) void send(data);
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    submit();
  }

  // No ref guard against StrictMode's second mount: the cleanup above aborts the first
  // request, so a guard would leave the form stuck. In dev the second send simply wins.
  useEffect(() => {
    // Starting the request on mount is the point, and it sets state synchronously.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (autoSubmit) submit();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, on mount
  }, []);

  function handleRetry() {
    if (lastRequestRef.current && !pending) void send(lastRequestRef.current);
  }

  function handleChange(event: ChangeEvent<HTMLInputElement | HTMLSelectElement>) {
    const field = event.target.name as QuoteField;
    // The number fields drop anything that isn't part of a number as it's typed or pasted.
    setField(field, keepNumeric(field, event.target.value));
  }

  // Shared by typing and the term presets.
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
          <QuoteResult quote={quote} stale={quoteIsStale} />
          {requestError && (
            <div role="alert" className={styles.alert}>
              <p className={styles.alertMessage}>{requestError.message}</p>
              {requestError.requestId && (
                <p className={styles.requestId}>
                  Reference: <code>{requestError.requestId}</code>{" "}
                  <CopyButton text={requestError.requestId} label="reference ID" />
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
        </div>
      </div>
    </div>
  );
}
