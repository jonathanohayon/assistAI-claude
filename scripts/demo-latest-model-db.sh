#!/usr/bin/env bash
# The landing demo's OpenAI model follows the call rule
# (lib/openai-latest-model.ts): runs scripts/tests/demo-latest-model-db.test.ts
# against a THROWAWAY Postgres (127.0.0.1:<free port>, data in the git-ignored
# .tmp/ folder), then stops it:
#   1. "main" = a throwaway `git worktree` of the PINNED pre-change commit
#      BASE_SHA (never origin/main: a DB suite must not depend on what main
#      holds today), removed on exit: the demo session bodies → snapshot;
#   2. this branch: real catalogue, mock latest and resolver throw, each
#      against that snapshot (see the test's header).
# The provider is a local recorder the test starts (placeholder keys); the
# session is a test double (the demo-sheet module hooks). Never uses
# DATABASE_URL from your shell; clean env, so no provider credential is visible.
set -euo pipefail
cd "$(dirname "$0")/.."
source scripts/lib/pg-free-port.sh
pick_free_port
pg_layout() {
  TMP=".tmp/demo-latest-model-${PORT}"
  DIR="$TMP/pg"
  BASE="postgres://postgres@127.0.0.1:${PORT}"
  URL="$BASE/postgres"
  SNAP="$PWD/$TMP/main-snapshot.json"
  HOOKS="scripts/tests/fixtures/demo-sheet/hooks.mjs"
  TEST="scripts/tests/demo-latest-model-db.test.ts"
  MAIN_WT="$TMP/main"
  rm -rf "$TMP" && mkdir -p "$TMP"
}
pg_layout
pg_on_exit 'pg_ctl -D "$DIR" -m fast stop >/dev/null 2>&1 || true; git worktree remove --force "$MAIN_WT" >/dev/null 2>&1 || true; git worktree prune >/dev/null 2>&1 || true; rm -rf "$TMP"'
pg_start_throwaway demo-latest-model
[ "$(psql -At "$URL" -c 'select inet_server_port()')" = "$PORT" ]
CLEAN=(env -i "${DB_CLOCK_ENV[@]}" PATH="$PATH" HOME="$HOME" LANG=en_US.UTF-8)

fresh_db() {
  psql -X -q -At "$URL" -c "CREATE DATABASE $1"
  "${CLEAN[@]}" DATABASE_URL="$BASE/$1" node scripts/migrate.mjs >/dev/null
}

echo "== 1. baseline: the pinned pre-change main"
# The branch base of feat/demo-latest-model (a46687d, the #609 merge): the demo
# still runs the demo account's stored model as is. Full SHA, pinned.
BASE_SHA="a46687d3d0a40ef00b19bbc847dd5ba9caee120c"
MAIN_SHA="$(git rev-parse --verify "${BASE_SHA}^{commit}")"
git worktree add --detach "$MAIN_WT" "$MAIN_SHA" >/dev/null 2>&1
ln -s "$PWD/node_modules" "$MAIN_WT/node_modules"
cp "$TEST" "$MAIN_WT/scripts/tests/"
fresh_db snapmain
(cd "$MAIN_WT" && "${CLEAN[@]}" DEMO_LATEST_DB_URL="$BASE/snapmain" DEMO_LATEST_PHASE=main \
  DEMO_LATEST_SNAPSHOT="$SNAP" npx tsx --import "./$HOOKS" "$TEST")
echo "== 2. this branch (the working tree)"
fresh_db branch
"${CLEAN[@]}" DEMO_LATEST_DB_URL="$BASE/branch" DEMO_LATEST_PHASE=branch \
  DEMO_LATEST_SNAPSHOT="$SNAP" npx tsx --import "./$HOOKS" "$TEST"
