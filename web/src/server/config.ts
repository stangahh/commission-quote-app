import "server-only";
import { z } from "zod";

// Vendor settings, read from the environment at request time (not at import)
// so `next build` works without any env vars set.

const vendorConfigSchema = z.object({
  VENDOR_BASE_URL: z.url().default("http://localhost:8081"),
  VENDOR_API_KEY: z.string().trim().min(1, { error: "is required" }),
  VENDOR_TIMEOUT_MS: z.coerce.number().int().positive().default(3000),
});

export type VendorConfig = {
  baseUrl: string;
  apiKey: string;
  timeoutMs: number;
};

export class ConfigError extends Error {
  override name = "ConfigError";
}

export function loadVendorConfig(
  env: Record<string, string | undefined> = process.env,
): VendorConfig {
  // Treat empty strings as unset so `VENDOR_TIMEOUT_MS=` falls back to the default.
  const raw = Object.fromEntries(
    Object.keys(vendorConfigSchema.shape).map((k) => [k, env[k] === "" ? undefined : env[k]]),
  );
  const result = vendorConfigSchema.safeParse(raw);
  if (!result.success) {
    // Report which variables are wrong, never their values (the key is a secret).
    const problems = result.error.issues
      .map((issue) => `${issue.path.join(".")} ${issue.message}`)
      .join("; ");
    throw new ConfigError(`Invalid vendor configuration: ${problems}`);
  }
  const { VENDOR_BASE_URL, VENDOR_API_KEY, VENDOR_TIMEOUT_MS } = result.data;
  return { baseUrl: VENDOR_BASE_URL, apiKey: VENDOR_API_KEY, timeoutMs: VENDOR_TIMEOUT_MS };
}

// Demo scenarios let the browser ask the mock vendor (vendor-edge) for a specific
// behaviour via the x-mock-scenario header. MUST be off in production: the real
// vendor should never receive that header. Read lazily, and independent of the
// VENDOR_* settings, because the /scenarios page checks it too.
export function demoScenariosEnabled(
  env: Record<string, string | undefined> = process.env,
): boolean {
  return env.ENABLE_DEMO_SCENARIOS === "true";
}
