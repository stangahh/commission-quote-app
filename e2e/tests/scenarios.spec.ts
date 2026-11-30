import type { Page } from "@playwright/test";
// Imported straight from the app, so the table can't drift from what the page shows. They
// pull in only plain modules (the catalogue, messages, zod), no React.
import {
  DEFAULT_SCENARIO_ID,
  SCENARIO_CATALOGUE,
  type ScenarioEntry,
} from "../../web/src/components/scenario-catalogue";
import { MESSAGES } from "../../web/src/lib/messages";
import {
  BAND_QUOTES,
  expect,
  gotoHydrated,
  holdQuoteRequests,
  QUOTES_PATH,
  readClipboard,
  recordQuoteRequests,
  test,
  type Band,
} from "./support";

// Every entry on /scenarios, generated from the catalogue: press its chip, which runs the
// scenario, and check the outcome the entry promises. The keyLeakGuard fixture (support.ts) also checks every
// response the page receives for the vendor key.

// web's VENDOR_TIMEOUT_MS in compose (3s by default).
const VENDOR_TIMEOUT_MS = Number(process.env.VENDOR_TIMEOUT_MS ?? 3000);

function panel(page: Page) {
  const region = page.getByRole("region", { name: "Selected scenario" });
  const result = region.getByRole("region", { name: "Your quote", exact: true });
  return {
    region,
    heading: region.getByTestId("scenario-title"),
    details: region.getByTestId("scenario-details"),
    form: region.locator("form"),
    chip: (entry: ScenarioEntry) => page.getByRole("radio", { name: entry.label, exact: true }),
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

/** Another scenario's deep link, so pressing this entry's chip is always a real change. */
function otherThan(entry: ScenarioEntry) {
  return SCENARIO_CATALOGUE.find((e) => e.id !== entry.id)!;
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

/**
 * Runs `trigger` (a chip press, or the Generate Quote button) and checks the outcome the
 * catalogue entry promises. Request recording and the response wait start before it.
 */
async function triggerAndCheck(page: Page, entry: ScenarioEntry, trigger: () => Promise<void>) {
  const p = panel(page);
  const requests = recordQuoteRequests(page);

  switch (entry.kind) {
    case "vendor": {
      const response = page.waitForResponse(`**${QUOTES_PATH}`);
      // The slow scenario's request is held until the loading state has been asserted, so
      // there is no race with the (about 1.5s) vendor delay.
      const hold = entry.id === "slow" ? await holdQuoteRequests(page) : undefined;
      const started = Date.now();
      await trigger();
      if (hold) {
        await hold.reached;
        await expect(p.loading).toBeDisabled();
        await expect(p.submit).toHaveCount(0);
        await expect(p.generating).toBeVisible();
        hold.release();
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
      await trigger();
      expect((await response).status()).toBe(400);
      await expect(p.amount).toHaveAccessibleDescription(/Loan amount can be at most \$10,000,000/);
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
      await trigger();
      await expect(p.amount).toHaveAccessibleDescription(/Loan amount must be greater than 0/);
      await expect(p.term).toHaveAccessibleDescription(/Loan term can be at most 480 months/);
      await expect(p.band).toHaveAccessibleDescription("Select a risk band");
      await expect(p.amount).toBeFocused();
      await expect(p.alert).toHaveCount(0);
      await expect(p.diagnostics).toHaveCount(0);
      expect(requests).toEqual([]);
      return;
    }

    case "browser-simulated": {
      await trigger();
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

test.describe("each scenario, run by pressing its chip", () => {
  for (const entry of SCENARIO_CATALOGUE) {
    test(`${entry.id}: ${entry.expected}`, async ({ page }) => {
      await gotoHydrated(page, `/scenarios?scenario=${otherThan(entry).id}`);
      const p = panel(page);
      // Nothing runs on load; the chip press does not need Generate Quote.
      await expect(p.submit).toBeEnabled();
      await triggerAndCheck(page, entry, () => p.chip(entry).click());
      await expect(page).toHaveURL(`/scenarios?scenario=${entry.id}`);
      await expectSelected(page, entry);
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

  test("loading a deep link sends no request until a chip is pressed", async ({ page }) => {
    const entry = SCENARIO_CATALOGUE.find((e) => e.id === "unavailable")!;
    const requests = recordQuoteRequests(page);
    await gotoHydrated(page, `/scenarios?scenario=${entry.id}`);
    await page.waitForLoadState("networkidle");
    const p = panel(page);

    // The prefilled form, idle.
    await expectSelected(page, entry);
    await expect(p.amount).toHaveValue(entry.initialValues.loanAmount);
    await expect(p.region.getByText("Your quote will appear here.", { exact: true })).toBeVisible();
    await expect(p.submit).toBeEnabled();
    await expect(p.alert).toHaveCount(0);
    await expect(p.diagnostics).toHaveCount(0);
    expect(requests).toEqual([]);

    await triggerAndCheck(page, entry, () => p.chip(entry).click());
  });

  test("a deep-linked scenario still runs by hand with Generate Quote (flaky-once)", async ({ page }) => {
    const entry = SCENARIO_CATALOGUE.find((e) => e.id === "flaky-once")!;
    await gotoHydrated(page, `/scenarios?scenario=${entry.id}`);
    await expectSelected(page, entry);
    await triggerAndCheck(page, entry, () => panel(page).submit.click());
  });

  test("an unknown id falls back to the default", async ({ page }) => {
    await gotoHydrated(page, "/scenarios?scenario=no-such-scenario");
    await expectSelected(page, SCENARIO_CATALOGUE.find((e) => e.id === DEFAULT_SCENARIO_ID)!);
  });
});

test("pressing the selected chip again re-runs it (flaky-once)", async ({ page }) => {
  const entry = SCENARIO_CATALOGUE.find((e) => e.id === "flaky-once")!;
  await gotoHydrated(page, `/scenarios?scenario=${entry.id}`);
  const p = panel(page);
  const requests = recordQuoteRequests(page);

  const first = page.waitForResponse(`**${QUOTES_PATH}`);
  await p.chip(entry).click(); // already selected by the deep link
  expect((await first).status()).toBe(200);
  await expectQuote(page, "MEDIUM");
  await expectAttempts(page, entry);
  const firstRef = await p.diagnostics.locator("code").textContent();
  expect(requests).toEqual(["POST"]);

  const second = page.waitForResponse(`**${QUOTES_PATH}`);
  await p.chip(entry).click(); // still selected
  expect((await second).status()).toBe(200);
  await expectQuote(page, "MEDIUM");
  await expectAttempts(page, entry);
  // A fresh request, so a fresh reference.
  await expect(p.diagnostics.locator("code")).not.toHaveText(firstRef!);
  expect(requests).toEqual(["POST", "POST"]);
});

test("Try again repeats the request and fails the same way (unavailable)", async ({ page }) => {
  const entry = SCENARIO_CATALOGUE.find((e) => e.id === "unavailable")!;
  await gotoHydrated(page, `/scenarios?scenario=${entry.id}`);
  const p = panel(page);
  await p.chip(entry).click();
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

test.describe("page structure", () => {
  test("the scenario details sit below the form, which holds only what Get a quote shows", async ({ page }) => {
    const entry = SCENARIO_CATALOGUE.find((e) => e.id === "success-medium")!;
    await gotoHydrated(page, "/scenarios?scenario=rejected");
    const p = panel(page);
    await p.chip(entry).click();
    await expectQuote(page, "MEDIUM");
    await expect(p.diagnostics).toBeVisible();

    // Below in the DOM...
    const order = await p.form.evaluate((form) => {
      const details = document.querySelector('[data-testid="scenario-details"]')!;
      return Boolean(form.compareDocumentPosition(details) & Node.DOCUMENT_POSITION_FOLLOWING);
    });
    expect(order).toBe(true);
    // ...and on screen: under both the form and the result column.
    const formBox = (await p.form.boundingBox())!;
    const resultBox = (await p.result.boundingBox())!;
    const detailsBox = (await p.details.boundingBox())!;
    expect(detailsBox.y).toBeGreaterThanOrEqual(formBox.y + formBox.height);
    expect(detailsBox.y).toBeGreaterThanOrEqual(resultBox.y + resultBox.height);

    // The prose, the title and the request details live only in the details section.
    for (const text of ["What happens", "Expected outcome"]) {
      await expect(p.region.getByText(text, { exact: true })).toHaveCount(1);
      await expect(p.details.getByText(text, { exact: true })).toBeVisible();
    }
    await expect(p.region.getByTestId("scenario-title")).toHaveCount(1);
    await expect(p.region.getByTestId("diagnostics")).toHaveCount(1);
    await expect(p.details.getByTestId("diagnostics")).toBeVisible();
    await expect(p.form).not.toContainText("What happens");
    await expect(p.details.getByRole("heading", { name: "Your quote", exact: true })).toHaveCount(0);
  });

  test("request details carry the reference with a working copy button", async ({ page, context }) => {
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    const entry = SCENARIO_CATALOGUE.find((e) => e.id === "success-high")!;
    await gotoHydrated(page, "/scenarios");
    const p = panel(page);
    await p.chip(entry).click();
    await expectQuote(page, "HIGH");

    await expect(p.details.getByTestId("diagnostics")).toContainText(/Reference: [0-9a-f-]{36}/);
    const reference = (await p.diagnostics.locator("code").textContent())!;
    const copy = p.diagnostics.getByRole("button", { name: "Copy reference ID" });
    await copy.click();
    await expect(copy).toHaveText("Copied");
    expect(await readClipboard(page)).toBe(reference);
  });

  test("the unavailable alert and the request details both copy the same reference", async ({ page, context }) => {
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    const entry = SCENARIO_CATALOGUE.find((e) => e.id === "unavailable")!;
    await gotoHydrated(page, "/scenarios");
    const p = panel(page);
    await p.chip(entry).click();
    await expectAlert(page, MESSAGES.unavailable);

    const shown = (await p.alert.locator("code").textContent())!;
    expect(shown).toMatch(/^[0-9a-f-]{36}$/);
    expect(await p.diagnostics.locator("code").textContent()).toBe(shown);

    const alertCopy = p.alert.getByRole("button", { name: "Copy reference ID" });
    await alertCopy.click();
    await expect(alertCopy).toHaveText("Copied");
    expect(await readClipboard(page)).toBe(shown);

    // Clear it, so the second assertion can't pass on the first copy.
    await page.evaluate(() => navigator.clipboard.writeText(""));
    const detailsCopy = p.diagnostics.getByRole("button", { name: "Copy reference ID" });
    await detailsCopy.click();
    await expect(detailsCopy).toHaveText("Copied");
    expect(await readClipboard(page)).toBe(shown);
  });
});

test.describe("layout at 1280x720", () => {
  test.use({ viewport: { width: 1280, height: 720 } });

  test("the chips, the form with its button and the total all stay above the fold", async ({ page }) => {
    const entry = SCENARIO_CATALOGUE.find((e) => e.id === "success-medium")!;
    await gotoHydrated(page, `/scenarios?scenario=${entry.id}`);
    const picker = page.getByRole("group", { name: "Scenario", exact: true });
    const p = panel(page);
    // Checked before pressing: Playwright would otherwise scroll the target into view itself.
    await expect(p.chip(entry)).toBeInViewport({ ratio: 1 });
    await expect(p.submit).toBeInViewport({ ratio: 1 });
    await p.chip(entry).click(); // runs the scenario; no Generate Quote needed
    await expectQuote(page, "MEDIUM");

    expect(await page.evaluate(() => window.scrollY)).toBe(0);
    await expect(picker).toBeInViewport({ ratio: 1 });
    await expect(p.form).toBeInViewport({ ratio: 1 });
    await expect(p.submit).toBeInViewport({ ratio: 1 });
    await expect(p.total).toBeInViewport({ ratio: 1 });
    // The details may sit below the fold, but never above the form.
    const formBox = (await p.form.boundingBox())!;
    expect((await p.details.boundingBox())!.y).toBeGreaterThan(formBox.y + formBox.height);
  });
});
