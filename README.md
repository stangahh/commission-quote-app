# Commission Quote App

A web app for lending staff to get a commission quote from a third-party vendor API, plus a mock of that vendor built from its OpenAPI contract. Everything runs with one `docker compose up`.

## Quick start

Prerequisites: Docker with Compose v2. Node 24 (`.nvmrc`) is only needed to run tests locally.

```sh
cp .env.example .env
docker compose up --build
```

Open http://localhost:3000 for the quote form and http://localhost:3000/scenarios for the demo page. Compose refuses to start without `VENDOR_API_KEY`.

## Architecture

```
Browser ──POST /api/quotes──▶ web (Next.js, :3000, the only published port)
                               │  validates input, holds VENDOR_API_KEY,
                               │  calls the vendor with a timeout and one retry
                               ▼
                POST /quotes + api-key header
                               ▼
                             vendor-edge (Node, internal)
                               │  checks the api-key value (401 if wrong),
                               │  random 503s and latency, demo scenarios
                               ▼
                             vendor-mock (Specmatic, internal)
                                  serves contracts/commission-quote.openapi.yaml
```

- **web** serves the form and posts to its own `POST /api/quotes` route. That route is the only code that knows the vendor key, so the key never reaches the browser. It revalidates input and maps every vendor failure to a stable error code.
- **vendor-edge** exists because Specmatic only checks that `api-key` is present, not its value, and can't fail at random. This small zero-dependency server adds both, then proxies to Specmatic. It only routes `GET /healthz` and `POST /quotes` to a fixed upstream, so it isn't an open proxy.
- **vendor-mock** is Specmatic serving the contract, with one example per risk band.

When the real vendor is ready, pointing `VENDOR_BASE_URL` at it retires both vendor services with no code change.

**Contract-first.** The spec in `contracts/` is the source of truth. `@hey-api/openapi-ts` generates a typed client and zod validators into `web/src/generated/vendor` (committed; regenerate with `npm --prefix web run generate`). CI fails if regenerating changes it, and `typecheck` fails if our input type drifts from the spec.

## Configuration

Set in `.env`; shell exports take precedence.

| Variable | Default | What it does |
| --- | --- | --- |
| `VENDOR_API_KEY` | required | Shared secret web sends and vendor-edge checks. |
| `FAILURE_RATE` | `0.2` | Fraction (0 to 1) of requests vendor-edge fails with 503. |
| `LATENCY_MS_MAX` | `0` | Upper bound of random latency in ms. |
| `VENDOR_TIMEOUT_MS` | `3000` | How long web waits for each vendor attempt. |
| `ENABLE_DEMO_SCENARIOS` | `true` in Compose | Enables `/scenarios`. **Must be `false` against a real vendor.** |

For example, `FAILURE_RATE=0.5 docker compose up` or `LATENCY_MS_MAX=5000 VENDOR_TIMEOUT_MS=1000 docker compose up`.

## The scenarios page

`/scenarios` lets you trigger every outcome on demand instead of waiting for a random failure. Chips at the top pick from 17 scenarios: success for each band, nine vendor failures (slow, flaky once, unavailable, server error, unauthorised, rejected, bad response, empty response, timeout), validation errors, and simulated browser-side failures. Pressing a chip runs it in the same form as `/`, and a card below explains what should happen. Links like `/scenarios?scenario=flaky-once` work.

The route only forwards the `x-mock-scenario` header when the flag is on and the value is allowlisted (`web/src/lib/scenarios.ts`).

## Tests

```sh
npm ci && npm --prefix web ci && npm --prefix vendor-edge ci   # once
```

| Suite | Command | Covers |
| --- | --- | --- |
| web unit (152) | `npm --prefix web test` | Input parsing, vendor client (retries, timeouts, bad responses), route error mapping, form and pages. |
| vendor-edge (35) | `npm --prefix vendor-edge test` | Key check, faults, scenarios, proxy guards. |
| Contracts | `npm run contracts:check` | Spec lint and Specmatic example validation (needs Docker). |
| End-to-end (58 + 2) | `npm run test:integration` | Playwright against the full Compose stack, including a wrong-key run (needs Docker). |

Lint and typecheck: `npm --prefix web run lint`, `npm --prefix web run typecheck`, `npm --prefix vendor-edge run typecheck`.

CI (`.github/workflows/ci.yml`) runs all of these on pushes to `main` and on pull requests.

## Error handling

Errors from `/api/quotes` look like `{ error: { code, message, requestId, fieldErrors? } }`. The UI shows the message, the request ID as a copyable reference and a "Try again" button. Field errors appear on the fields.

| Situation | User sees | Status |
| --- | --- | --- |
| Invalid input in the form | Inline errors, nothing sent | n/a |
| Invalid input reaching the server | Field errors | 400 `INVALID_INPUT` |
| Vendor 400 | "couldn't process these loan details" | 502 `VENDOR_REJECTED` |
| Vendor 401 or 403 | "couldn't connect to the quote service" | 502 `VENDOR_AUTH` |
| Vendor 503 or network error | Retried once, then "temporarily unavailable" | 502 `VENDOR_UNAVAILABLE` |
| Other vendor 5xx | "temporarily unavailable" | 502 `VENDOR_UNAVAILABLE` |
| No reply within `VENDOR_TIMEOUT_MS` | "took too long to respond" | 504 `VENDOR_TIMEOUT` |
| Empty, non-JSON or off-schema vendor reply | "unexpected response" | 502 `VENDOR_BAD_RESPONSE` |
| Anything else | "Something went wrong on our side" | 500 `INTERNAL_ERROR` |

**Retry policy.** `POST /quotes` isn't idempotent, so web retries once, and only on a 503 or network error, where the vendor almost certainly didn't process the request.

**Security.** The key is read at request time in server-only code, never exposed as a `NEXT_PUBLIC_` variable, compared in constant time and never logged. Redirects from the vendor are refused so the key can't follow them. Containers run read-only, non-root, with all capabilities dropped and digest-pinned images.

## Assumptions and limitations

- The mock doesn't calculate anything: it returns a fixed quote per band (LOW 1.5% / $3,750, MEDIUM 2% / $5,000, HIGH 2.75% / $6,875).
- Amounts are AUD, above 0 up to 10,000,000. Terms are 1 to 480 whole months. The fields accept numbers only.
- Specmatic treats amounts under 1 as invalid, so those return `VENDOR_REJECTED`.
- Money is sent as JSON numbers, matching the brief.

## Project structure

```
contracts/          OpenAPI spec and Specmatic examples
vendor-edge/        api-key check, faults and scenarios in front of the mock
web/src/app/        pages and the api/quotes route
web/src/components/ form, result, scenarios page, shared UI
web/src/lib/        input schema, browser client, messages, scenario allowlist
web/src/server/     vendor client, route handler, error mapping, config
e2e/                Playwright suite and run.sh
```

## With more time

- Idempotency keys agreed with the vendor, so retries on 500s and timeouts become safe.
- A circuit breaker, rate limiting, and staff authentication.
- OpenTelemetry tracing and logging of successful retries.
- A secrets manager instead of `.env`.
- Contract tests against the real vendor once it exists.
- Automated accessibility checks and money as integer cents.

## AI usage

I built this with Claude Code as a pair programmer, and I've reviewed and understand all of the code.

I made the main design calls: contract-first with OpenAPI, Specmatic for the mock, a generated typed client, a thin edge service for the key check and failures rather than a separate BFF, Docker Compose, a scenarios page for deterministic errors, and Playwright covering every path. I also directed the UI layout and reviewed each change before it was committed.

Claude Code wrote most of the code and tests to that plan. It tried Specmatic and Hey API hands-on, which is how the quirks above were found, and ran parallel agents for separate parts of the codebase. I used it for review too: an independent review found issues like the edge service's open-proxy risk, followed redirects and stale quotes, and a later pass of three reviewers (app, infra, tests) led to simplifying the code and trimming duplicated tests. I rejected some suggestions, such as removing the wrong-key end-to-end test, which I kept because it is the only full-stack check that a bad key fails safely.

One mistake is visible in the history: commit `3780b78` accidentally included another agent's staged deletion of the old integration tests, which briefly broke CI until the next commit fixed it.
