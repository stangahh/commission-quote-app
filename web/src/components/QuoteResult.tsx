import type { Quote } from "@/lib/quote-api";
import styles from "./QuoteResult.module.css";

const percent = new Intl.NumberFormat("en-AU", {
  style: "percent",
  minimumFractionDigits: 2,
});

const currency = new Intl.NumberFormat("en-AU", {
  style: "currency",
  currency: "AUD",
});

type Props = { quote: Quote | null };

// The live region is always mounted so screen readers announce the quote when
// it appears or changes; regions inserted together with their content are
// often not announced.
export function QuoteResult({ quote }: Props) {
  return (
    <div aria-live="polite" className={styles.region}>
      {quote && (
        <section className={styles.card} aria-labelledby="quote-result-heading">
          <h2 id="quote-result-heading" className={styles.heading}>
            Your quote
          </h2>
          <dl className={styles.list}>
            <div className={styles.row}>
              <dt>Quote ID</dt>
              <dd>
                <code className={styles.quoteId}>{quote.quoteId}</code>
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
