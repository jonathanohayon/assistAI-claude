#!/usr/bin/env bash
# Chromium browser suites in CI, one group per job (the flows take ~8 min in
# a row; one run per suite keeps each under the hard 300 s limit):
#
#   bash scripts/ci/browser-group.sh <group>     run the group's suites
#   bash scripts/ci/browser-group.sh --check     every flow of the repo's runner
#                                                is in exactly one group or in LOCAL_ONLY (exit 1 if not)
#
# Each suite: `timeout 300 node scripts/run-browser-suites.mjs --only <suite>
# --skip-build`, the repo's own runner in standalone mode (its throwaway
# Postgres, mock accounts, every non-local request blocked, its AUTH_SECRET
# scan); the presence controls (00-/01-) run first in every run. The build is
# made once per job before (same clean env as the runner's own build). Every
# suite runs even after a red one; no retry. WebKit stays local.
set -uo pipefail
cd "$(dirname "$0")/../.."
LIMIT=300

# The group → suites map lives in ONE place, scripts/lib/browser-groups.mjs
# (read here and by the local runner's --group; each LOCAL_ONLY reason is
# there too). THE RULE (VP 17/12): these per-group jobs are the pre-merge
# proof; each suite keeps the 300 s hard limit; a group whose flows pass 150 s
# (half) prints an ALERT line, not a failure.
GROUPS_LIB=scripts/lib/browser-groups.mjs

if [ "${1:-}" = "--check" ]; then
  node scripts/run-browser-suites.mjs --list | grep -v "presence control" | awk '{print $1}' | node "$GROUPS_LIB" check
  exit "${PIPESTATUS[3]}"
fi

group="${1:?usage: browser-group.sh <group> | --check}"
suites="$(node "$GROUPS_LIB" suites "$group")" || exit 2
[ -f .next/BUILD_ID ] || { echo "browser-group: no production build (.next/BUILD_ID): build first"; exit 1; }

passed=0; failed=(); total=0; flows_ms=0
for s in $suites; do
  total=$((total + 1))
  out="${RUNNER_TEMP:-/tmp}/browser-$s.out"
  t0=$SECONDS
  # --support-contact-port: the runner starts that second app only before the suite that reads it
  # (scripts/lib/support-contact-app.mjs), stops it right after; every other suite: no-op.
  timeout -k 10 "$LIMIT" node scripts/run-browser-suites.mjs --only "$s" --skip-build --port 3988 --pg-port 21995 --support-contact-port 3989 2>&1 | tee "$out"
  rc="${PIPESTATUS[0]}"
  # The suite's « flows » time (the runner's last line; the presence controls are not in it), red or green.
  f="$(grep -E "^Browser suites: " "$out" | tail -1 | sed -nE 's/.*; flows ([0-9]+(\.[0-9]+)?)s,.*/\1/p')"
  [ -n "$f" ] && flows_ms=$((flows_ms + $(awk -v x="$f" 'BEGIN { printf "%d", x * 1000 }')))
  if [ "$rc" -eq 0 ] && grep -qE "^Browser suites: 0 failed" "$out" && grep -qE "^  passed +$s " "$out"; then
    passed=$((passed + 1)); echo "SUITE passed $s ($((SECONDS - t0))s)"
  else
    [ "$rc" -eq 124 ] && echo "SUITE $s: hard limit ${LIMIT}s reached (timeout)"
    failed+=("$s"); echo "SUITE FAILED $s (exit $rc, $((SECONDS - t0))s)"
  fi
done
echo
flows_s="$(awk -v m="$flows_ms" 'BEGIN { printf "%.1f", m / 1000 }')"
echo "browser group $group: ${passed}/${total} suites passed${failed[*]:+, FAILED: ${failed[*]}}; flows ${flows_s} s (ceiling ${LIMIT} s per suite, alert over 150 s)"
node "$GROUPS_LIB" alert "$group" "$flows_s"
[ "${#failed[@]}" -eq 0 ]
