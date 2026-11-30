#!/usr/bin/env bash
# End-to-end tests against the real compose stack (web -> vendor-edge -> Specmatic mock).
#   1. smoke tests with FAILURE_RATE=0, so vendor-edge never fails at random;
#   2. web alone restarted with a wrong vendor key, expecting 502 VENDOR_AUTH.
# The stack is always torn down on exit, and the script exits with the tests' status.
set -euo pipefail

cd "$(dirname "$0")/../.."
here=tests/integration

[ -f .env ] || cp .env.example .env

# The tests need the key to check it never leaks. Like compose, prefer the shell's value
# over .env. FAILURE_RATE=0 overrides .env for compose, and tells the tests it was set.
if [ -z "${VENDOR_API_KEY:-}" ]; then
  VENDOR_API_KEY="$(sed -n 's/^VENDOR_API_KEY=//p' .env | tail -n 1)"
fi
export VENDOR_API_KEY
export FAILURE_RATE=0
export WRONG_VENDOR_API_KEY=wrong-key-for-integration-test

trap 'docker compose down --remove-orphans' EXIT

docker compose up -d --build --wait

status=0
node --test "$here/smoke.test.ts" || status=$?

if [ "$status" -eq 0 ]; then
  docker compose -f docker-compose.yml -f "$here/compose.wrong-key.yml" up -d --wait --no-deps web
  node --test "$here/vendor-auth.test.ts" || status=$?
fi

exit "$status"
