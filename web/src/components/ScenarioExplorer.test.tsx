import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { findScenario } from "./scenario-catalogue";
import { ScenarioExplorer } from "./ScenarioExplorer";

afterEach(() => {
  vi.unstubAllGlobals();
});

const QUOTE = { quoteId: "q_123abc", commissionRate: 0.02, totalCommission: 5000 };

function json(status: number, body: unknown, headers: Record<string, string> = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", ...headers },
  });
}

/** A fetch that succeeds with a quote, numbering its request ids r-1, r-2, ... */
function stubQuoteFetch() {
  let count = 0;
  const fetchMock = vi.fn<typeof fetch>(async () => {
    count += 1;
    return json(200, QUOTE, { "x-request-id": `r-${count}`, "x-vendor-attempts": "1" });
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

function sent(fetchMock: ReturnType<typeof stubQuoteFetch>, call = 0) {
  const [url, init] = fetchMock.mock.calls[call];
  return { url, headers: new Headers(init?.headers), body: JSON.parse(init?.body as string) };
}

function setup(initialScenarioId?: string) {
  const user = userEvent.setup();
  render(<ScenarioExplorer initialScenarioId={initialScenarioId} />);
  const panel = screen.getByRole("region", { name: "Selected scenario" });
  const chip = (label: string) => screen.getByRole("radio", { name: label });
  return { user, panel, chip };
}

describe("ScenarioExplorer", () => {
  describe("on first render", () => {
    it("shows a deep-linked scenario's prefilled form idle and sends nothing", () => {
      const fetchMock = stubQuoteFetch();
      const { panel } = setup("unavailable");
      const entry = findScenario("unavailable")!;

      expect(within(panel).getByLabelText("Loan amount")).toHaveValue(entry.initialValues.loanAmount);
      expect(within(panel).getByRole("button", { name: "Generate Quote" })).toBeEnabled();
      expect(within(panel).getByText("Your quote will appear here.")).toBeInTheDocument();
      expect(within(panel).queryByRole("alert")).not.toBeInTheDocument();
      expect(screen.queryByTestId("diagnostics")).not.toBeInTheDocument();
      expect(fetchMock).not.toHaveBeenCalled();
    });
  });

  describe("details card", () => {
    it("shows the selected scenario's prose and updates it when another chip is pressed", async () => {
      stubQuoteFetch();
      const { user, panel, chip } = setup("success-medium");
      const first = findScenario("success-medium")!;
      const second = findScenario("rejected")!;

      expect(within(panel).getByTestId("scenario-title")).toHaveTextContent(first.label);
      expect(within(panel).getByText("What happens")).toBeInTheDocument();
      expect(within(panel).getByText(first.description)).toBeInTheDocument();
      expect(within(panel).getByTestId("expected-outcome")).toHaveTextContent(first.expected);

      await user.click(chip(second.label));

      expect(within(panel).getByTestId("scenario-title")).toHaveTextContent(second.label);
      expect(within(panel).getByText(second.description)).toBeInTheDocument();
      expect(within(panel).getByTestId("expected-outcome")).toHaveTextContent(second.expected);
      expect(within(panel).queryByText(first.description)).not.toBeInTheDocument();
    });
  });

  describe("pressing a chip", () => {
    it("fills the form with the scenario's values and submits it straight away", async () => {
      const fetchMock = stubQuoteFetch();
      const { user, panel, chip } = setup();

      await user.click(chip("Success: High risk"));

      expect(await within(panel).findByText("$5,000.00")).toBeInTheDocument();
      expect(fetchMock).toHaveBeenCalledTimes(1);
      const { url, headers, body } = sent(fetchMock);
      expect(url).toBe("/api/quotes");
      expect(headers.has("x-mock-scenario")).toBe(false);
      expect(body).toEqual({ loanAmount: 250000, loanTermInMonths: 360, riskBand: "HIGH" });
      expect(within(panel).getByLabelText("Risk band")).toHaveValue("HIGH");
      expect(window.location.search).toBe("?scenario=success-high");
    });

    it("pressing the selected chip runs it again, and onChange alone handles a different chip", async () => {
      const fetchMock = stubQuoteFetch();
      const { user, panel, chip } = setup("success-medium");

      await user.click(chip("Success: Medium risk")); // already selected: only onClick fires
      await within(panel).findByText("$5,000.00");
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(await within(panel).findByTestId("diagnostics")).toHaveTextContent("Reference: r-1");

      await user.click(chip("Success: Medium risk"));
      await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
      expect(await within(panel).findByTestId("diagnostics")).toHaveTextContent("Reference: r-2");

      await user.click(chip("Success: High risk")); // a different chip: one run, not two
      await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(3));
      expect(await within(panel).findByTestId("diagnostics")).toHaveTextContent("Reference: r-3");
      expect(fetchMock).toHaveBeenCalledTimes(3);
    });

    it("clears the previous run's request details while the next one is in flight", async () => {
      stubQuoteFetch();
      const { user, panel, chip } = setup();
      await user.click(chip("Success: Medium risk"));
      await within(panel).findByTestId("diagnostics");

      vi.stubGlobal("fetch", vi.fn(() => new Promise<Response>(() => {})));
      await user.click(chip("Success: High risk"));

      expect(within(panel).getByRole("button", { name: "Generating…" })).toBeDisabled();
      expect(within(panel).queryByTestId("diagnostics")).not.toBeInTheDocument();
      expect(within(panel).queryByText("$5,000.00")).not.toBeInTheDocument();
    });

    it("resets what the user typed to the scenario's initial values", async () => {
      stubQuoteFetch();
      const { user, panel, chip } = setup();
      const amount = within(panel).getByLabelText("Loan amount");

      await user.clear(amount);
      await user.type(amount, "999");
      await user.click(chip("Invalid input caught in the browser"));

      expect(within(panel).getByTestId("scenario-title")).toHaveTextContent("Invalid input caught in the browser");
      expect(within(panel).getByLabelText("Loan amount")).toHaveValue("0");
      expect(within(panel).getByLabelText("Loan term (months)")).toHaveValue("481");
      expect(within(panel).getByLabelText("Risk band")).toHaveValue("");

      await user.click(chip("Success: High risk"));
      expect(within(panel).getByLabelText("Loan amount")).toHaveValue("250000");
      expect(within(panel).getByLabelText("Risk band")).toHaveValue("HIGH");
      expect(window.location.search).toBe("?scenario=success-high");
    });
  });
});
