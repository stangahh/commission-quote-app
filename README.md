# Commission Quote App

A web app for lending staff to get a commission quote from a third-party vendor API, plus a mock of that vendor built from its OpenAPI contract. Specmatic serves the contract, a small edge service adds the api-key check and failures, and the Next.js app calls it through a client generated from the same spec. Everything runs with one `docker compose up`.

## Architecture

```
 Browser
    │  POST /api/quotes  (our own API, no key)
    ▼
┌───────────────────────────────────────────┐
│ web  (Next.js 16, port 3000, published)   │
│  • /  quote form    /scenarios  demo page │
│  • POST /api/quotes route handler         │
│    validates input, holds VENDOR_API_KEY, │
│    calls the vendor with timeout + retry  │
└───────────────────────────────────────────┘
    │  POST /quotes  + api-key header
    ▼
┌───────────────────────────────────────────┐
│ vendor-edge  (Node, port 8081, internal)  │
│  • checks api-key value (401 if wrong)    │
│  • random 503s and latency                │
│  • deterministic x-mock-scenario replies  │
└───────────────────────────────────────────┘
    │  proxied to a fixed origin
    ▼
┌───────────────────────────────────────────┐
│ vendor-mock  (Specmatic 2.57.0, port 9000,│
│  internal) serves the OpenAPI contract    │
└───────────────────────────────────────────┘
```

**web** serves the form at `/` and a demo page at `/scenarios`. Both post to our `POST /api/quotes` route, the only code that knows the vendor key. It revalidates input, calls the vendor and maps every failure to a stable error code. There's no separate BFF or nginx: the route handler already runs server-side, so it keeps the key off the browser.

**vendor-edge** exists because Specmatic checks that `api-key` is present, not its value, and can't fail at random. This zero-dependency Node server checks the key, injects faults, answers demo scenarios and proxies to Specmatic. It routes only `GET /healthz` and `POST /quotes`, always targets its configured upstream (so it isn't an open proxy), returns 400 for an unparseable request target and strips hop-by-hop headers. Pointing `VENDOR_BASE_URL` at the real vendor retires both vendor services with no code change.

**vendor-mock** is Specmatic serving `contracts/commission-quote.openapi.yaml`. Only web publishes a port.

## Contract-first

- **Mock.** The examples in `contracts/commission-quote.openapi_examples/` are partial, one per risk band, matching on `riskBand` and the presence of `api-key`. Specmatic still validates everything else against the schema. `"(number)"` wildcards were rejected because they bypass that validation.
- **Client.** `@hey-api/openapi-ts` (pinned to 0.99.0, pre-1.0) generates a typed fetch client and zod validators into `web/src/generated/vendor`. It's committed; regenerate with `npm --prefix web run generate`. CI fails if regenerating changes it.
- **Compile-time check.** The generated `createQuote` takes our `QuoteInput` type as its body, so `typecheck` fails if the spec and our validation drift.

Our browser-facing API (`web/src/lib/quote-api.ts`) is deliberately separate from the vendor contract.

## Quick start

Prerequisites: Docker with Compose v2. Node 24 (`.nvmrc`) is only needed for local commands.

```sh
cp .env.example .env
docker compose up --build
```

Open http://localhost:3000 and http://localhost:3000/scenarios. Compose refuses to start without `VENDOR_API_KEY`.

### Configuration

Set these in `.env`; shell exports take precedence.

| Variable | Default | What it does |
| --- | --- | --- |
| `VENDOR_API_KEY` | required (`.env.example`: `local-dev-key-change-me`) | Shared secret web sends and vendor-edge checks. |
| `FAILURE_RATE` | `0.2` | Fraction (0 to 1) of non-scenario requests vendor-edge fails with 503. |
| `LATENCY_MS_MAX` | `0` | Upper bound of random latency in ms (0 disables it). |
| `VENDOR_TIMEOUT_MS` | `3000` | How long web waits for each vendor attempt. |
| `ENABLE_DEMO_SCENARIOS` | `true` in Compose, off otherwise | Enables `/scenarios` and forwarding of `x-mock-scenario`. **Must be `false` against a real vendor.** |
| `SCENARIO_SLOW_MS`, `SCENARIO_TIMEOUT_MS` | `1500`, `10000` | Delays for the `slow` and `timeout` scenarios, set in vendor-edge's config only. Keep the latter above `VENDOR_TIMEOUT_MS`. |

For more failures on `/`, try `FAILURE_RATE=0.5 docker compose up` or `LATENCY_MS_MAX=5000 VENDOR_TIMEOUT_MS=1000 docker compose up`.

**Container hardening.** Every service is read-only with `cap_drop: [ALL]`, `no-new-privileges` and a non-root user (Specmatic via `java -jar`, as its wrapper script is root-only). Images are digest-pinned, app files root-owned, and tmpfs mounted only where a runtime writes.

### Running web without Docker

For fast UI iteration, run `next dev` with vendor-edge's port published for this run:

```sh
npm --prefix web ci
docker compose run --rm --build -p 8081:8081 vendor-edge      # terminal 1, reads the key from .env
VENDOR_API_KEY=local-dev-key-change-me ENABLE_DEMO_SCENARIOS=true \
  npm --prefix web run dev                                     # terminal 2
```

Stop with Ctrl+C, then `docker compose down`.

## The scenarios page

`/scenarios` returns 404 unless `ENABLE_DEMO_SCENARIOS=true`. The page has three stacked sections. At the top, compact chips pick from 17 entries (`web/src/components/scenario-catalogue.ts`) in four rows: **Success** (three bands) and **Vendor** (nine failure modes) through the real stack, **Validation** (client and server), and **Simulated** (server unreachable, server crash, gateway HTML page), which replace `fetch` in the browser because they can't be triggered on demand. In the middle, the quote form and its outcome appear exactly as on `/`. Below that, a details card shows the scenario name, "What happens", "Expected outcome" and the request details (request ID and vendor attempts).

Pressing a chip runs that scenario straight away, and pressing the selected chip again re-runs it. Deep links such as `/scenarios?scenario=flaky-once` select the entry but stay idle until a chip is pressed, as does the first render.

For vendor entries the browser sends `x-mock-scenario`. The route forwards it only when the flag is on and the value is allowlisted (`web/src/lib/scenarios.ts`), sends its request ID as `x-request-id` (reused on the retry) and returns `x-vendor-attempts`. vendor-edge deterministically answers `slow`, `flaky-once`, `unavailable`, `server-error`, `unauthorized`, `rejected`, `bad-response`, `empty-response` and `timeout`.

On both pages the form and outcome sit side by side, keeping the result above the fold, and stack on narrow screens (a container query). Term presets (5 to 30 yrs) fill the months field. A reusable `CopyButton` copies the Quote ID, the error reference and the request details reference to the clipboard.

## Tests

Install once: `npm ci && npm --prefix web ci && npm --prefix vendor-edge ci`.

| Suite | Command | Covers |
| --- | --- | --- |
| web: Vitest, Testing Library (152) | `npm --prefix web test` | Input parsing; vendor client against a real HTTP stub (retries, 4xx, 204, malformed 200s, redirects); route error mapping and scenario forwarding; form; both pages. |
| vendor-edge: `node:test` (35) | `npm --prefix vendor-edge test` | Config, key check, faults, scenarios, open-proxy guards, header stripping. |
| Contracts | `npm run contracts:check` | Redocly lint (`lint:spec`) and Specmatic example validation (needs Docker). |
| Playwright (58 plus 2 wrong-key, needs Docker) | `npm run test:integration` | Below. |

`npm run test:integration` runs `e2e/run.sh`, which creates `.env` if missing, installs Chromium if needed and starts the stack with `FAILURE_RATE=0`. Its specs cover the API (`api`: each band, 400s, and status, code and attempts per vendor scenario), `/` (`happy-path`: bands, presets, numeric-only input, validation, loading, stale quotes, Try again, copy buttons, desktop and phone layout), every catalogue entry by chip and deep link (`scenarios`), and a wrong key giving `502 VENDOR_AUTH` (`wrong-key`). Shared helpers live in `e2e/tests/support.ts`, and a fixture checks that no response, including JS bundles, contains the key. On exit the script restores the stack with your normal `.env` rather than taking it down. Report: `npx --prefix e2e playwright show-report e2e/playwright-report`.

Typecheck and lint: `npm --prefix web run typecheck`, `npm --prefix web run lint`, `npm --prefix vendor-edge run typecheck`.

CI (GitHub Actions, `.github/workflows/ci.yml`) runs on pushes to `main` and on pull requests, caching npm by `**/package-lock.json`: contract checks; vendor-edge typecheck and tests; web codegen drift check, lint, typecheck, tests and build; then Playwright, uploading the report on failure.

## Error handling and edge cases

Errors from `/api/quotes` look like `{ error: { code, message, requestId, fieldErrors? } }` with an `x-request-id` header. The UI shows the message, the request ID as a "Reference" and a "Try again" button, except for field errors, which appear on the fields.

| Situation | User sees | `/api/quotes` status |
| --- | --- | --- |
| Invalid form input (empty or out of range; the fields accept numbers only) | Inline errors, nothing sent | n/a |
| Invalid input, malformed JSON or unknown scenario reaching the server | Field errors or message | 400 `INVALID_INPUT` |
| Vendor 400 | "couldn't process these loan details" | 502 `VENDOR_REJECTED` |
| Vendor 401 or 403 | "couldn't connect to the quote service" (no mention of the key) | 502 `VENDOR_AUTH` |
| Vendor 503, network error, or redirect (refused, so the key can't follow it) | Retried once after 200 ms, then "temporarily unavailable" | 200 or 502 `VENDOR_UNAVAILABLE` |
| Other vendor 5xx | "temporarily unavailable" (not retried) | 502 `VENDOR_UNAVAILABLE` |
| No reply within `VENDOR_TIMEOUT_MS` | "took too long to respond" (not retried) | 504 `VENDOR_TIMEOUT` |
| Vendor 2xx that's empty, 204, not JSON or off-schema | "unexpected response" | 502 `VENDOR_BAD_RESPONSE` |
| Anything unexpected, including bad config | "Something went wrong on our side" | 500 `INTERNAL_ERROR` |
| Our server unreachable, or a non-JSON reply | "Couldn't reach the server" | n/a |

A new request clears the previous quote, and editing a field marks a shown quote as out of date.

**Retry policy.** `POST /quotes` isn't idempotent, so web retries once, only on a 503 or network error, where the vendor almost certainly didn't process the request. A 500 may have done partial work, a timeout has used the time budget, and a 4xx won't change. Each attempt gets its own timeout.

**Security.** The key is read at request time in `server-only` modules, never a `NEXT_PUBLIC_` variable, and compared with `crypto.timingSafeEqual`. It's never logged; config errors name the variable, not its value. web logs one JSON line per failure and never logs request bodies. Only the three contract fields reach the browser.

## Assumptions and known limitations

- **The mock doesn't compute.** It returns the same quote per band (same `quoteId`) whatever the amount and term: LOW 1.5% / $3,750, MEDIUM 2% / $5,000, HIGH 2.75% / $6,875.
- **Input limits are our choice.** The contract allows an amount above 0 up to 10,000,000 and a term of 1 to 480 whole months. Amounts are AUD. The fields accept numbers only (digits, plus one decimal point to 2 places for the amount), so a pasted "$250,000" becomes 250000.
- **Specmatic quirks.** It treats `exclusiveMinimum: true` with `minimum: 0` as `>= 1` (amounts under 1 give `VENDOR_REJECTED`), doesn't enforce `type: integer` (our validation does), returns `text/plain` 400s (harmless, web classifies by status) and re-serialises numbers (`5000.0`). It runs non-strict because strict-mode messages were misleading.
- **Successful retries aren't logged**, and money is JSON numbers, matching the brief.
- **`outputFileTracingRoot` is pinned to `web/`** because of the root lockfile.

## Project structure

```
.
├── contracts/                  OpenAPI spec and Specmatic examples (source of truth)
├── vendor-edge/src, test/      api-key check, faults and scenarios in front of the mock
├── web/src/
│   ├── app/                    /, /scenarios, api/quotes/route.ts
│   ├── components/             QuoteForm, Field, QuoteResult, Diagnostics, CopyButton,
│   │                           ScenarioExplorer, scenario catalogue, SiteNav
│   ├── lib/                    input parsing and schema, fetchQuote client, shared messages,
│   │                           scenario allowlist
│   ├── server/                 vendor client, route handler, error mapping, config
│   └── generated/vendor/       generated client and zod validators (committed, don't edit)
├── e2e/                        Playwright suite and run.sh
├── docs/challenge-brief.md
├── docker-compose.yml
└── .github/workflows/ci.yml
```

## With more time

- Idempotency keys agreed with the vendor, so retries on 500s and timeouts become safe.
- A circuit breaker, so an outage fails fast.
- Rate limiting, and staff authentication and authorisation (anyone who can reach the app can request quotes).
- Logging of successful retries, and OpenTelemetry tracing across web and the vendor.
- A secrets manager (for example AWS Secrets Manager) instead of `.env`.
- Specmatic contract tests against the real vendor, to catch drift.
- Automated accessibility checks (axe) in Playwright.
- Money as integer cents or decimal strings.

## AI usage

<!-- TODO(author): personalise this section in your own words before submitting -->

I built this with Claude Code (Anthropic's Opus model) as a pair programmer.

I directed the key decisions: contract-first OpenAPI, Specmatic for the mock, a generated typed client, containerisation, no separate BFF or nginx, incremental commits, a scenarios page with deterministic errors, Playwright for every path, and the UI layout. I reviewed each step.

Claude Code drafted the plan, researched Specmatic and Hey API by running them (which is how the quirks above were found), ran parallel subagents per component and verified each step before committing. An independent code review found the vendor-edge open-proxy and crash paths, unvalidated empty responses, followed redirects and stale quotes, all fixed in later commits. Near the end, three adversarial reviewers looked separately at the app code, the infrastructure and the tests. I applied most findings: shared messages and a single `fetchQuote` client, a trimmed vendor-edge, and slimmer suites (190 to 152 web tests, 80 to 58 Playwright tests) that still cover every fixed bug and brief requirement. I rejected some on purpose, such as dropping the wrong-key flow, which I kept because it is the only end-to-end check that a bad key fails safely.

The commit history shows each step, including one mistake fixed forward: `3780b78` accidentally swept in another agent's staged deletion of the old integration tests, which briefly broke CI until the Playwright suite landed in the next commit.

All the code has been reviewed and I own it.
