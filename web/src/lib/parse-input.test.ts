// @vitest-environment node
import { describe, expect, it } from "vitest";
import { firstErrors, keepNumeric, toNumber, validate, type FormValues } from "./parse-input";

const valid: FormValues = { loanAmount: "250000", loanTermInMonths: "360", riskBand: "MEDIUM" };

describe("toNumber", () => {
  it("treats an empty string as missing", () => {
    expect(toNumber("")).toBeUndefined();
  });

  it.each([
    ["250000", 250000],
    ["250000.5", 250000.5],
    [".5", 0.5],
    ["999", 999],
  ])("parses %j as %d", (raw, expected) => {
    expect(toNumber(raw)).toBe(expected);
  });

  it("gives NaN for a lone decimal point", () => {
    expect(toNumber(".")).toBeNaN();
  });
});

describe("validate", () => {
  it("returns the parsed input when everything is valid", () => {
    expect(validate(valid)).toEqual({
      data: { loanAmount: 250000, loanTermInMonths: 360, riskBand: "MEDIUM" },
      errors: {},
    });
  });

  it("asks for every empty field", () => {
    expect(validate({ loanAmount: "", loanTermInMonths: "", riskBand: "" }).errors).toEqual({
      loanAmount: "Enter a loan amount",
      loanTermInMonths: "Enter a loan term",
      riskBand: "Select a risk band",
    });
  });

  it("treats a lone decimal point as a missing amount", () => {
    expect(validate({ ...valid, loanAmount: "." }).errors).toEqual({
      loanAmount: "Enter a loan amount",
    });
  });

  it("requires a whole number of months", () => {
    expect(validate({ ...valid, loanTermInMonths: "12.5" }).errors).toEqual({
      loanTermInMonths: "Loan term must be a whole number of months",
    });
  });

  it("passes range errors through from the schema", () => {
    expect(validate({ ...valid, loanAmount: "-5" }).errors).toEqual({
      loanAmount: "Loan amount must be greater than 0",
    });
  });
});

describe("firstErrors", () => {
  it("keeps the first server message for each known field", () => {
    expect(
      firstErrors({ loanTermInMonths: ["Loan term can be at most 480 months", "Another"] }),
    ).toEqual({ loanTermInMonths: "Loan term can be at most 480 months" });
  });

  it("returns nothing when there are no field errors", () => {
    expect(firstErrors()).toEqual({});
  });
});

describe("keepNumeric", () => {
  it.each([
    ["250000", "250000"],
    ["$250,000", "250000"],
    ["250000.505", "250000.50"],
    ["1.2.3", "1.23"],
    ["-5", "5"],
    ["1e3", "13"],
    ["abc", ""],
    [".5", ".5"],
  ])("amount %j becomes %j", (raw, expected) => {
    expect(keepNumeric("loanAmount", raw)).toBe(expected);
  });

  it.each([
    ["360", "360"],
    ["12.5", "125"],
    ["ten", ""],
    ["3 6 0", "360"],
  ])("term %j becomes %j", (raw, expected) => {
    expect(keepNumeric("loanTermInMonths", raw)).toBe(expected);
  });

  it("leaves the risk band alone", () => {
    expect(keepNumeric("riskBand", "MEDIUM")).toBe("MEDIUM");
  });
});
