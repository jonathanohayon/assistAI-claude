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

group_suites() {
  case "$1" in
    focus) echo "focus-visible" ;;
    tile) echo "tile-open" ;;
    switches) echo "switches" ;;
    landing) echo "modal-trap" ;;
    flows) echo "no-accidental-save silent-save-block scan-x save-bar-390 glow-controls scan-dialog-a11y url-field-focus session-renewal" ;;
    *) return 1 ;;
  esac
}
GROUPS_ALL="focus tile switches landing flows"
# Flows kept LOCAL (macOS Chromium), each with its reason. public-landing
# measures rendered text widths against fixed room (the 390 select fit) and
# those widths come from the platform's fonts: on the Linux runner the first
# run measured the sample label at 303 px for 296 px of room, while macOS
# passes. Not faked green here; the Linux reading is reported as a finding.
# app-shell (suite 95) runs only against a SECOND app built from a copy of the
# tree with the shell's code constant flipped on (run-browser-suites.mjs
# --app-shell, a second full build, or --app-shell-base-url); the CI jobs
# build once and start no such app.
LOCAL_ONLY="public-landing app-shell"

if [ "${1:-}" = "--check" ]; then
  flows=()
  while IFS= read -r f; do [ -n "$f" ] && flows+=("$f"); done < <(node scripts/run-browser-suites.mjs --list | grep -v "presence control" | awk '{print $1}')
  listed=()
  for g in $GROUPS_ALL; do for s in $(group_suites "$g"); do listed+=("$s"); done; done
  for s in $LOCAL_ONLY; do listed+=("$s"); done
  bad=0
  for f in ${flows[@]+"${flows[@]}"}; do
    n=0; for s in "${listed[@]}"; do [ "$s" = "$f" ] && n=$((n + 1)); done
    [ "$n" -eq 1 ] || { echo "FAIL browser flow $f is in $n CI groups (scripts/ci/browser-group.sh)"; bad=1; }
  done
  for s in "${listed[@]}"; do
    n=0; for f in ${flows[@]+"${flows[@]}"}; do [ "$s" = "$f" ] && n=1; done
    [ "$n" -eq 1 ] || { echo "FAIL CI group names $s, not a flow of the runner"; bad=1; }
  done
  [ "${#flows[@]}" -gt 0 ] || { echo "FAIL the runner listed no flow"; bad=1; }
  [ "$bad" -eq 0 ] && echo "browser groups: PASS, ${#flows[@]} flows, each in exactly one group or local-only ($LOCAL_ONLY)" || exit 1
  exit 0
fi

group="${1:?usage: browser-group.sh <group> | --check}"
suites="$(group_suites "$group")" || { echo "unknown group: $group (groups: $GROUPS_ALL)"; exit 2; }
[ -f .next/BUILD_ID ] || { echo "browser-group: no production build (.next/BUILD_ID): build first"; exit 1; }

passed=0; failed=(); total=0
for s in $suites; do
  total=$((total + 1))
  out="${RUNNER_TEMP:-/tmp}/browser-$s.out"
  t0=$SECONDS
  timeout -k 10 "$LIMIT" node scripts/run-browser-suites.mjs --only "$s" --skip-build --port 3988 --pg-port 45995 2>&1 | tee "$out"
  rc="${PIPESTATUS[0]}"
  if [ "$rc" -eq 0 ] && grep -qE "^Browser suites: 0 failed" "$out" && grep -qE "^  passed +$s " "$out"; then
    passed=$((passed + 1)); echo "SUITE passed $s ($((SECONDS - t0))s)"
  else
    [ "$rc" -eq 124 ] && echo "SUITE $s: hard limit ${LIMIT}s reached (timeout)"
    failed+=("$s"); echo "SUITE FAILED $s (exit $rc, $((SECONDS - t0))s)"
  fi
done
echo
echo "browser group $group: ${passed}/${total} suites passed${failed[*]:+, FAILED: ${failed[*]}}"
[ "${#failed[@]}" -eq 0 ]
