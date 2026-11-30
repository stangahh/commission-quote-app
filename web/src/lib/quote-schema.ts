import { z } from "zod";

// Input rules shared by the form (client) and the /api/quotes route (server).
// They mirror the vendor contract in contracts/commission-quote.openapi.yaml;
// the vendor client checks at compile time that the two stay compatible.

export const RISK_BANDS = ["LOW", "MEDIUM", "HIGH"] as const;
export type RiskBand = (typeof RISK_BANDS)[number];
export const RISK_BAND_LABELS: Record<RiskBand, string> = { LOW: "Low", MEDIUM: "Medium", HIGH: "High" };
export const MAX_LOAN_AMOUNT = 10_000_000;
export const MAX_TERM_MONTHS = 480;

export const quoteInputSchema = z.strictObject({
  loanAmount: z
    .number({ error: "Enter a loan amount" })
    .gt(0, { error: "Loan amount must be greater than 0" })
    .lte(MAX_LOAN_AMOUNT, {
      error: `Loan amount can be at most $${MAX_LOAN_AMOUNT.toLocaleString("en-AU")}`,
    }),
  loanTermInMonths: z
    .number({ error: "Enter a loan term" })
    .int({ error: "Loan term must be a whole number of months" })
    .gte(1, { error: "Loan term must be at least 1 month" })
    .lte(MAX_TERM_MONTHS, { error: `Loan term can be at most ${MAX_TERM_MONTHS} months` }),
  riskBand: z.enum(RISK_BANDS, { error: "Select a risk band" }),
});

export type QuoteInput = z.infer<typeof quoteInputSchema>;
export type QuoteField = keyof QuoteInput;
export type FieldErrors = Partial<Record<QuoteField, string[]>>;
