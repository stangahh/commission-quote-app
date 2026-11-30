"use client";

import { useEffect, useRef, useState, type ChangeEvent, type FormEvent, type ReactNode } from "react";
import type { Quote } from "@/lib/quote-api";
import { fetchQuote } from "@/lib/quote-client";
import {
  MAX_LOAN_AMOUNT,
  MAX_TERM_MONTHS,
  RISK_BANDS,
  type QuoteField,
  type QuoteInput,
} from "@/lib/quote-schema";
import { FIELDS, firstErrors, validate, type FormErrors, type FormValues } from "@/lib/parse-input";
import { QuoteResult } from "./QuoteResult";
import styles from "./QuoteForm.module.css";

type RequestError = { message: string; requestId?: string };

const EMPTY_VALUES: FormValues = { loanAmount: "", loanTermInMonths: "", riskBand: "" };

const RISK_BAND_LABELS: Record<(typeof RISK_BANDS)[number], string> = {
  LOW: "Low",
  MEDIUM: "Medium",
  HIGH: "High",
};

export function QuoteForm() {
  const [values, setValues] = useState<FormValues>(EMPTY_VALUES);
  const [errors, setErrors] = useState<FormErrors>({});
  const [pending, setPending] = useState(false);
  const [requestError, setRequestError] = useState<RequestError | null>(null);
  const [quote, setQuote] = useState<Quote | null>(null);
  // True once the inputs have changed since the quote on screen was generated.
  const [quoteIsStale, setQuoteIsStale] = useState(false);

  const formRef = useRef<HTMLFormElement>(null);
  const controllerRef = useRef<AbortController | null>(null);
  const lastInputRef = useRef<QuoteInput | null>(null);

  // Abort any in-flight request on unmount.
  useEffect(() => () => controllerRef.current?.abort(), []);

  function showErrors(nextErrors: FormErrors) {
    setErrors(nextErrors);
    const firstInvalid = FIELDS.find((field) => nextErrors[field]);
    const element = firstInvalid && formRef.current?.elements.namedItem(firstInvalid);
    if (element instanceof HTMLElement) element.focus();
  }

  async function send(input: QuoteInput) {
    controllerRef.current?.abort();
    const controller = new AbortController();
    controllerRef.current = controller;
    lastInputRef.current = input;
    setPending(true);
    setRequestError(null);
    setQuote(null); // The old quote doesn't belong to this request, whatever happens next.

    try {
      const result = await fetchQuote(input, { signal: controller.signal });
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
    const { data, errors: nextErrors } = validate(values);
    showErrors(nextErrors);
    if (data) void send(data);
  }

  function handleRetry() {
    if (lastInputRef.current && !pending) void send(lastInputRef.current);
  }

  function handleChange(event: ChangeEvent<HTMLInputElement | HTMLSelectElement>) {
    const field = event.target.name as QuoteField;
    const nextValues = { ...values, [field]: event.target.value };
    setValues(nextValues);
    setRequestError(null);
    setQuoteIsStale(true);
    // Once a field is showing an error, recheck it so the error clears as the user fixes it.
    if (errors[field]) setErrors({ ...errors, [field]: validate(nextValues).errors[field] });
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
    <>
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

      <QuoteResult quote={quote} stale={quoteIsStale} />
    </>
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
