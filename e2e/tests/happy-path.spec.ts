import type { Page } from "@playwright/test";
import {
  BAND_QUOTES,
  expect,
  gotoHydrated,
  holdQuoteRequests,
  QUOTES_PATH,
  readClipboard,
  recordQuoteRequests,
  test,
  UUID,
  type Band,
} from "./support";

// The quote form on /, through the real stack. Needs FAILURE_RATE=0 (see run.sh), since
// these requests carry no scenario header and vendor-edge would otherwise fail some at random.

const BAND_LABELS: Record<Band, string> = { LOW: "Low", MEDIUM: "Medium", HIGH: "High" };
const UNAVAILABLE = "The quote service is temporarily unavailable. Please try again.";
const GENERIC = "Couldn't reach the server. Check your connection and try again.";
const STALE = "The details have changed. Generate a new quote to see the updated figures.";

function form(page: Page) {
  const main = page.getByRole("main");
  const result = main.getByRole("region", { name: "Your quote", exact: true });
  return {
    form: main.locator("form"),
    amount: main.getByLabel("Loan amount"),
    term: main.getByLabel("Loan term (months)"),
    band: main.getByLabel("Risk band"),
    submit: main.getByRole("button", { name: "Generate Quote" }),
    loading: main.getByRole("button", { name: "Generating…" }),
    idle: main.getByText("Your quote will appear here.", { exact: true }),
    generating: main.getByText("Generating your quote…", { exact: true }),
    result,
    resultHeading: result.getByRole("heading", { name: "Your quote", exact: true }),
    total: result.getByRole("definition").nth(2),
    // Scoped to main: Next's route announcer is also role="alert".
    alert: main.getByRole("alert"),
  };
}

async function fill(page: Page, amount: string, term: string, band: Band | "") {
  const f = form(page);
  await f.amount.fill(amount);
  await f.term.fill(term);
  await f.band.selectOption(band === "" ? "" : BAND_LABELS[band]);
}

async function expectQuote(page: Page, band: Band) {
  const { result, resultHeading } = form(page);
  await expect(resultHeading).toBeVisible();
  const values = result.getByRole("definition");
  await expect(result.getByRole("term")).toHaveText(["Quote ID", "Commission rate", "Total commission"]);
  await expect(values.nth(0).locator("code")).toHaveText(UUID);
  await expect(values.nth(1)).toHaveText(BAND_QUOTES[band].rateText);
  await expect(values.nth(2)).toHaveText(BAND_QUOTES[band].totalText);
}

test.beforeEach(async ({ page }) => {
  await gotoHydrated(page, "/");
});

test("renders the heading, the nav and the empty form with its placeholder", async ({ page }) => {
  await expect(page.getByRole("heading", { level: 1, name: "Commission Quote" })).toBeVisible();

  const nav = page.getByRole("navigation", { name: "Main" });
  await expect(nav.getByRole("link")).toHaveText(["Get a quote", "Scenarios"]);
  await expect(nav.getByRole("link", { name: "Get a quote" })).toHaveAttribute("aria-current", "page");
  await expect(nav.getByRole("link", { name: "Scenarios" })).toHaveAttribute("href", "/scenarios");

  const f = form(page);
  await expect(f.amount).toBeEmpty();
  await expect(f.term).toBeEmpty();
  await expect(f.band).toHaveValue("");
  await expect(f.submit).toBeEnabled();
  await expect(f.idle).toBeVisible();
  await expect(f.result).toHaveCount(0);
  await expect(f.alert).toHaveCount(0);
});

for (const band of ["LOW", "MEDIUM", "HIGH"] as const) {
  test(`a ${band} quote shows ${BAND_QUOTES[band].rateText} and ${BAND_QUOTES[band].totalText}`, async ({
    page,
  }) => {
    await fill(page, "250000", "360", band);
    await form(page).submit.click();
    await expectQuote(page, band);
    await expect(form(page).idle).toHaveCount(0);
  });
}

test("the 30 yrs preset fills 360 months and the quote renders", async ({ page }) => {
  const f = form(page);
  const presets = page.getByRole("group", { name: "Loan term presets" });
  const thirty = presets.getByRole("button", { name: "30 yrs" });
  await expect(presets.getByRole("button")).toHaveText(["5 yrs", "10 yrs", "15 yrs", "20 yrs", "25 yrs", "30 yrs"]);
  await expect(thirty).toHaveAttribute("aria-pressed", "false");

  await thirty.click();
  await expect(f.term).toHaveValue("360");
  await expect(thirty).toHaveAttribute("aria-pressed", "true");
  await expect(presets.getByRole("button", { name: "25 yrs" })).toHaveAttribute("aria-pressed", "false");

  await f.amount.fill("250000");
  await f.band.selectOption("Medium");
  const request = page.waitForRequest(`**${QUOTES_PATH}`);
  await f.submit.click();
  expect((await request).postDataJSON()).toEqual({ loanAmount: 250000, loanTermInMonths: 360, riskBand: "MEDIUM" });
  await expectQuote(page, "MEDIUM");
});

test('strips a pasted "$250,000" down to the number', async ({ page }) => {
  const request = page.waitForRequest(`**${QUOTES_PATH}`);
  await fill(page, "$250,000", "360", "MEDIUM");
  await expect(form(page).amount).toHaveValue("250000");
  await form(page).submit.click();
  expect((await request).postDataJSON()).toEqual({ loanAmount: 250000, loanTermInMonths: 360, riskBand: "MEDIUM" });
  await expectQuote(page, "MEDIUM");
});

test("an empty submit shows all three errors, focuses Loan amount and sends nothing", async ({ page }) => {
  const requests = recordQuoteRequests(page);
  const f = form(page);
  await f.submit.click();

  await expect(f.amount).toHaveAccessibleDescription(/Enter a loan amount/);
  await expect(f.term).toHaveAccessibleDescription(/Enter a loan term/);
  await expect(f.band).toHaveAccessibleDescription("Select a risk band");
  for (const field of [f.amount, f.term, f.band]) {
    await expect(field).toHaveAttribute("aria-invalid", "true");
  }
  await expect(f.amount).toBeFocused();
  await expect(f.idle).toBeVisible();
  expect(requests).toEqual([]);
});

test("the amount and term fields only accept numbers", async ({ page }) => {
  const f = form(page);
  await f.amount.pressSequentially("-a$1e2,0.505");
  await f.term.pressSequentially("1x2.5 yrs");
  await expect(f.amount).toHaveValue("120.50");
  await expect(f.term).toHaveValue("125");
});

const INVALID_INPUTS = [
  { field: "amount", value: "0", message: "Loan amount must be greater than 0" },
  { field: "amount", value: "20000000", message: "Loan amount can be at most \\$10,000,000" },
  { field: "term", value: "481", message: "Loan term can be at most 480 months" },
] as const;

for (const { field, value, message } of INVALID_INPUTS) {
  test(`client validation: ${field} "${value}" shows "${message}" and sends nothing`, async ({ page }) => {
    const requests = recordQuoteRequests(page);
    await fill(page, field === "amount" ? value : "250000", field === "term" ? value : "360", "LOW");
    const f = form(page);
    await f.submit.click();

    const input = f[field];
    await expect(input).toHaveAccessibleDescription(new RegExp(message));
    await expect(input).toHaveAttribute("aria-invalid", "true");
    await expect(input).toBeFocused();
    // Only the bad field is flagged.
    const other = field === "amount" ? f.term : f.amount;
    await expect(other).not.toHaveAttribute("aria-invalid", "true");
    expect(requests).toEqual([]);
  });
}

test("shows the loading state while the request is in flight", async ({ page }) => {
  // The request is held at the network layer until the loading state has been asserted,
  // then continued to the real stack: no fixed sleep, so no timing to flake on.
  const hold = await holdQuoteRequests(page);
  await fill(page, "250000", "360", "MEDIUM");
  const f = form(page);
  await f.submit.click();
  await hold.reached;

  await expect(f.loading).toBeDisabled();
  await expect(f.submit).toHaveCount(0);
  await expect(f.form).toHaveAttribute("aria-busy", "true");
  await expect(f.generating).toBeVisible();
  await expect(f.idle).toHaveCount(0);

  hold.release();
  await expectQuote(page, "MEDIUM");
  await expect(f.submit).toBeEnabled();
  await expect(f.form).toHaveAttribute("aria-busy", "false");
  await expect(f.generating).toHaveCount(0);
});

test("editing after a result marks it stale, and a new submit clears it first", async ({ page }) => {
  const f = form(page);
  const stale = f.result.getByText(STALE);
  await fill(page, "250000", "360", "LOW");
  await f.submit.click();
  await expectQuote(page, "LOW");
  await expect(stale).toHaveCount(0);

  // The old figures stay up, marked stale.
  await f.band.selectOption("High");
  await expect(stale).toBeVisible();
  await expect(f.total).toHaveText(BAND_QUOTES.LOW.totalText);

  // A new submit removes the old quote straight away, before the new one arrives.
  const hold = await holdQuoteRequests(page);
  await f.submit.click();
  await hold.reached;
  await expect(f.result).toHaveCount(0);
  await expect(f.generating).toBeVisible();

  hold.release();
  await expectQuote(page, "HIGH");
  await expect(stale).toHaveCount(0);
});

test("a vendor failure shows the error and reference, and Try again recovers", async ({ page }) => {
  // FAILURE_RATE=0 means / can't fail on demand, so answer the first request with the
  // route's own 502 VENDOR_UNAVAILABLE shape; the retry goes through to the real stack.
  await page.route(
    `**${QUOTES_PATH}`,
    (route) =>
      route.fulfill({
        status: 502,
        headers: { "x-request-id": "e2e-request-id", "x-vendor-attempts": "2" },
        json: { error: { code: "VENDOR_UNAVAILABLE", message: UNAVAILABLE, requestId: "e2e-request-id" } },
      }),
    { times: 1 },
  );

  await fill(page, "250000", "360", "MEDIUM");
  const f = form(page);
  await f.submit.click();

  await expect(f.alert).toContainText(UNAVAILABLE);
  await expect(f.alert).toContainText("Reference: e2e-request-id");
  await expect(f.result).toHaveCount(0);
  await expect(f.idle).toHaveCount(0);

  const retried = page.waitForResponse(`**${QUOTES_PATH}`);
  await f.alert.getByRole("button", { name: "Try again" }).click();
  expect((await retried).status()).toBe(200);
  await expectQuote(page, "MEDIUM");
  await expect(f.alert).toHaveCount(0);
});

test("an unreachable server shows the generic connection message", async ({ page }) => {
  await page.route(`**${QUOTES_PATH}`, (route) => route.abort("connectionrefused"));
  await fill(page, "250000", "360", "MEDIUM");
  const f = form(page);
  await f.submit.click();

  await expect(f.alert).toContainText(GENERIC);
  // No response, so no reference to show.
  await expect(f.alert).not.toContainText("Reference:");
  await expect(f.alert.getByRole("button", { name: "Try again" })).toBeEnabled();
  await expect(f.result).toHaveCount(0);
});

test("Copy quote ID puts the shown Quote ID on the clipboard", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await fill(page, "250000", "360", "MEDIUM");
  const f = form(page);
  await f.submit.click();
  await expectQuote(page, "MEDIUM");

  const shown = (await f.result.getByRole("definition").nth(0).locator("code").textContent())!;
  expect(shown).toMatch(UUID);
  const copy = f.result.getByRole("button", { name: "Copy quote ID" });
  await expect(copy).toHaveText("Copy");
  await copy.click();

  await expect(copy).toHaveText("Copied");
  expect(await readClipboard(page)).toBe(shown);
});

test("Copy reference ID in the error alert puts the shown reference on the clipboard", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.route(
    `**${QUOTES_PATH}`,
    (route) =>
      route.fulfill({
        status: 502,
        headers: { "x-request-id": "e2e-copy-ref", "x-vendor-attempts": "2" },
        json: { error: { code: "VENDOR_UNAVAILABLE", message: UNAVAILABLE, requestId: "e2e-copy-ref" } },
      }),
    { times: 1 },
  );
  await fill(page, "250000", "360", "MEDIUM");
  const f = form(page);
  await f.submit.click();
  await expect(f.alert).toContainText("Reference: e2e-copy-ref");

  const copy = f.alert.getByRole("button", { name: "Copy reference ID" });
  await copy.click();
  await expect(copy).toHaveText("Copied");
  expect(await readClipboard(page)).toBe("e2e-copy-ref");
});

test.describe("layout", () => {
  test.describe("at 1280x720", () => {
    test.use({ viewport: { width: 1280, height: 720 } });

    test("the result sits beside the form, with the total above the fold", async ({ page }) => {
      await fill(page, "250000", "360", "MEDIUM");
      const f = form(page);
      await f.submit.click();
      await expectQuote(page, "MEDIUM");

      // Asked for explicitly: no scrolling needed to read the total.
      expect(await page.evaluate(() => window.scrollY)).toBe(0);
      await expect(f.total).toBeInViewport({ ratio: 1 });

      const formBox = (await f.form.boundingBox())!;
      const resultBox = (await f.result.boundingBox())!;
      expect(resultBox.x).toBeGreaterThanOrEqual(formBox.x + formBox.width);
      // Side by side: the two columns overlap vertically.
      expect(resultBox.y).toBeLessThan(formBox.y + formBox.height);
    });
  });

  test.describe("at 390x844", () => {
    test.use({ viewport: { width: 390, height: 844 } });

    test("the result stacks below the form", async ({ page }) => {
      await fill(page, "250000", "360", "MEDIUM");
      const f = form(page);
      await f.submit.click();
      await expectQuote(page, "MEDIUM");

      const formBox = (await f.form.boundingBox())!;
      const resultBox = (await f.result.boundingBox())!;
      expect(resultBox.y).toBeGreaterThanOrEqual(formBox.y + formBox.height);
      expect(Math.abs(resultBox.x - formBox.x)).toBeLessThanOrEqual(1);
      // No horizontal scroll at phone width.
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
    });
  });
});
