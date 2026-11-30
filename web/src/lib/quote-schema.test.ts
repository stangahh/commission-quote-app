// @vitest-environment node
import { describe, expect, it } from "vitest";
import { MAX_LOAN_AMOUNT, quoteInputSchema } from "./quote-schema";

const valid = { loanAmount: 250_000, loanTermInMonths: 360, riskBand: "MEDIUM" };

function errorsFor(input: unknown) {
  const result = quoteInputSchema.safeParse(input);
  expect(result.success).toBe(false);
  return result.error!.issues;
}

describe("quoteInputSchema", () => {
  it("accepts a valid input", () => {
    expect(quoteInputSchema.parse(valid)).toEqual(valid);
  });

  it("accepts the boundaries", () => {
    expect(quoteInputSchema.safeParse({ ...valid, loanAmount: MAX_LOAN_AMOUNT }).success).toBe(true);
    expect(quoteInputSchema.safeParse({ ...valid, loanAmount: 0.01 }).success).toBe(true);
    expect(quoteInputSchema.safeParse({ ...valid, loanTermInMonths: 1 }).success).toBe(true);
    expect(quoteInputSchema.safeParse({ ...valid, loanTermInMonths: 480 }).success).toBe(true);
  });

  it.each([
    ["zero", 0],
    ["negative", -1],
    ["NaN", Number.NaN],
    ["Infinity", Number.POSITIVE_INFINITY],
    ["a string", "250000"],
    ["over the max", MAX_LOAN_AMOUNT + 1],
  ])("rejects loanAmount %s", (_label, loanAmount) => {
    const issues = errorsFor({ ...valid, loanAmount });
    expect(issues[0]?.path).toEqual(["loanAmount"]);
  });

  it("rejects a missing loanAmount", () => {
    const { loanAmount: _omit, ...rest } = valid;
    void _omit;
    expect(errorsFor(rest)[0]?.message).toBe("Enter a loan amount");
  });

  it.each([
    ["zero", 0],
    ["over the max", 481],
    ["fractional", 12.5],
  ])("rejects loanTermInMonths %s", (_label, loanTermInMonths) => {
    expect(errorsFor({ ...valid, loanTermInMonths })[0]?.path).toEqual(["loanTermInMonths"]);
  });

  it("rejects a missing loanTermInMonths", () => {
    const { loanTermInMonths: _omit, ...rest } = valid;
    void _omit;
    expect(errorsFor(rest)[0]?.message).toBe("Enter a loan term");
  });

  it.each([
    ["unknown", "EXTREME"],
    ["lowercase", "low"],
    ["missing", undefined],
  ])("rejects riskBand %s", (_label, riskBand) => {
    const issues = errorsFor({ ...valid, riskBand });
    expect(issues[0]?.path).toEqual(["riskBand"]);
    expect(issues[0]?.message).toBe("Select a risk band");
  });

  it("rejects unknown properties (strict)", () => {
    const issues = errorsFor({ ...valid, apiKey: "nope" });
    expect(issues[0]?.code).toBe("unrecognized_keys");
  });
});
