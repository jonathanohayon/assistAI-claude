#!/bin/bash
# Records scripts/tests/fixtures/agent-routes-worker-bytes.main-<sha>.json FROM
# MAIN'S CODE (W2): checks out the pinned SHA in a throw-away worktree (removed
# by trap), runs scripts/tests/agent-routes-worker-bytes.test.ts there in record
# mode, and writes the fixture into this tree. No DB, no network.
#
#   bash scripts/agent-routes-worker-bytes-record.sh   # main 3718869 (#613), pinned
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
SHA="37188698c70b4c8dd00c88331c90980ba93342f7"
OUT="$ROOT/scripts/tests/fixtures/agent-routes-worker-bytes.main-3718869.json"
WT="$(mktemp -d "${TMPDIR:-/tmp}/worker-bytes-3718869.XXXXXX")"
cleanup() {
  rm -f "$WT/node_modules"
  git -C "$ROOT" worktree remove --force "$WT" 2>/dev/null || rm -rf "$WT"
  git -C "$ROOT" worktree prune
}
trap cleanup EXIT
git -C "$ROOT" worktree add --detach "$WT" "$SHA" >/dev/null
# The test file itself (it only imports main's routes and lib/google.ts).
cp "$ROOT/scripts/tests/agent-routes-worker-bytes.test.ts" "$WT/scripts/tests/"
# Main's code runs with this tree's installed packages (never committed: the worktree is removed).
ln -s "$ROOT/node_modules" "$WT/node_modules"
( cd "$WT" && TZ=UTC RECORD_FIXTURE_TO="$OUT" npx tsx scripts/tests/agent-routes-worker-bytes.test.ts )
echo "fixture from $(git -C "$ROOT" rev-parse "$SHA"): $OUT"
