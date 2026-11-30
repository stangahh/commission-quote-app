import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { test as base, expect, type APIResponse, type Page } from "@playwright/test";

// Shared helpers and fixtures for the specs.

export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const VALID_MEDIUM = { loanAmount: 250_000, loanTermInMonths: 360, riskBand: "MEDIUM" } as const;

/** The canned quote per risk band in the contract's examples, as the UI formats it. */
export const BAND_QUOTES = {
  LOW: { rate: 0.015, total: 3750, rateText: "1.50%", totalText: "$3,750.00" },
  MEDIUM: { rate: 0.02, total: 5000, rateText: "2.00%", totalText: "$5,000.00" },
  HIGH: { rate: 0.0275, total: 6875, rateText: "2.75%", totalText: "$6,875.00" },
} as const;

export type Band = keyof typeof BAND_QUOTES;

export const QUOTES_PATH = "/api/quotes";

/** The key web sends and vendor-edge checks. run.sh exports it; otherwise read from ../.env. */
export function vendorApiKey(): string {
  if (process.env.VENDOR_API_KEY) return process.env.VENDOR_API_KEY;
  try {
    const env = readFileSync(fileURLToPath(new URL("../../.env", import.meta.url)), "utf8");
    const key = env.match(/^VENDOR_API_KEY=(.*)$/m)?.[1]?.trim();
    if (key) return key;
  } catch {
    // Fall through.
  }
  throw new Error("VENDOR_API_KEY is not set and ../.env has none; run via e2e/run.sh");
}

/** No api-key header, and the key's value in no header and not in the body. */
export function expectNoKeyLeak(
  where: string,
  headers: Record<string, string>,
  body: string,
  apiKey = vendorApiKey(),
) {
  expect(headers["api-key"], `${where}: has an api-key header`).toBeUndefined();
  for (const [name, value] of Object.entries(headers)) {
    expect(value.includes(apiKey), `${where}: header ${name} contains the vendor key`).toBe(false);
  }
  expect(body.includes(apiKey), `${where}: body contains the vendor key`).toBe(false);
}

export async function expectApiNoKeyLeak(res: APIResponse, apiKey?: string) {
  expectNoKeyLeak(res.url(), res.headers(), await res.text(), apiKey);
}

/**
 * Navigates and waits until React has hydrated the form, so a click or submit can't land
 * on the server-rendered HTML before its handlers exist (a native form submit would reload
 * the page). React tags hydrated DOM nodes with a __reactFiber$ property.
 */
export async function gotoHydrated(page: Page, path: string) {
  await page.goto(path);
  await page.waitForFunction(() => {
    const form = document.querySelector("form");
    return !!form && Object.keys(form).some((key) => key.startsWith("__reactFiber$"));
  });
}

/** The system clipboard's text. The context needs clipboard-read and clipboard-write granted. */
export function readClipboard(page: Page): Promise<string> {
  return page.evaluate(() => navigator.clipboard.readText());
}

/** Records every request to /api/quotes the page makes, to assert none (or some) were sent. */
export function recordQuoteRequests(page: Page): string[] {
  const seen: string[] = [];
  page.on("request", (request) => {
    if (new URL(request.url()).pathname === QUOTES_PATH) seen.push(request.method());
  });
  return seen;
}

/**
 * Holds the next /api/quotes request at the network layer until release() is called, then
 * continues it to the real server. `reached` resolves once the browser has sent it, so a
 * test can assert the loading state for as long as it needs without a fixed sleep.
 */
export async function holdQuoteRequests(page: Page) {
  let release!: () => void;
  let markReached!: () => void;
  const released = new Promise<void>((resolve) => (release = resolve));
  const reached = new Promise<void>((resolve) => (markReached = resolve));
  await page.route(
    `**${QUOTES_PATH}`,
    async (route) => {
      markReached();
      await released;
      await route.continue();
    },
    { times: 1 },
  );
  return { reached, release };
}

type Fixtures = {
  /** Auto fixture: after each test, no response the page received leaked the vendor key. */
  keyLeakGuard: void;
};

export const test = base.extend<Fixtures>({
  keyLeakGuard: [
    async ({ page }, use) => {
      const apiKey = vendorApiKey();
      const checks: Promise<void>[] = [];
      let count = 0;
      page.on("response", (response) => {
        count += 1;
        checks.push(
          (async () => {
            const headers = await response.allHeaders();
            // Redirects and some aborted responses have no body to read.
            const body = await response.text().catch(() => "");
            expectNoKeyLeak(`${response.status()} ${response.url()}`, headers, body, apiKey);
          })(),
        );
      });
      await use();
      await Promise.all(checks);
      expect(count, "the page received no responses to check").toBeGreaterThan(0);
    },
    { auto: true },
  ],
});

export { expect };
