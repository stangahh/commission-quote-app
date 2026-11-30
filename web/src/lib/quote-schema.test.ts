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
    ["zero", 0, undefined],
    ["negative", -1, undefined],
    ["over the max", MAX_LOAN_AMOUNT + 1, undefined],
    ["missing", undefined, "Enter a loan amount"],
  ])("rejects loanAmount %s", (_label, loanAmount, message) => {
    const issues = errorsFor({ ...valid, loanAmount });
    expect(issues[0]?.path).toEqual(["loanAmount"]);
    if (message) expect(issues[0]?.message).toBe(message);
  });

  it.each([
    ["zero", 0, undefined],
    ["negative", -1, undefined],
    ["over the max", 481, undefined],
    ["fractional", 12.5, undefined],
    ["missing", undefined, "Enter a loan term"],
  ])("rejects loanTermInMonths %s", (_label, loanTermInMonths, message) => {
    const issues = errorsFor({ ...valid, loanTermInMonths });
    expect(issues[0]?.path).toEqual(["loanTermInMonths"]);
    if (message) expect(issues[0]?.message).toBe(message);
  });

  it.each([
    ["unknown", "EXTREME"],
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
