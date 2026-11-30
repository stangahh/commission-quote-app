import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { FetchQuoteResult } from "@/lib/quote-client";
import { fetchQuote } from "@/lib/quote-client";
import { QuoteForm } from "./QuoteForm";

vi.mock("@/lib/quote-client", () => ({ fetchQuote: vi.fn(), fetchQuoteRaw: vi.fn() }));

const mockFetchQuote = vi.mocked(fetchQuote);

const QUOTE = { quoteId: "q_123abc", commissionRate: 0.0275, totalCommission: 6875 };
const VALID_INPUT = { loanAmount: 250000, loanTermInMonths: 360, riskBand: "MEDIUM" };

function setup() {
  const user = userEvent.setup();
  render(<QuoteForm />);
  const amount = screen.getByLabelText("Loan amount");
  const term = screen.getByLabelText("Loan term (months)");
  const risk = screen.getByLabelText("Risk band");
  const submit = screen.getByRole("button", { name: "Generate Quote" });

  async function fill({ loanAmount = "250000", loanTermInMonths = "360", riskBand = "MEDIUM" } = {}) {
    await user.clear(amount);
    if (loanAmount) await user.type(amount, loanAmount);
    await user.clear(term);
    if (loanTermInMonths) await user.type(term, loanTermInMonths);
    await user.selectOptions(risk, riskBand);
  }

  return { user, amount, term, risk, submit, fill };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => (resolve = r));
  return { promise, resolve };
}

beforeEach(() => {
  mockFetchQuote.mockReset();
});

describe("QuoteForm", () => {
  it("fills the term with a year preset and marks it pressed", async () => {
    const { user, term } = setup();
    const presets = screen.getByRole("group", { name: "Loan term presets" });

    await user.click(within(presets).getByRole("button", { name: "25 yrs" }));

    expect(term).toHaveValue("300");
    expect(within(presets).getByRole("button", { name: "25 yrs" })).toHaveAttribute("aria-pressed", "true");
    expect(within(presets).getByRole("button", { name: "30 yrs" })).toHaveAttribute("aria-pressed", "false");

    await user.clear(term);
    await user.type(term, "120");
    expect(within(presets).getByRole("button", { name: "10 yrs" })).toHaveAttribute("aria-pressed", "true");
  });

  it("clears a term error when a preset is chosen, and submits the preset months", async () => {
    mockFetchQuote.mockResolvedValue({ ok: true, quote: QUOTE });
    const { user, amount, risk, submit } = setup();
    await user.type(amount, "250000");
    await user.selectOptions(risk, "MEDIUM");
    await user.click(submit);
    expect(screen.getByText("Enter a loan term")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "30 yrs" }));
    expect(screen.queryByText("Enter a loan term")).not.toBeInTheDocument();

    await user.click(submit);
    await waitFor(() => expect(mockFetchQuote).toHaveBeenCalledTimes(1));
    expect(mockFetchQuote.mock.calls[0][0]).toEqual(VALID_INPUT);
  });

  it("shows every required error, focuses the first field and does not submit when empty", async () => {
    const { user, amount, term, risk, submit } = setup();

    await user.click(submit);

    expect(screen.getByText("Enter a loan amount")).toBeInTheDocument();
    expect(screen.getByText("Enter a loan term")).toBeInTheDocument();
    expect(screen.getByText("Select a risk band")).toBeInTheDocument();
    expect(amount).toHaveFocus();
    expect(amount).toHaveAttribute("aria-invalid", "true");
    expect(amount).toHaveAccessibleDescription(expect.stringContaining("Enter a loan amount"));
    expect(term).toHaveAttribute("aria-invalid", "true");
    expect(risk).toHaveAttribute("aria-invalid", "true");
    expect(mockFetchQuote).not.toHaveBeenCalled();
  });

  it.each([
    ["abc", "abc", "", ""],
    ["-5", "ten", "5", ""],
    ["$250,000.505", "12.5", "250000.50", "125"],
    ["1e3", "36-0", "13", "360"],
  ])("only accepts numbers: amount %j and term %j become %j and %j", async (typedAmount, typedTerm, amountValue, termValue) => {
    const { amount, term, fill } = setup();

    await fill({ loanAmount: typedAmount, loanTermInMonths: typedTerm });

    expect(amount).toHaveValue(amountValue);
    expect(term).toHaveValue(termValue);
  });

  it.each([
    ["0", "360", "Loan amount must be greater than 0"],
    ["20000000", "360", "Loan amount can be at most $10,000,000"],
    ["250000", "0", "Loan term must be at least 1 month"],
    ["250000", "481", "Loan term can be at most 480 months"],
  ])("amount %j with term %j shows %j", async (loanAmount, loanTermInMonths, message) => {
    const { user, submit, fill } = setup();

    await fill({ loanAmount, loanTermInMonths });
    await user.click(submit);

    expect(screen.getByText(message)).toBeInTheDocument();
    expect(mockFetchQuote).not.toHaveBeenCalled();
  });

  it("does not validate before the first submit", async () => {
    const { user, amount } = setup();

    await user.type(amount, "0");
    await user.tab();

    expect(screen.queryByText("Loan amount must be greater than 0")).not.toBeInTheDocument();
    expect(amount).not.toHaveAttribute("aria-invalid");
  });

  it("revalidates a field showing an error as the user fixes it", async () => {
    const { user, amount, submit, fill } = setup();

    await fill({ loanAmount: "0" });
    await user.click(submit);
    expect(screen.getByText("Loan amount must be greater than 0")).toBeInTheDocument();

    await user.clear(amount);
    expect(screen.getByText("Enter a loan amount")).toBeInTheDocument();

    await user.type(amount, "1000");
    expect(screen.queryByText("Enter a loan amount")).not.toBeInTheDocument();
    expect(amount).not.toHaveAttribute("aria-invalid");
    expect(amount).toHaveAccessibleDescription("In AUD, up to $10,000,000");
  });

  it("strips a pasted currency format like $250,000 down to the number", async () => {
    mockFetchQuote.mockResolvedValue({ ok: true, quote: QUOTE });
    const { user, submit, fill } = setup();

    await fill({ loanAmount: "$250,000" });
    await user.click(submit);

    expect(mockFetchQuote).toHaveBeenCalledWith(VALID_INPUT, expect.objectContaining({ signal: expect.any(AbortSignal) }));
  });

  it("disables the button and ignores further clicks while a request is pending", async () => {
    const pending = deferred<FetchQuoteResult>();
    mockFetchQuote.mockReturnValue(pending.promise);
    const { user, submit, fill } = setup();

    await fill();
    await user.click(submit);

    const busyButton = screen.getByRole("button", { name: "Generating…" });
    expect(busyButton).toBeDisabled();
    expect(busyButton.closest("form")).toHaveAttribute("aria-busy", "true");

    await user.click(busyButton);
    expect(mockFetchQuote).toHaveBeenCalledTimes(1);

    pending.resolve({ ok: true, quote: QUOTE });
    expect(await screen.findByRole("button", { name: "Generate Quote" })).toBeEnabled();
  });

  it("renders the quote with formatted rate and commission", async () => {
    mockFetchQuote.mockResolvedValue({ ok: true, quote: QUOTE });
    const { user, submit, fill } = setup();

    await fill();
    await user.click(submit);

    expect(await screen.findByRole("heading", { name: "Your quote" })).toBeInTheDocument();
    expect(screen.getByText("q_123abc")).toBeInTheDocument();
    expect(screen.getByText("2.75%")).toBeInTheDocument();
    expect(screen.getByText("$6,875.00")).toBeInTheDocument();
  });

  it("shows a request failure and retries with the same input", async () => {
    mockFetchQuote
      .mockResolvedValueOnce({ ok: false, message: "The quote service timed out.", requestId: "req-1" })
      .mockResolvedValueOnce({ ok: true, quote: QUOTE });
    const { user, submit, fill } = setup();

    await fill();
    await user.click(submit);

    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent("The quote service timed out.");
    expect(alert).toHaveTextContent("req-1");

    await user.click(screen.getByRole("button", { name: "Try again" }));

    expect(mockFetchQuote).toHaveBeenCalledTimes(2);
    expect(mockFetchQuote.mock.calls[1][0]).toEqual(VALID_INPUT);
    expect(await screen.findByText("$6,875.00")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("keeps the result but marks it out of date when a field is edited", async () => {
    mockFetchQuote.mockResolvedValue({ ok: true, quote: QUOTE });
    const { user, amount, submit, fill } = setup();

    await fill();
    await user.click(submit);
    await screen.findByText("$6,875.00");
    expect(screen.queryByText(/The details have changed/)).not.toBeInTheDocument();

    await user.type(amount, "0");

    expect(screen.getByText("$6,875.00")).toBeInTheDocument();
    expect(screen.getByText(/The details have changed/)).toBeInTheDocument();

    await user.click(submit);
    await screen.findByText("$6,875.00");
    expect(screen.queryByText(/The details have changed/)).not.toBeInTheDocument();
  });

  it("does not show the old quote when a resubmit fails", async () => {
    mockFetchQuote
      .mockResolvedValueOnce({ ok: true, quote: QUOTE })
      .mockResolvedValueOnce({ ok: false, message: "Service unavailable." });
    const { user, amount, submit, fill } = setup();

    await fill();
    await user.click(submit);
    await screen.findByText("$6,875.00");

    await user.type(amount, "0");
    await user.click(submit);

    expect(await screen.findByRole("alert")).toHaveTextContent("Service unavailable.");
    expect(screen.queryByRole("heading", { name: "Your quote" })).not.toBeInTheDocument();
  });

  it("clears a request error when a field is edited", async () => {
    mockFetchQuote.mockResolvedValue({ ok: false, message: "Service unavailable." });
    const { user, amount, submit, fill } = setup();

    await fill();
    await user.click(submit);
    await screen.findByRole("alert");

    await user.type(amount, "0");

    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("maps server field errors onto the fields", async () => {
    mockFetchQuote.mockResolvedValue({
      ok: false,
      message: "Check the highlighted fields.",
      fieldErrors: { loanTermInMonths: ["Loan term can be at most 480 months"] },
    });
    const { user, term, submit, fill } = setup();

    await fill();
    await user.click(submit);

    expect(await screen.findByText("Loan term can be at most 480 months")).toBeInTheDocument();
    expect(term).toHaveAttribute("aria-invalid", "true");
    expect(term).toHaveFocus();
  });

  it("aborts the in-flight request on unmount", async () => {
    let signal: AbortSignal | undefined;
    mockFetchQuote.mockImplementation((_input, options) => {
      signal = options?.signal;
      return new Promise(() => {});
    });
    const user = userEvent.setup();
    const { unmount } = render(<QuoteForm />);
    await user.type(screen.getByLabelText("Loan amount"), "1000");
    await user.type(screen.getByLabelText("Loan term (months)"), "12");
    await user.selectOptions(screen.getByLabelText("Risk band"), "LOW");
    await user.click(screen.getByRole("button", { name: "Generate Quote" }));

    unmount();

    await waitFor(() => expect(signal?.aborted).toBe(true));
  });
});
