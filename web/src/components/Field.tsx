import type { ReactNode } from "react";
import type { QuoteField } from "@/lib/quote-schema";
import styles from "./Field.module.css";

type FieldProps = {
  field: QuoteField;
  label: string;
  hint?: string;
  error?: string;
  children: ReactNode;
};

/** Label, optional hint, the control and its error. The ids match QuoteForm's aria-describedby. */
export function Field({ field, label, hint, error, children }: FieldProps) {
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
