import {
  apiTest,
  expect,
  expectApiNoKeyLeak,
  fillForm,
  form,
  gotoHydrated,
  MESSAGES,
  QUOTES_PATH,
  test,
  VALID_MEDIUM,
} from "./support";

// The real api-key check, end to end: web restarted with a key vendor-edge doesn't accept
// (compose.wrong-key.yml). run.sh brings that stack up and runs this as the wrong-key project
// after the main suite. Skipped anywhere WRONG_VENDOR_API_KEY isn't set.

const WRONG_KEY = process.env.WRONG_VENDOR_API_KEY;

// The apiTest fixture checks the real key; the key web sent is checked here.
apiTest("the API reports a wrong vendor key as 502 VENDOR_AUTH without leaking either key", async ({ api }) => {
  apiTest.skip(!WRONG_KEY, "needs the wrong-key stack; run e2e/run.sh");
  const res = await api.post(QUOTES_PATH, { data: VALID_MEDIUM });
  expect(res.status(), await res.text()).toBe(502);
  const { error } = await res.json();
  expect(error.code).toBe("VENDOR_AUTH");
  expect(error.message).toBe(MESSAGES.auth);
  // A 401 isn't retried.
  expect(res.headers()["x-vendor-attempts"]).toBe("1");
  await expectApiNoKeyLeak(res, WRONG_KEY);
});

// The page-level leak guard (support.ts) applies here, for the real key.
test("the form shows the auth message", async ({ page }) => {
  test.skip(!WRONG_KEY, "needs the wrong-key stack; run e2e/run.sh");
  await gotoHydrated(page, "/");
  const f = form(page.getByRole("main"));
  await fillForm(f, "250000", "360", "MEDIUM");
  await f.submit.click();
  await expect(f.alert.getByText(MESSAGES.auth, { exact: true })).toBeVisible();
  await expect(f.alert).toContainText(/Reference: [0-9a-f-]{36}/);
});
