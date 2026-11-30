import { render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import ScenariosPage from "./page";

vi.mock("next/server", () => ({ connection: vi.fn(async () => {}) }));
vi.mock("next/navigation", () => ({
  notFound: vi.fn(() => {
    throw new Error("NEXT_NOT_FOUND");
  }),
}));

afterEach(() => {
  vi.unstubAllEnvs();
});

function props(scenario?: string) {
  return { params: Promise.resolve({}), searchParams: Promise.resolve(scenario ? { scenario } : {}) };
}

describe("Scenarios page", () => {
  it("404s when demo scenarios are disabled", async () => {
    vi.stubEnv("ENABLE_DEMO_SCENARIOS", "");

    await expect(ScenariosPage(props())).rejects.toThrow("NEXT_NOT_FOUND");
  });

  it("renders the explorer, selecting ?scenario=, when enabled", async () => {
    vi.stubEnv("ENABLE_DEMO_SCENARIOS", "true");

    render(await ScenariosPage(props("rejected")));

    expect(screen.getByRole("heading", { level: 1, name: "Scenarios" })).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: "Vendor rejects the request" })).toBeChecked();
  });
});
