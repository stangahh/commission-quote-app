import type { Page } from "@playwright/test";
// Imported straight from the app, so the table can't drift from what the page shows. Its
// imports from @/lib are type-only and erased, so this pulls in no React or app runtime.
import {
  DEFAULT_SCENARIO_ID,
  MESSAGES,
  SCENARIO_CATALOGUE,
  type ScenarioEntry,
} from "../../web/src/components/scenario-catalogue";
import { BAND_QUOTES, expect, gotoHydrated, QUOTES_PATH, recordQuoteRequests, test, type Band } from "./support";

// Every entry on /scenarios, generated from the catalogue: select it, submit, and check the
// outcome the entry promises. The keyLeakGuard fixture (support.ts) also checks every
// response the page receives for the vendor key.

// web's VENDOR_TIMEOUT_MS in compose (3s by default).
const VENDOR_TIMEOUT_MS = Number(process.env.VENDOR_TIMEOUT_MS ?? 3000);

function panel(page: Page) {
  const region = page.getByRole("region", { name: "Selected scenario" });
  const result = region.getByRole("region", { name: "Your quote", exact: true });
  return {
    region,
    heading: region.getByRole("heading", { level: 2 }).first(),
    expected: region.getByTestId("expected-outcome"),
    diagnostics: region.getByTestId("diagnostics"),
    amount: region.getByLabel("Loan amount"),
    term: region.getByLabel("Loan term (months)"),
    band: region.getByLabel("Risk band"),
    submit: region.getByRole("button", { name: "Generate Quote" }),
    loading: region.getByRole("button", { name: "Generating…" }),
    generating: region.getByText("Generating your quote…", { exact: true }),
    alert: region.getByRole("alert"),
    result,
    total: result.getByRole("definition").nth(2),
  };
}

async function selectByRadio(page: Page, entry: ScenarioEntry) {
  // Start from another scenario, so selecting this one is always a real change (the
  // default is already checked, and checking it again changes nothing).
  const other = SCENARIO_CATALOGUE.find((e) => e.id !== entry.id)!;
  await gotoHydrated(page, `/scenarios?scenario=${other.id}`);
  const picker = page.getByRole("group", { name: "Scenario", exact: true });
  await picker.getByRole("radio", { name: entry.label, exact: true }).check();
  await expect(page).toHaveURL(`/scenarios?scenario=${entry.id}`);
}

async function expectSelected(page: Page, entry: ScenarioEntry) {
  const p = panel(page);
  await expect(page.getByRole("radio", { name: entry.label, exact: true })).toBeChecked();
  await expect(p.heading).toHaveText(entry.label);
  await expect(p.expected).toHaveText(entry.expected);
}

async function expectQuote(page: Page, band: Band) {
  const { result, total } = panel(page);
  await expect(result.getByRole("heading", { name: "Your quote", exact: true })).toBeVisible();
  await expect(result.getByRole("definition").nth(1)).toHaveText(BAND_QUOTES[band].rateText);
  await expect(total).toHaveText(BAND_QUOTES[band].totalText);
}

/** The alert shows exactly this message, with a Try again button, and no quote. */
async function expectAlert(page: Page, message: string) {
  const { alert, result } = panel(page);
  await expect(alert.getByText(message, { exact: true })).toBeVisible();
  await expect(alert.getByRole("button", { name: "Try again" })).toBeVisible();
  await expect(result).toHaveCount(0);
}

async function expectAttempts(page: Page, entry: ScenarioEntry) {
  if (entry.expectedAttempts === undefined) return;
  await expect(panel(page).diagnostics).toContainText(`Vendor attempts: ${entry.expectedAttempts}`);
  await expect(panel(page).diagnostics).toContainText(/Reference: [0-9a-f-]{36}/);
}

/** Submits the selected scenario and checks the outcome its catalogue entry promises. */
async function submitAndCheck(page: Page, entry: ScenarioEntry) {
  const p = panel(page);
  const requests = recordQuoteRequests(page);

  switch (entry.kind) {
    case "vendor": {
      const response = page.waitForResponse(`**${QUOTES_PATH}`);
      const started = Date.now();
      await p.submit.click();
      if (entry.id === "slow") {
        // About 1.5s of vendor delay, ample time to see the loading state.
        await expect(p.loading).toBeDisabled();
        await expect(p.submit).toHaveCount(0);
        await expect(p.generating).toBeVisible();
      }
      const status = (await response).status();
      if (entry.id === "timeout") {
        // web gives up after VENDOR_TIMEOUT_MS; vendor-edge would have held it for 10s.
        expect(status).toBe(504);
        const elapsed = Date.now() - started;
        expect(elapsed).toBeGreaterThanOrEqual(VENDOR_TIMEOUT_MS - 250);
        expect(elapsed).toBeLessThan(VENDOR_TIMEOUT_MS + 3000);
      }
      if (entry.expectedMessage) {
        expect(status).toBeGreaterThanOrEqual(500);
        await expectAlert(page, entry.expectedMessage);
      } else {
        expect(status).toBe(200);
        await expectQuote(page, entry.initialValues.riskBand as Band);
        await expect(p.alert).toHaveCount(0);
      }
      await expectAttempts(page, entry);
      expect(requests).toEqual(["POST"]);
      return;
    }

    case "server-validation": {
      const response = page.waitForResponse(`**${QUOTES_PATH}`);
      await p.submit.click();
      expect((await response).status()).toBe(400);
      await expect(p.amount).toHaveAccessibleDescription(/Loan amount must be greater than 0/);
      await expect(p.term).toHaveAccessibleDescription(/Loan term can be at most 480 months/);
      await expect(p.amount).toHaveAttribute("aria-invalid", "true");
      await expect(p.term).toHaveAttribute("aria-invalid", "true");
      await expect(p.band).not.toHaveAttribute("aria-invalid", "true");
      await expect(p.amount).toBeFocused();
      // Field errors replace the alert, and the vendor is never called.
      await expect(p.alert).toHaveCount(0);
      await expect(p.diagnostics).toContainText("Vendor attempts: not reported");
      expect(requests).toEqual(["POST"]);
      return;
    }

    case "client-validation": {
      await p.submit.click();
      await expect(p.amount).toHaveAccessibleDescription(/Loan amount must be a number/);
      await expect(p.term).toHaveAccessibleDescription(/Loan term must be a whole number of months/);
      await expect(p.band).toHaveAccessibleDescription("Select a risk band");
      await expect(p.amount).toBeFocused();
      await expect(p.alert).toHaveCount(0);
      await expect(p.diagnostics).toHaveCount(0);
      expect(requests).toEqual([]);
      return;
    }

    case "browser-simulated": {
      await p.submit.click();
      await expect(p.loading).toBeDisabled(); // the simulated reply waits 300ms
      await expectAlert(page, entry.expectedMessage!);
      if (entry.id === "server-crash") {
        // The simulated body carries a request id, as our route's errors do.
        await expect(p.alert).toContainText("Reference: simulated-request-id");
      } else {
        await expect(p.alert).not.toContainText("Reference:");
      }
      // fetch is replaced in the browser, so nothing reaches the server.
      expect(requests).toEqual([]);
      return;
    }
  }
}

test("the catalogue covers every scenario on the page, in order", async ({ page }) => {
  await gotoHydrated(page, "/scenarios");
  await expect(page.getByRole("heading", { level: 1, name: "Scenarios" })).toBeVisible();
  await expect(page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Scenarios" })).toHaveAttribute(
    "aria-current",
    "page",
  );

  const picker = page.getByRole("group", { name: "Scenario", exact: true });
  const radios = picker.getByRole("radio");
  await expect(radios).toHaveCount(SCENARIO_CATALOGUE.length);
  expect(await radios.evaluateAll((els) => els.map((el) => (el as HTMLInputElement).value))).toEqual(
    SCENARIO_CATALOGUE.map((entry) => entry.id),
  );
  // Grouped into four labelled rows, each chip showing its short text.
  for (const row of ["Success", "Vendor", "Validation", "Simulated"]) {
    await expect(picker.getByRole("group", { name: row, exact: true })).toBeVisible();
  }
  for (const entry of SCENARIO_CATALOGUE) {
    await expect(
      picker.locator("label", { has: page.getByRole("radio", { name: entry.label, exact: true }) }),
    ).toHaveText(entry.chip);
  }
  // The default is checked when there is no ?scenario.
  await expectSelected(page, SCENARIO_CATALOGUE.find((entry) => entry.id === DEFAULT_SCENARIO_ID)!);
});

test.describe("each scenario, selected with its chip", () => {
  for (const entry of SCENARIO_CATALOGUE) {
    test(`${entry.id}: ${entry.expected}`, async ({ page }) => {
      await selectByRadio(page, entry);
      await expectSelected(page, entry);
      await submitAndCheck(page, entry);
    });
  }
});

test.describe("deep links", () => {
  for (const entry of SCENARIO_CATALOGUE) {
    test(`?scenario=${entry.id} selects it`, async ({ page }) => {
      await gotoHydrated(page, `/scenarios?scenario=${entry.id}`);
      await expectSelected(page, entry);
    });
  }

  test("a deep-linked scenario runs end to end (flaky-once)", async ({ page }) => {
    const entry = SCENARIO_CATALOGUE.find((e) => e.id === "flaky-once")!;
    await gotoHydrated(page, `/scenarios?scenario=${entry.id}`);
    await expectSelected(page, entry);
    await submitAndCheck(page, entry);
  });

  test("an unknown id falls back to the default", async ({ page }) => {
    await gotoHydrated(page, "/scenarios?scenario=no-such-scenario");
    await expectSelected(page, SCENARIO_CATALOGUE.find((e) => e.id === DEFAULT_SCENARIO_ID)!);
  });
});

test("Try again repeats the request and fails the same way (unavailable)", async ({ page }) => {
  const entry = SCENARIO_CATALOGUE.find((e) => e.id === "unavailable")!;
  await gotoHydrated(page, `/scenarios?scenario=${entry.id}`);
  const p = panel(page);
  await p.submit.click();
  await expectAlert(page, MESSAGES.unavailable);
  const firstRef = await p.diagnostics.locator("code").textContent();

  const retried = page.waitForResponse(`**${QUOTES_PATH}`);
  await p.alert.getByRole("button", { name: "Try again" }).click();
  expect((await retried).status()).toBe(502);
  await expectAlert(page, MESSAGES.unavailable);
  await expect(p.diagnostics).toContainText("Vendor attempts: 2");
  // A new request, so a new reference.
  await expect(p.diagnostics.locator("code")).not.toHaveText(firstRef!);
});

test.describe("layout at 1280x720", () => {
  test.use({ viewport: { width: 1280, height: 720 } });

  test("after a success, the chips, the panel heading and the total are all above the fold", async ({
    page,
  }) => {
    await gotoHydrated(page, "/scenarios?scenario=success-medium");
    const picker = page.getByRole("group", { name: "Scenario", exact: true });
    const p = panel(page);
    // Enter in a field submits the form without scrolling. Clicking the button would make
    // Playwright scroll it into view first: at 720px tall it sits just below the fold.
    await p.amount.press("Enter");
    await expectQuote(page, "MEDIUM");

    expect(await page.evaluate(() => window.scrollY)).toBe(0);
    await expect(picker).toBeInViewport({ ratio: 1 });
    await expect(p.heading).toBeInViewport({ ratio: 1 });
    await expect(p.total).toBeInViewport({ ratio: 1 });
  });
});
