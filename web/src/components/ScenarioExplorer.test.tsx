import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MESSAGES } from "@/lib/messages";
import { DEFAULT_SCENARIO_ID, findScenario, SCENARIO_CATALOGUE } from "./scenario-catalogue";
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
  it("renders every catalogue entry as a compact chip radio named by its full label", () => {
    setup();

    const group = screen.getByRole("group", { name: "Scenario" });
    expect(within(group).getAllByRole("radio")).toHaveLength(SCENARIO_CATALOGUE.length);
    for (const entry of SCENARIO_CATALOGUE) {
      const radio = within(group).getByRole("radio", { name: entry.label });
      expect(radio.closest("label")).toHaveTextContent(entry.chip);
    }
  });

  it("selects the default scenario, or the one asked for", () => {
    setup("timeout");

    expect(screen.getByRole("radio", { name: "Vendor times out" })).toBeChecked();
    expect(screen.getByTestId("expected-outcome")).toHaveTextContent(/^504/);
  });

  it("falls back to the default for an unknown id", () => {
    setup("nope");

    expect(screen.getByRole("radio", { name: "Success: Medium risk" })).toBeChecked();
  });

  describe("on first render", () => {
    it.each([undefined, "unavailable", "client-validation"])(
      "shows the prefilled form idle and sends nothing (initial id %s)",
      (id) => {
        const fetchMock = stubQuoteFetch();
        const { panel } = setup(id);
        const entry = findScenario(id ?? DEFAULT_SCENARIO_ID)!;

        expect(within(panel).getByLabelText("Loan amount")).toHaveValue(entry.initialValues.loanAmount);
        expect(within(panel).getByRole("button", { name: "Generate Quote" })).toBeEnabled();
        expect(within(panel).getByText("Your quote will appear here.")).toBeInTheDocument();
        expect(within(panel).queryByRole("alert")).not.toBeInTheDocument();
        expect(screen.queryByTestId("diagnostics")).not.toBeInTheDocument();
        expect(fetchMock).not.toHaveBeenCalled();
      },
    );

    it("still lets the user submit by hand", async () => {
      const fetchMock = stubQuoteFetch();
      const { user, panel } = setup("success-high");

      await user.click(within(panel).getByRole("button", { name: "Generate Quote" }));

      expect(await within(panel).findByText("$5,000.00")).toBeInTheDocument();
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });
  });

  describe("page structure", () => {
    it("puts the scenario's prose and request details below the form, not in it", async () => {
      stubQuoteFetch();
      const { user, panel, chip } = setup();
      await user.click(chip("Success: High risk"));
      const form = panel.querySelector("form")!;
      const title = within(panel).getByTestId("scenario-title");
      const diagnostics = await within(panel).findByTestId("diagnostics");

      expect(title.tagName).toBe("H2");
      for (const element of [title, screen.getByTestId("expected-outcome"), diagnostics]) {
        expect(form.compareDocumentPosition(element) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      }
      // Nothing from the details inside the form's own area.
      const formArea = form.parentElement!.parentElement!;
      expect(within(formArea).queryByText("What happens")).not.toBeInTheDocument();
      expect(within(formArea).queryByText("Expected outcome")).not.toBeInTheDocument();
      expect(within(formArea).queryByTestId("diagnostics")).not.toBeInTheDocument();
      expect(within(formArea).queryByTestId("scenario-title")).not.toBeInTheDocument();
    });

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

    it("sends the scenario header and shows the error with request details below", async () => {
      const fetchMock = vi.fn<typeof fetch>(async () =>
        json(
          502,
          { error: { code: "VENDOR_UNAVAILABLE", message: MESSAGES.unavailable, requestId: "r-1" } },
          { "x-vendor-attempts": "2", "x-request-id": "r-1" },
        ),
      );
      vi.stubGlobal("fetch", fetchMock);
      const { user, panel, chip } = setup();

      await user.click(chip("Vendor unavailable"));

      expect(await within(panel).findByRole("alert")).toHaveTextContent(MESSAGES.unavailable);
      expect(within(panel).getByTestId("diagnostics")).toHaveTextContent("Vendor attempts: 2");
      expect(new Headers(fetchMock.mock.calls[0][1]?.headers).get("x-mock-scenario")).toBe("unavailable");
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

    it("client-validation shows the field errors and sends nothing", async () => {
      const fetchMock = vi.fn();
      vi.stubGlobal("fetch", fetchMock);
      const { user, panel, chip } = setup();

      await user.click(chip("Invalid input caught in the browser"));

      expect(within(panel).getByText("Loan amount must be greater than 0")).toBeInTheDocument();
      expect(within(panel).getByText("Loan term can be at most 480 months")).toBeInTheDocument();
      expect(within(panel).getByText("Select a risk band")).toBeInTheDocument();
      expect(within(panel).queryByTestId("diagnostics")).not.toBeInTheDocument();
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it("server-validation sends the invalid values as typed", async () => {
      const fetchMock = vi.fn<typeof fetch>(async () =>
        json(
          400,
          {
            error: {
              code: "INVALID_INPUT",
              message: "Invalid.",
              requestId: "r-400",
              fieldErrors: { loanAmount: ["Loan amount can be at most $10,000,000"] },
            },
          },
          { "x-request-id": "r-400" },
        ),
      );
      vi.stubGlobal("fetch", fetchMock);
      const { user, panel, chip } = setup();
      const entry = SCENARIO_CATALOGUE.find((e) => e.kind === "server-validation")!;

      await user.click(chip(entry.label));

      expect(await within(panel).findByText("Loan amount can be at most $10,000,000")).toBeInTheDocument();
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(within(panel).getByTestId("diagnostics")).toHaveTextContent("Reference: r-400");
    });

    it.each(SCENARIO_CATALOGUE.filter((entry) => entry.kind === "browser-simulated").map((e) => [e.id, e]))(
      "browser-simulated %s runs without calling the network",
      async (_id, entry) => {
        const fetchMock = vi.fn();
        vi.stubGlobal("fetch", fetchMock);
        const { user, panel, chip } = setup();

        await user.click(chip(entry.label));

        expect(within(panel).getByRole("button", { name: "Generating…" })).toBeDisabled();
        expect(await within(panel).findByRole("alert")).toHaveTextContent(entry.expectedMessage!);
        expect(within(panel).getByTestId("diagnostics")).toBeInTheDocument();
        expect(fetchMock).not.toHaveBeenCalled();
      },
    );

    it("copies the reference from the request details", async () => {
      stubQuoteFetch();
      const { user, panel, chip } = setup();

      await user.click(chip("Success: High risk"));
      const diagnostics = await within(panel).findByTestId("diagnostics");
      await user.click(within(diagnostics).getByRole("button", { name: "Copy reference ID" }));

      expect(await navigator.clipboard.readText()).toBe("r-1");
    });
  });
});
