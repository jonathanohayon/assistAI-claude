#!/usr/bin/env bash
# The two unit test files with a case that needs a real server, run where the
# Postgres binaries are on PATH (`npm test` runs them without). Such a case
# prints one "ok: real Postgres" line; without that line this fails: a skip is
# never a pass.
#
#   bash scripts/ci/server-cases.sh
set -uo pipefail
cd "$(dirname "$0")/../.."
failed=0
for t in db-suites-clock db-suites-free-port; do
  out="$(npx tsx "scripts/tests/$t.test.ts" 2>&1)"
  rc=$?
  printf '%s\n' "$out"
  if [ "$rc" -ne 0 ]; then
    echo "server-cases: FAIL, $t (exit $rc)"
    failed=1
  elif ! grep -q '^ok: real Postgres ' <<<"$out"; then
    echo "server-cases: FAIL, $t did not run its real-server case"
    failed=1
  else
    echo "server-cases: PASS, $t"
  fi
done
exit "$failed"
