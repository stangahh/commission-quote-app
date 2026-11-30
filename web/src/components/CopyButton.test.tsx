import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CopyButton } from "./CopyButton";

afterEach(() => {
  vi.useRealTimers();
});

describe("CopyButton", () => {
  it("copies the text, says so, and goes back to Copy", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    render(<CopyButton text="q-123" label="quote ID" />);

    const button = screen.getByRole("button", { name: "Copy quote ID" });
    expect(button).toHaveTextContent("Copy");

    await user.click(button);

    expect(await navigator.clipboard.readText()).toBe("q-123");
    expect(button).toHaveTextContent("Copied");
    expect(screen.getByRole("status")).toHaveTextContent("quote ID copied");

    act(() => {
      vi.advanceTimersByTime(2000);
    });
    expect(button).toHaveTextContent("Copy");
    expect(screen.getByRole("status")).toBeEmptyDOMElement();
  });

  it("says so when the clipboard isn't available", async () => {
    const user = userEvent.setup();
    render(<CopyButton text="q-123" label="reference" />);
    vi.spyOn(navigator.clipboard, "writeText").mockRejectedValue(new Error("denied"));

    await user.click(screen.getByRole("button", { name: "Copy reference" }));

    expect(screen.getByRole("button", { name: "Copy reference" })).toHaveTextContent("Couldn't copy");
    expect(screen.getByRole("status")).toHaveTextContent("Couldn't copy reference");
  });
});
