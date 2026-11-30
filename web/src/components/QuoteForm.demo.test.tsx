import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { QuoteForm } from "./QuoteForm";

// The demo-only props, exercised through the real quote-client with a fake fetch.

const QUOTE = { quoteId: "q_123abc", commissionRate: 0.02, totalCommission: 5000 };
const VALID = { loanAmount: "250000", loanTermInMonths: "360", riskBand: "MEDIUM" };

function json(status: number, body: unknown, headers: Record<string, string> = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...headers },
  });
}

function fakeFetch(response: () => Response) {
  return vi.fn<typeof fetch>(async () => response());
}

function sentRequest(fetchImpl: ReturnType<typeof fakeFetch>) {
  const [url, init] = fetchImpl.mock.calls[0];
  return { url, headers: new Headers(init?.headers), body: JSON.parse(init?.body as string) };
}

describe("QuoteForm demo props", () => {
  it("starts from initialValues", () => {
    render(<QuoteForm initialValues={VALID} />);

    expect(screen.getByLabelText("Loan amount")).toHaveValue("250000");
    expect(screen.getByLabelText("Loan term (months)")).toHaveValue("360");
    expect(screen.getByLabelText("Risk band")).toHaveValue("MEDIUM");
  });

  it("sends the scenario header through fetchImpl", async () => {
    const fetchImpl = fakeFetch(() => json(200, QUOTE));
    const user = userEvent.setup();
    render(<QuoteForm scenario="slow" fetchImpl={fetchImpl} initialValues={VALID} />);

    await user.click(screen.getByRole("button", { name: "Generate Quote" }));

    expect(await screen.findByText("$5,000.00")).toBeInTheDocument();
    const { url, headers, body } = sentRequest(fetchImpl);
    expect(url).toBe("/api/quotes");
    expect(headers.get("x-mock-scenario")).toBe("slow");
    expect(body).toEqual({ loanAmount: 250000, loanTermInMonths: 360, riskBand: "MEDIUM" });
  });

  it("sends no scenario header without a scenario", async () => {
    const fetchImpl = fakeFetch(() => json(200, QUOTE));
    const user = userEvent.setup();
    render(<QuoteForm fetchImpl={fetchImpl} initialValues={VALID} />);

    await user.click(screen.getByRole("button", { name: "Generate Quote" }));

    await screen.findByText("$5,000.00");
    expect(sentRequest(fetchImpl).headers.has("x-mock-scenario")).toBe(false);
  });

  it("with skipClientValidation, sends what was typed and shows the server's field errors", async () => {
    const fetchImpl = fakeFetch(() =>
      json(
        400,
        {
          error: {
            code: "INVALID_INPUT",
            message: "Some loan details are invalid. Please correct them and try again.",
            requestId: "req-400",
            fieldErrors: {
              loanAmount: ["Loan amount must be greater than 0"],
              loanTermInMonths: ["Loan term can be at most 480 months"],
            },
          },
        },
        { "x-request-id": "req-400" },
      ),
    );
    const user = userEvent.setup();
    render(
      <QuoteForm
        skipClientValidation
        fetchImpl={fetchImpl}
        initialValues={{ loanAmount: "-5", loanTermInMonths: "481", riskBand: "LOW" }}
        showDiagnostics
      />,
    );

    await user.click(screen.getByRole("button", { name: "Generate Quote" }));

    expect(await screen.findByText("Loan amount must be greater than 0")).toBeInTheDocument();
    expect(screen.getByText("Loan term can be at most 480 months")).toBeInTheDocument();
    expect(screen.getByLabelText("Loan amount")).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByLabelText("Loan amount")).toHaveFocus();
    expect(sentRequest(fetchImpl).body).toEqual({ loanAmount: -5, loanTermInMonths: 481, riskBand: "LOW" });
    expect(screen.getByTestId("diagnostics")).toHaveTextContent("req-400");
  });

  it("with skipClientValidation, keeps unparseable text as a string and leaves blanks out", async () => {
    const fetchImpl = fakeFetch(() => json(400, { error: { message: "Invalid", fieldErrors: {} } }));
    const user = userEvent.setup();
    render(
      <QuoteForm skipClientValidation fetchImpl={fetchImpl} initialValues={{ loanAmount: "abc", loanTermInMonths: "" }} />,
    );

    await user.click(screen.getByRole("button", { name: "Generate Quote" }));

    await screen.findByRole("alert");
    expect(sentRequest(fetchImpl).body).toEqual({ loanAmount: "abc" });
  });

  it("shows diagnostics with the reference and vendor attempts", async () => {
    const fetchImpl = fakeFetch(() =>
      json(200, QUOTE, { "x-request-id": "req-77", "x-vendor-attempts": "2" }),
    );
    const user = userEvent.setup();
    render(<QuoteForm scenario="flaky-once" fetchImpl={fetchImpl} initialValues={VALID} showDiagnostics />);

    expect(screen.queryByTestId("diagnostics")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Generate Quote" }));

    const diagnostics = await screen.findByTestId("diagnostics");
    expect(diagnostics).toHaveTextContent("Request details:");
    expect(diagnostics).toHaveTextContent("req-77");
    expect(diagnostics).toHaveTextContent("Vendor attempts: 2");
  });

  it("shows diagnostics under an error too", async () => {
    const fetchImpl = fakeFetch(() =>
      json(
        502,
        { error: { code: "VENDOR_UNAVAILABLE", message: "Unavailable.", requestId: "req-5" } },
        { "x-vendor-attempts": "2" },
      ),
    );
    const user = userEvent.setup();
    render(<QuoteForm fetchImpl={fetchImpl} initialValues={VALID} showDiagnostics />);

    await user.click(screen.getByRole("button", { name: "Generate Quote" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("Unavailable.");
    expect(screen.getByTestId("diagnostics")).toHaveTextContent("Vendor attempts: 2");
  });

  it("hides diagnostics unless asked", async () => {
    const fetchImpl = fakeFetch(() => json(200, QUOTE, { "x-vendor-attempts": "1" }));
    const user = userEvent.setup();
    render(<QuoteForm fetchImpl={fetchImpl} initialValues={VALID} />);

    await user.click(screen.getByRole("button", { name: "Generate Quote" }));

    await screen.findByText("$5,000.00");
    expect(screen.queryByTestId("diagnostics")).not.toBeInTheDocument();
  });
});
