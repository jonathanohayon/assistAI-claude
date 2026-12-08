#!/usr/bin/env bash
# Runs scripts/tests/campaign-capture-db.test.ts against a THROWAWAY Postgres
# (127.0.0.1:<free port>, data in the git-ignored .tmp/ folder), then stops it:
#   1. the PINNED base tree (CAMPAIGN_CAPTURE_BASE_REF, below): POST and the
#      cron tick through the base's handlers → snapshot;
#   2. this branch: OFF identical to the snapshot, then ON / write-once / errors.
# Needs initdb/pg_ctl on PATH. Never reads origin/main (a moving ref: once the
# change merged, main == branch and the comparison proved nothing). Never uses DATABASE_URL
# from your shell; runs with a clean env (no provider key is visible).
set -euo pipefail
cd "$(dirname "$0")/.."
source scripts/lib/pg-free-port.sh
pick_free_port
pg_layout() {
  TMP=".tmp/campaign-capture-${PORT}"
  DIR="$TMP/pg"
  PGLOG="$TMP/pg.log"
  URL="postgres://postgres@127.0.0.1:${PORT}/postgres"
  MAIN="$TMP/main-tree"
  SNAP="$PWD/$TMP/main-snapshot.json"
  rm -rf "$TMP" && mkdir -p "$TMP"
}
pg_layout
pg_on_exit 'pg_ctl -D "$DIR" -m fast stop >/dev/null 2>&1 || true; rm -rf "$TMP"'
pg_start_throwaway campaign-capture
[ "$(psql -At "$URL" -c 'select inet_server_port()')" = "$PORT" ]
env -i "${DB_CLOCK_ENV[@]}" PATH="$PATH" HOME="$HOME" DATABASE_URL="$URL" node scripts/migrate.mjs

# #284's base (bf9d332, the #282 merge, #284's branch base = the main it was
# proven on; its merge's first parent 868a612 had also taken #283, calls
# outcome filter, unrelated); proves campaign capture (CAMPAIGN_CAPTURE off)
# leaves the campaign-result POST and the cron tick byte-identical to the
# main before capture existed. Override with CAMPAIGN_CAPTURE_BASE_REF=<sha>.
BASE_REF="${CAMPAIGN_CAPTURE_BASE_REF:-bf9d3320728f7688d5eb61d711f9bf61fc7afddb}"
echo "== 1. base ${BASE_REF:0:8} handler"
mkdir -p "$MAIN"
git archive "$BASE_REF" | tar -x -C "$MAIN"
ln -s "$PWD/node_modules" "$MAIN/node_modules"
cp scripts/tests/campaign-capture-db.test.ts "$MAIN/scripts/tests/"
(cd "$MAIN" && env -i "${DB_CLOCK_ENV[@]}" PATH="$PATH" HOME="$HOME" CAPTURE_DB_TEST_URL="$URL" CAPTURE_DB_PHASE=main \
  CAPTURE_DB_SNAPSHOT="$SNAP" npx tsx scripts/tests/campaign-capture-db.test.ts)
echo "== 2. this branch"
env -i "${DB_CLOCK_ENV[@]}" PATH="$PATH" HOME="$HOME" CAPTURE_DB_TEST_URL="$URL" CAPTURE_DB_PHASE=branch \
  CAPTURE_DB_SNAPSHOT="$SNAP" npx tsx scripts/tests/campaign-capture-db.test.ts
