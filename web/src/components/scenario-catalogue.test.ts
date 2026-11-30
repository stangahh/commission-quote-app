import { describe, expect, it } from "vitest";
import { GENERIC_ERROR_MESSAGE } from "@/lib/quote-client";
import { VENDOR_SCENARIOS } from "@/lib/scenarios";
import { INTERNAL_ERROR_MESSAGE, vendorError } from "@/server/errors";
import { DEFAULT_SCENARIO_ID, findScenario, MESSAGES, SCENARIO_CATALOGUE } from "./scenario-catalogue";

describe("scenario catalogue", () => {
  it("has unique ids and labels, and includes the default", () => {
    const ids = SCENARIO_CATALOGUE.map((entry) => entry.id);
    const labels = SCENARIO_CATALOGUE.map((entry) => entry.label);
    expect(new Set(ids).size).toBe(ids.length);
    expect(new Set(labels).size).toBe(labels.length);
    expect(findScenario(DEFAULT_SCENARIO_ID)).toBeDefined();
  });

  it("covers every vendor scenario", () => {
    const covered = SCENARIO_CATALOGUE.map((entry) => entry.vendorScenario).filter(Boolean);
    expect([...covered].sort()).toEqual([...VENDOR_SCENARIOS].sort());
  });

  it("only vendor entries send a scenario, and only browser-simulated ones replace fetch", () => {
    for (const entry of SCENARIO_CATALOGUE) {
      if (entry.vendorScenario) expect(entry.kind).toBe("vendor");
      expect(entry.fetchImpl !== undefined).toBe(entry.kind === "browser-simulated");
      if (entry.kind === "browser-simulated") expect(entry.label).toMatch(/simulated in the browser/);
    }
  });

  it("uses the same messages as the server and the client", () => {
    expect(MESSAGES.unavailable).toBe(vendorError("unavailable").message);
    expect(MESSAGES.auth).toBe(vendorError("auth").message);
    expect(MESSAGES.rejected).toBe(vendorError("rejected").message);
    expect(MESSAGES.badResponse).toBe(vendorError("bad_response").message);
    expect(MESSAGES.timeout).toBe(vendorError("timeout").message);
    expect(MESSAGES.internal).toBe(INTERNAL_ERROR_MESSAGE);
    expect(MESSAGES.generic).toBe(GENERIC_ERROR_MESSAGE);
  });
});
