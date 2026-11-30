#!/usr/bin/env bash
# End-to-end tests against the real compose stack, with FAILURE_RATE=0. Runs the main Playwright
# suite, then restarts web with a wrong vendor key and runs the wrong-key project.
# Always restores the stack with the normal .env afterwards (never takes it down).
# Extra arguments go to the main run, e.g. `e2e/run.sh --headed`.
set -euo pipefail

cd "$(dirname "$0")/.."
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

# The tests need the key to check it never leaks. Like compose, prefer the shell's value over .env.
export VENDOR_API_KEY="${VENDOR_API_KEY:-$(sed -n 's/^VENDOR_API_KEY=//p' .env | tail -n 1)}"
export FAILURE_RATE=0
wrong_key=wrong-key-for-integration-test

# CI runs npm ci beforehand; `playwright install` is a no-op when chromium is present.
[ -d e2e/node_modules ] || npm --prefix e2e ci
(cd e2e && npx playwright install chromium)

docker compose up -d --build --wait

status=0
(cd e2e && npx playwright test --project chromium "$@") || status=$?

WRONG_VENDOR_API_KEY="$wrong_key" \
  docker compose -f docker-compose.yml -f e2e/compose.wrong-key.yml up -d --wait --no-deps web
# Its own report and output dirs, inside the main ones, so the main run's aren't wiped.
(cd e2e && WRONG_VENDOR_API_KEY="$wrong_key" PLAYWRIGHT_HTML_OUTPUT_DIR=playwright-report/wrong-key \
  npx playwright test --project wrong-key --output test-results/wrong-key) || status=$?

exit "$status"
