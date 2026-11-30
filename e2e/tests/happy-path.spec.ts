import type { Page } from "@playwright/test";
import {
  BAND_QUOTES,
  expect,
  expectQuote,
  fillForm,
  form,
  gotoHydrated,
  holdQuoteRequests,
  MESSAGES,
  QUOTES_PATH,
  readClipboard,
  recordQuoteRequests,
  STALE_NOTE,
  test,
  UUID,
} from "./support";

// The quote form on /, through the real stack. Needs FAILURE_RATE=0 (see run.sh), since
// these requests carry no scenario header and vendor-edge would otherwise fail some at random.

/** Answers the next quote request with the route's own 502 VENDOR_UNAVAILABLE shape. */
async function failNextRequest(page: Page, requestId: string) {
  await page.route(
    `**${QUOTES_PATH}`,
    (route) =>
      route.fulfill({
        status: 502,
        headers: { "x-request-id": requestId, "x-vendor-attempts": "2" },
        json: { error: { code: "VENDOR_UNAVAILABLE", message: MESSAGES.unavailable, requestId } },
      }),
    { times: 1 },
  );
}

test.beforeEach(async ({ page }) => {
  await gotoHydrated(page, "/");
});

const mainOf = (page: Page) => page.getByRole("main");
const formOf = (page: Page) => form(mainOf(page));

test("renders the heading and the empty form with its placeholder", async ({ page }) => {
  await expect(page.getByRole("heading", { level: 1, name: "Commission Quote" })).toBeVisible();
  const f = formOf(page);
  await expect(f.idle).toBeVisible();
  await expect(f.result).toHaveCount(0);
  await expect(f.alert).toHaveCount(0);
});

test("a quote renders for each risk band", async ({ page }) => {
  const f = formOf(page);
  for (const band of ["LOW", "MEDIUM", "HIGH"] as const) {
    await fillForm(f, "250000", "360", band);
    await f.submit.click();
    await expectQuote(mainOf(page), band);
    await expect(f.idle).toHaveCount(0);
  }
});

test("the 30 yrs preset fills 360 months and the quote renders", async ({ page }) => {
  const f = formOf(page);
  await page.getByRole("group", { name: "Loan term presets" }).getByRole("button", { name: "30 yrs" }).click();
  await expect(f.term).toHaveValue("360");

  await f.amount.fill("250000");
  await f.band.selectOption("Medium");
  const request = page.waitForRequest(`**${QUOTES_PATH}`);
  await f.submit.click();
  expect((await request).postDataJSON()).toEqual({ loanAmount: 250000, loanTermInMonths: 360, riskBand: "MEDIUM" });
  await expectQuote(mainOf(page), "MEDIUM");
});

test("an empty submit shows all three errors, focuses Loan amount and sends nothing", async ({ page }) => {
  const requests = recordQuoteRequests(page);
  const f = formOf(page);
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

test("the amount and term fields only accept numbers, typed or pasted", async ({ page }) => {
  const f = formOf(page);
  await f.amount.fill("$250,000"); // a paste
  await expect(f.amount).toHaveValue("250000");
  await f.amount.clear();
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
    const f = formOf(page);
    await fillForm(f, field === "amount" ? value : "250000", field === "term" ? value : "360", "LOW");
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
  const f = formOf(page);
  await fillForm(f, "250000", "360", "MEDIUM");
  await f.submit.click();
  await hold.reached;

  await expect(f.loading).toBeDisabled();
  await expect(f.submit).toHaveCount(0);
  await expect(f.form).toHaveAttribute("aria-busy", "true");
  await expect(f.generating).toBeVisible();
  await expect(f.idle).toHaveCount(0);

  hold.release();
  await expectQuote(mainOf(page), "MEDIUM");
  await expect(f.submit).toBeEnabled();
  await expect(f.form).toHaveAttribute("aria-busy", "false");
  await expect(f.generating).toHaveCount(0);
});

test("editing after a result marks it stale, and a new submit clears it first", async ({ page }) => {
  const f = formOf(page);
  const stale = f.result.getByText(STALE_NOTE);
  await fillForm(f, "250000", "360", "LOW");
  await f.submit.click();
  await expectQuote(mainOf(page), "LOW");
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
  await expectQuote(mainOf(page), "HIGH");
  await expect(stale).toHaveCount(0);
});

test("a vendor failure shows the error and reference, and Try again recovers", async ({ page }) => {
  // FAILURE_RATE=0 means / can't fail on demand, so the first request is answered by a
  // stub; the retry goes through to the real stack.
  await failNextRequest(page, "e2e-request-id");
  const f = formOf(page);
  await fillForm(f, "250000", "360", "MEDIUM");
  await f.submit.click();

  await expect(f.alert).toContainText(MESSAGES.unavailable);
  await expect(f.alert).toContainText("Reference: e2e-request-id");
  await expect(f.result).toHaveCount(0);
  await expect(f.idle).toHaveCount(0);

  const retried = page.waitForResponse(`**${QUOTES_PATH}`);
  await f.alert.getByRole("button", { name: "Try again" }).click();
  expect((await retried).status()).toBe(200);
  await expectQuote(mainOf(page), "MEDIUM");
  await expect(f.alert).toHaveCount(0);
});

test("an unreachable server shows the generic connection message", async ({ page }) => {
  await page.route(`**${QUOTES_PATH}`, (route) => route.abort("connectionrefused"));
  const f = formOf(page);
  await fillForm(f, "250000", "360", "MEDIUM");
  await f.submit.click();

  await expect(f.alert).toContainText(MESSAGES.generic);
  // No response, so no reference to show.
  await expect(f.alert).not.toContainText("Reference:");
  await expect(f.alert.getByRole("button", { name: "Try again" })).toBeEnabled();
  await expect(f.result).toHaveCount(0);
});

test("Copy quote ID puts the shown Quote ID on the clipboard", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const f = formOf(page);
  await fillForm(f, "250000", "360", "MEDIUM");
  await f.submit.click();
  await expectQuote(mainOf(page), "MEDIUM");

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
  await failNextRequest(page, "e2e-copy-ref");
  const f = formOf(page);
  await fillForm(f, "250000", "360", "MEDIUM");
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
      const f = formOf(page);
      await fillForm(f, "250000", "360", "MEDIUM");
      await f.submit.click();
      await expectQuote(mainOf(page), "MEDIUM");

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
      const f = formOf(page);
      await fillForm(f, "250000", "360", "MEDIUM");
      await f.submit.click();
      await expectQuote(mainOf(page), "MEDIUM");

      const formBox = (await f.form.boundingBox())!;
      const resultBox = (await f.result.boundingBox())!;
      expect(resultBox.y).toBeGreaterThanOrEqual(formBox.y + formBox.height);
      expect(Math.abs(resultBox.x - formBox.x)).toBeLessThanOrEqual(1);
      // No horizontal scroll at phone width.
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
    });
  });
});
