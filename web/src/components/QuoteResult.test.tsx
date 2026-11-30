import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { QuoteResult } from "./QuoteResult";

const QUOTE = { quoteId: "q_123abc", commissionRate: 0.02, totalCommission: 5000 };

describe("QuoteResult", () => {
  it("shows nothing but an empty live region without a quote", () => {
    render(<QuoteResult quote={null} />);

    expect(screen.queryByRole("region", { name: "Your quote" })).not.toBeInTheDocument();
  });

  it("copies the quote ID", async () => {
    const user = userEvent.setup();
    render(<QuoteResult quote={QUOTE} />);
    const result = screen.getByRole("region", { name: "Your quote" });

    const copy = within(result).getByRole("button", { name: "Copy quote ID" });
    await user.click(copy);

    expect(await navigator.clipboard.readText()).toBe("q_123abc");
    expect(copy).toHaveTextContent("Copied");
  });
});
