import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { RequestDiagnostics } from "@/lib/quote-client";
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
    const onDiagnostics = vi.fn();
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
        onDiagnostics={onDiagnostics}
      />,
    );

    await user.click(screen.getByRole("button", { name: "Generate Quote" }));

    expect(await screen.findByText("Loan amount must be greater than 0")).toBeInTheDocument();
    expect(screen.getByText("Loan term can be at most 480 months")).toBeInTheDocument();
    expect(screen.getByLabelText("Loan amount")).toHaveAttribute("aria-invalid", "true");
    expect(screen.getByLabelText("Loan amount")).toHaveFocus();
    expect(sentRequest(fetchImpl).body).toEqual({ loanAmount: -5, loanTermInMonths: 481, riskBand: "LOW" });
    expect(onDiagnostics).toHaveBeenLastCalledWith({ requestId: "req-400", attempts: undefined });
  });

  it("with skipClientValidation, sends parsed numbers and leaves blanks out", async () => {
    const fetchImpl = fakeFetch(() => json(400, { error: { message: "Invalid", fieldErrors: {} } }));
    const user = userEvent.setup();
    render(
      <QuoteForm skipClientValidation fetchImpl={fetchImpl} initialValues={{ loanAmount: "250000", loanTermInMonths: "" }} />,
    );

    await user.click(screen.getByRole("button", { name: "Generate Quote" }));

    await screen.findByRole("alert");
    expect(sentRequest(fetchImpl).body).toEqual({ loanAmount: 250000 });
  });

  it("reports diagnostics: null when a request starts, then the reference and vendor attempts", async () => {
    const fetchImpl = fakeFetch(() => json(200, QUOTE, { "x-request-id": "req-77", "x-vendor-attempts": "2" }));
    const onDiagnostics = vi.fn<(d: RequestDiagnostics | null) => void>();
    const user = userEvent.setup();
    render(<QuoteForm scenario="flaky-once" fetchImpl={fetchImpl} initialValues={VALID} onDiagnostics={onDiagnostics} />);

    expect(onDiagnostics).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Generate Quote" }));

    await screen.findByText("$5,000.00");
    expect(onDiagnostics.mock.calls).toEqual([[null], [{ requestId: "req-77", attempts: 2 }]]);
  });

  it("reports diagnostics for a failed request too", async () => {
    const fetchImpl = fakeFetch(() =>
      json(
        502,
        { error: { code: "VENDOR_UNAVAILABLE", message: "Unavailable.", requestId: "req-5" } },
        { "x-vendor-attempts": "2" },
      ),
    );
    const onDiagnostics = vi.fn();
    const user = userEvent.setup();
    render(<QuoteForm fetchImpl={fetchImpl} initialValues={VALID} onDiagnostics={onDiagnostics} />);

    await user.click(screen.getByRole("button", { name: "Generate Quote" }));

    expect(await screen.findByRole("alert")).toHaveTextContent("Unavailable.");
    expect(onDiagnostics.mock.calls).toEqual([[null], [{ requestId: "req-5", attempts: 2 }]]);
  });

  it("reports nothing when client validation stops the submit", async () => {
    const onDiagnostics = vi.fn();
    const fetchImpl = fakeFetch(() => json(200, QUOTE));
    const user = userEvent.setup();
    render(<QuoteForm fetchImpl={fetchImpl} onDiagnostics={onDiagnostics} />);

    await user.click(screen.getByRole("button", { name: "Generate Quote" }));

    expect(onDiagnostics).not.toHaveBeenCalled();
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("copies the reference from the error alert", async () => {
    const fetchImpl = fakeFetch(() =>
      json(502, { error: { code: "VENDOR_UNAVAILABLE", message: "Unavailable.", requestId: "req-copy-5" } }),
    );
    const user = userEvent.setup();
    render(<QuoteForm fetchImpl={fetchImpl} initialValues={VALID} />);

    await user.click(screen.getByRole("button", { name: "Generate Quote" }));
    const alert = await screen.findByRole("alert");
    await user.click(within(alert).getByRole("button", { name: "Copy reference ID" }));

    expect(await navigator.clipboard.readText()).toBe("req-copy-5");
    expect(within(alert).getByRole("button", { name: "Copy reference ID" })).toHaveTextContent("Copied");
  });
});

describe("QuoteForm autoSubmit", () => {
  it("submits once on mount with the initial values", async () => {
    const fetchImpl = fakeFetch(() => json(200, QUOTE));
    render(<QuoteForm autoSubmit scenario="slow" fetchImpl={fetchImpl} initialValues={VALID} />);

    expect(await screen.findByText("$5,000.00")).toBeInTheDocument();
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const { headers, body } = sentRequest(fetchImpl);
    expect(headers.get("x-mock-scenario")).toBe("slow");
    expect(body).toEqual({ loanAmount: 250000, loanTermInMonths: 360, riskBand: "MEDIUM" });
  });

  it("shows the loading state while the auto-submitted request is in flight", async () => {
    let release!: () => void;
    const fetchImpl = vi.fn<typeof fetch>(
      () => new Promise((resolve) => (release = () => resolve(json(200, QUOTE)))),
    );
    render(<QuoteForm autoSubmit fetchImpl={fetchImpl} initialValues={VALID} />);

    expect(screen.getByRole("button", { name: "Generating…" })).toBeDisabled();
    expect(screen.getByText("Generating your quote…")).toBeInTheDocument();
    release();
    expect(await screen.findByText("$5,000.00")).toBeInTheDocument();
  });

  it("runs client validation, so invalid initial values show errors and send nothing", () => {
    const fetchImpl = fakeFetch(() => json(200, QUOTE));
    render(<QuoteForm autoSubmit fetchImpl={fetchImpl} />);

    expect(screen.getByText("Select a risk band")).toBeInTheDocument();
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("does not submit without autoSubmit", () => {
    const fetchImpl = fakeFetch(() => json(200, QUOTE));
    render(<QuoteForm fetchImpl={fetchImpl} initialValues={VALID} />);

    expect(fetchImpl).not.toHaveBeenCalled();
    expect(screen.getByText("Your quote will appear here.")).toBeInTheDocument();
  });
});
