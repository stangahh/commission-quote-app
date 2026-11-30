// @vitest-environment node
import { describe, expect, it, vi } from "vitest";
import { loadVendorConfig } from "./config";

vi.mock("server-only", () => ({}));

describe("loadVendorConfig", () => {
  it("applies defaults", () => {
    expect(loadVendorConfig({ VENDOR_API_KEY: "k" })).toEqual({
      baseUrl: "http://localhost:8081",
      apiKey: "k",
      timeoutMs: 3000,
    });
  });

  it("reads overrides", () => {
    expect(
      loadVendorConfig({ VENDOR_API_KEY: "k", VENDOR_BASE_URL: "http://edge:8080", VENDOR_TIMEOUT_MS: "500" }),
    ).toEqual({ baseUrl: "http://edge:8080", apiKey: "k", timeoutMs: 500 });
  });

  it("requires the api key", () => {
    expect(() => loadVendorConfig({})).toThrow(/VENDOR_API_KEY/);
    expect(() => loadVendorConfig({ VENDOR_API_KEY: "" })).toThrow(/VENDOR_API_KEY/);
  });

  it.each(["0", "-5", "1.5", "abc"])("rejects VENDOR_TIMEOUT_MS=%s", (value) => {
    expect(() => loadVendorConfig({ VENDOR_API_KEY: "k", VENDOR_TIMEOUT_MS: value })).toThrow(/VENDOR_TIMEOUT_MS/);
  });

  it("never includes the key in the error", () => {
    expect(() =>
      loadVendorConfig({ VENDOR_API_KEY: "super-secret", VENDOR_BASE_URL: "not a url" }),
    ).toThrow(expect.objectContaining({ message: expect.not.stringContaining("super-secret") }));
  });
});
