// @vitest-environment node
import { describe, expect, it } from "vitest";
import { firstErrors, keepNumeric, toNumber, validate, type FormValues } from "./parse-input";

const valid: FormValues = { loanAmount: "250000", loanTermInMonths: "360", riskBand: "MEDIUM" };

describe("toNumber", () => {
  it("treats an empty or blank string as missing", () => {
    expect(toNumber("")).toBeUndefined();
    expect(toNumber("   ")).toBeUndefined();
  });

  it.each(["abc", "1e3", "0x10", "Infinity", "1.2.3"])("rejects %j", (raw) => {
    expect(toNumber(raw)).toBeNaN();
  });

  it.each([
    ["$250,000", 250000],
    [" $250,000.50 ", 250000.5],
    ["1,000,000", 1000000],
    ["250000", 250000],
    ["999", 999],
  ])("parses the amount %j as %d", (raw, expected) => {
    expect(toNumber(raw, { currency: true })).toBe(expected);
  });

  it.each(["2,50", "250000,50", "25,0000", ",250", "250,"])(
    "rejects the badly formatted amount %j",
    (raw) => {
      expect(toNumber(raw, { currency: true })).toBeNaN();
    },
  );

  it("treats a lone $ as a missing amount", () => {
    expect(toNumber(" $ ", { currency: true })).toBeUndefined();
  });

  it("does not accept a $ or commas outside the amount field", () => {
    expect(toNumber("$12")).toBeNaN();
    expect(toNumber("1,000")).toBeNaN();
  });
});

describe("validate", () => {
  it("returns the parsed input when everything is valid", () => {
    expect(validate({ ...valid, loanAmount: "$250,000" })).toEqual({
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

  it.each(["abc", "1e3", "0x10", "Infinity", "2,50", "250000,50"])(
    "says the amount %j must be a number",
    (loanAmount) => {
      expect(validate({ ...valid, loanAmount }).errors).toEqual({
        loanAmount: "Loan amount must be a number",
      });
    },
  );

  it("says a non-numeric term must be a number", () => {
    expect(validate({ ...valid, loanTermInMonths: "ten" }).errors).toEqual({
      loanTermInMonths: "Loan term must be a number",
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
