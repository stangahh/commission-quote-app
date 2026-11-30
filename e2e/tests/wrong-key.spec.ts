import { test as apiTest } from "@playwright/test";
import { expect, expectApiNoKeyLeak, gotoHydrated, QUOTES_PATH, test, VALID_MEDIUM } from "./support";

// The real api-key check, end to end: web restarted with a key vendor-edge doesn't accept
// (compose.wrong-key.yml). run.sh brings that stack up and runs this as the wrong-key project
// after the main suite. Skipped anywhere WRONG_VENDOR_API_KEY isn't set.

const WRONG_KEY = process.env.WRONG_VENDOR_API_KEY;
const AUTH_MESSAGE = "We couldn't connect to the quote service. Please contact support if this continues.";

// Plain Playwright test: it has no page, so the page-level leak guard doesn't apply; it
// checks the response directly instead.
apiTest("the API reports a wrong vendor key as 502 VENDOR_AUTH without leaking either key", async ({
  request,
}) => {
  apiTest.skip(!WRONG_KEY, "needs the wrong-key stack; run e2e/run.sh");
  const res = await request.post(QUOTES_PATH, { data: VALID_MEDIUM });
  expect(res.status(), await res.text()).toBe(502);
  const { error } = await res.json();
  expect(error.code).toBe("VENDOR_AUTH");
  expect(error.message).toBe(AUTH_MESSAGE);
  // A 401 isn't retried.
  expect(res.headers()["x-vendor-attempts"]).toBe("1");
  await expectApiNoKeyLeak(res); // the real key
  await expectApiNoKeyLeak(res, WRONG_KEY); // and the one web sent
});

// The page-level leak guard (support.ts) applies here, for the real key.
test("the form shows the auth message", async ({ page }) => {
  test.skip(!WRONG_KEY, "needs the wrong-key stack; run e2e/run.sh");
  await gotoHydrated(page, "/");
  await page.getByLabel("Loan amount").fill("250000");
  await page.getByLabel("Loan term (months)").fill("360");
  await page.getByLabel("Risk band").selectOption("Medium");
  await page.getByRole("button", { name: "Generate Quote" }).click();
  // Scoped to main: Next's route announcer is also role="alert".
  const alert = page.getByRole("main").getByRole("alert");
  await expect(alert.getByText(AUTH_MESSAGE, { exact: true })).toBeVisible();
  await expect(alert).toContainText(/Reference: [0-9a-f-]{36}/);
});
