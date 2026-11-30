#!/usr/bin/env bash
# End-to-end tests against the real compose stack (web -> vendor-edge -> Specmatic mock).
#   1. builds and starts the stack with FAILURE_RATE=0, so vendor-edge never fails at random;
#   2. runs the main Playwright suite (UI on / and /scenarios, plus the API tests);
#   3. restarts web alone with a wrong vendor key and runs the wrong-key project
#      (expects 502 VENDOR_AUTH from the real api-key check).
#
# On exit, always, pass or fail: brings the stack back up with the normal env (.env, so
# FAILURE_RATE and the real key as you had them), so a browser on localhost:3000 keeps
# working. It never takes the stack down. Exits with the tests' status.
# Extra arguments go to the main Playwright run, e.g. `e2e/run.sh --headed`.
set -euo pipefail

cd "$(dirname "$0")/.."
here=e2e

[ -f .env ] || cp .env.example .env

restore() {
  local status=$?
  echo "Restoring the stack with the normal env (.env)..."
  # A plain env, not this script's FAILURE_RATE=0 and wrong key.
  env -u FAILURE_RATE -u WRONG_VENDOR_API_KEY docker compose up -d --wait --remove-orphans ||
    status=1
  exit "$status"
}
trap restore EXIT

# The tests need the key to check it never leaks. Like compose, prefer the shell's value
# over .env. FAILURE_RATE=0 overrides .env for compose, and tells the tests it was set.
if [ -z "${VENDOR_API_KEY:-}" ]; then
  VENDOR_API_KEY="$(sed -n 's/^VENDOR_API_KEY=//p' .env | tail -n 1)"
fi
export VENDOR_API_KEY
export FAILURE_RATE=0
wrong_key=wrong-key-for-integration-test

# Install the test deps when missing (CI runs npm ci beforehand). `playwright install` is a
# no-op when the pinned chromium is already there.
[ -d "$here/node_modules" ] || npm --prefix "$here" ci
(cd "$here" && npx playwright install chromium)

docker compose up -d --build --wait

status=0
(cd "$here" && npx playwright test --project chromium "$@") || status=$?

WRONG_VENDOR_API_KEY="$wrong_key" \
  docker compose -f docker-compose.yml -f "$here/compose.wrong-key.yml" up -d --wait --no-deps web
# Its own report and output dirs, inside the main ones, so the main run's aren't wiped.
(cd "$here" && WRONG_VENDOR_API_KEY="$wrong_key" \
  PLAYWRIGHT_HTML_OUTPUT_DIR=playwright-report/wrong-key \
  npx playwright test --project wrong-key --output test-results/wrong-key) || status=$?

exit "$status"
