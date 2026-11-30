import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { Diagnostics } from "./Diagnostics";

describe("Diagnostics", () => {
  it("shows the reference with a working copy button, and the vendor attempts", async () => {
    const user = userEvent.setup();
    render(<Diagnostics requestId="req-77" attempts={2} />);

    const details = screen.getByTestId("diagnostics");
    expect(details).toHaveTextContent("Request details:");
    expect(details).toHaveTextContent("Reference: req-77");
    expect(details).toHaveTextContent("Vendor attempts: 2");

    await user.click(screen.getByRole("button", { name: "Copy reference ID" }));
    expect(await navigator.clipboard.readText()).toBe("req-77");
  });

  it("says so when there is no reference or attempt count", () => {
    render(<Diagnostics requestId={undefined} attempts={undefined} />);

    expect(screen.getByTestId("diagnostics")).toHaveTextContent("Reference: none returned");
    expect(screen.getByTestId("diagnostics")).toHaveTextContent("Vendor attempts: not reported");
    expect(screen.queryByRole("button", { name: "Copy reference ID" })).not.toBeInTheDocument();
  });
});
