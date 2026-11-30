import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import Home from "./page";

describe("Home page", () => {
  it("renders the heading, intro and quote form", () => {
    render(<Home />);
    expect(
      screen.getByRole("heading", { level: 1, name: "Commission Quote" }),
    ).toBeInTheDocument();
    expect(
      screen.getByText("Enter the loan details to generate a commission quote."),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Generate Quote" })).toBeInTheDocument();
  });
});
