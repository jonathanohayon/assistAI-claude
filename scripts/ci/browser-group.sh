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
    landing) echo "public-landing modal-trap" ;;
    flows) echo "no-accidental-save silent-save-block scan-x save-bar-390 glow-controls scan-dialog-a11y url-field-focus session-renewal" ;;
    app-shell) echo "app-shell" ;;
    *) return 1 ;;
  esac
}
GROUPS_ALL="focus tile switches landing flows app-shell"

# A suite's extra runner flags. app-shell (suite 95) runs only against a SECOND
# app built from a copy of the tree with the shell's code constant flipped on:
# --app-shell makes that copy, builds it (a second `next build`: ~2–4 min,
# README) and starts it on --app-shell-port; the job's own build stays the
# run's first app (--skip-build). Its hard limit: the suites' 300 s + 300 s
# for that second build (suite_limit).
suite_flags() {
  case "$1" in
    app-shell) echo "--app-shell --app-shell-port 3989" ;;
    *) echo "" ;;
  esac
}
suite_limit() {
  case "$1" in
    app-shell) echo $((LIMIT + 300)) ;;
    *) echo "$LIMIT" ;;
  esac
}
# Flows kept LOCAL (macOS Chromium), each with its reason.
# public-landing runs here: its Linux reading of the 390 select fit (303 px of
# text in 296 px) was a real overflow, fixed by #735. Its opt-in parts stay
# local because the CI run never passes their flags: --captures (screenshots
# for review), --numbers-dry (a second server start) and --engine webkit.
# app-shell (suite 95) runs in CI in its own group (above, suite_flags): its
# --captures part stays local.
LOCAL_ONLY=""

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
  [ "$bad" -eq 0 ] && echo "browser groups: PASS, ${#flows[@]} flows, each in exactly one group or local-only (${LOCAL_ONLY:-none})" || exit 1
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
  # shellcheck disable=SC2046 # the flags are split on purpose (none hold spaces)
  limit="$(suite_limit "$s")"
  timeout -k 10 "$limit" node scripts/run-browser-suites.mjs --only "$s" --skip-build --port 3988 --pg-port 21995 $(suite_flags "$s") 2>&1 | tee "$out"
  rc="${PIPESTATUS[0]}"
  if [ "$rc" -eq 0 ] && grep -qE "^Browser suites: 0 failed" "$out" && grep -qE "^  passed +$s " "$out"; then
    passed=$((passed + 1)); echo "SUITE passed $s ($((SECONDS - t0))s)"
  else
    [ "$rc" -eq 124 ] && echo "SUITE $s: hard limit ${limit}s reached (timeout)"
    failed+=("$s"); echo "SUITE FAILED $s (exit $rc, $((SECONDS - t0))s)"
  fi
done
echo
echo "browser group $group: ${passed}/${total} suites passed${failed[*]:+, FAILED: ${failed[*]}}"
[ "${#failed[@]}" -eq 0 ]
