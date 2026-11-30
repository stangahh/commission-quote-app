import type { Quote } from "@/lib/quote-api";
import { CopyButton } from "./CopyButton";
import styles from "./QuoteResult.module.css";

const percent = new Intl.NumberFormat("en-AU", {
  style: "percent",
  minimumFractionDigits: 2,
});

const currency = new Intl.NumberFormat("en-AU", {
  style: "currency",
  currency: "AUD",
});

type Props = { quote: Quote | null; stale?: boolean };

// The live region is always mounted so screen readers announce the quote when
// it appears or changes; regions inserted together with their content are
// often not announced.
export function QuoteResult({ quote, stale }: Props) {
  return (
    <div aria-live="polite" className={styles.region}>
      {quote && (
        <section
          className={stale ? `${styles.card} ${styles.stale}` : styles.card}
          aria-labelledby="quote-result-heading"
        >
          <h2 id="quote-result-heading" className={styles.heading}>
            Your quote
          </h2>
          {stale && (
            <p className={styles.staleNote}>
              The details have changed. Generate a new quote to see the updated figures.
            </p>
          )}
          <dl className={styles.list}>
            <div className={styles.row}>
              <dt>Quote ID</dt>
              <dd className={styles.idValue}>
                <code className={styles.quoteId}>{quote.quoteId}</code>
                <CopyButton text={quote.quoteId} label="quote ID" />
              </dd>
            </div>
            <div className={styles.row}>
              <dt>Commission rate</dt>
              <dd>{percent.format(quote.commissionRate)}</dd>
            </div>
            <div className={styles.row}>
              <dt>Total commission</dt>
              <dd className={styles.total}>{currency.format(quote.totalCommission)}</dd>
            </div>
          </dl>
        </section>
      )}
    </div>
  );
}
