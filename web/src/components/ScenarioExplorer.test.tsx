import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MESSAGES } from "@/lib/messages";
import { SCENARIO_CATALOGUE } from "./scenario-catalogue";
import { ScenarioExplorer } from "./ScenarioExplorer";

afterEach(() => {
  vi.unstubAllGlobals();
});

function setup(initialScenarioId?: string) {
  const user = userEvent.setup();
  render(<ScenarioExplorer initialScenarioId={initialScenarioId} />);
  const panel = screen.getByRole("region", { name: "Selected scenario" });
  return { user, panel };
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

  it("resets the form with the selected scenario's initial values", async () => {
    const { user, panel } = setup();
    const amount = within(panel).getByLabelText("Loan amount");

    await user.clear(amount);
    await user.type(amount, "999");
    await user.click(screen.getByRole("radio", { name: "Invalid input caught in the browser" }));

    expect(within(panel).getByRole("heading", { name: "Invalid input caught in the browser" })).toBeInTheDocument();
    expect(within(panel).getByLabelText("Loan amount")).toHaveValue("0");
    expect(within(panel).getByLabelText("Loan term (months)")).toHaveValue("481");
    expect(within(panel).getByLabelText("Risk band")).toHaveValue("");

    await user.click(screen.getByRole("radio", { name: "Success: High risk" }));
    expect(within(panel).getByLabelText("Loan amount")).toHaveValue("250000");
    expect(within(panel).getByLabelText("Risk band")).toHaveValue("HIGH");
    expect(window.location.search).toBe("?scenario=success-high");
  });

  it("client-validation shows the field errors and sends nothing", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const { user, panel } = setup("client-validation");

    await user.click(within(panel).getByRole("button", { name: "Generate Quote" }));

    expect(within(panel).getByText("Loan amount must be greater than 0")).toBeInTheDocument();
    expect(within(panel).getByText("Loan term can be at most 480 months")).toBeInTheDocument();
    expect(within(panel).getByText("Select a risk band")).toBeInTheDocument();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("vendor scenarios send their header to the real route", async () => {
    const fetchMock = vi.fn<typeof fetch>(
      async () =>
        new Response(
          JSON.stringify({ error: { code: "VENDOR_UNAVAILABLE", message: MESSAGES.unavailable, requestId: "r-1" } }),
          { status: 502, headers: { "Content-Type": "application/json", "x-vendor-attempts": "2" } },
        ),
    );
    vi.stubGlobal("fetch", fetchMock);
    const { user, panel } = setup("unavailable");

    await user.click(within(panel).getByRole("button", { name: "Generate Quote" }));

    expect(await within(panel).findByRole("alert")).toHaveTextContent(MESSAGES.unavailable);
    expect(within(panel).getByTestId("diagnostics")).toHaveTextContent("Vendor attempts: 2");
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe("/api/quotes");
    expect(new Headers(init?.headers).get("x-mock-scenario")).toBe("unavailable");
  });

  it.each(SCENARIO_CATALOGUE.filter((entry) => entry.kind === "browser-simulated").map((e) => [e.id, e]))(
    "browser-simulated %s shows the expected message without calling the network",
    async (id, entry) => {
      const fetchMock = vi.fn();
      vi.stubGlobal("fetch", fetchMock);
      const { user, panel } = setup(id);

      await user.click(within(panel).getByRole("button", { name: "Generate Quote" }));

      expect(within(panel).getByRole("button", { name: "Generating…" })).toBeDisabled();
      expect(await within(panel).findByRole("alert")).toHaveTextContent(entry.expectedMessage!);
      expect(within(panel).getByTestId("diagnostics")).toBeInTheDocument();
      expect(fetchMock).not.toHaveBeenCalled();
    },
  );
});
