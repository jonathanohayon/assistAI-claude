#!/usr/bin/env bash
# Runs scripts/tests/campaign-dispatch-others-db.test.ts against a THROWAWAY
# Postgres (127.0.0.1:<free port>, data in the git-ignored .tmp/ folder), then
# stops it: what the dispatcher claims, writes and dials for the campaigns the
# call-centres app has nothing to do with, compared with a recording. Session
# and dial are test doubles (module hooks): nothing is dialled.
# Never uses DATABASE_URL from your shell; clean env (no provider key).
set -euo pipefail
cd "$(dirname "$0")/.."
source scripts/lib/pg-free-port.sh
pick_free_port
pg_layout() {
  TMP=".tmp/campaign-dispatch-others-${PORT}"
  DIR="$TMP/pg"
  PGLOG="$TMP/pg.log"
  URL="postgres://postgres@127.0.0.1:${PORT}/postgres"
  HOOKS="scripts/tests/fixtures/campaigns-plan-gate/hooks.mjs"
  rm -rf "$TMP" && mkdir -p "$TMP"
}
pg_layout
pg_on_exit 'pg_ctl -D "$DIR" -m fast stop >/dev/null 2>&1 || true; rm -rf "$TMP"'
pg_start_throwaway campaign-dispatch-others
[ "$(psql -At "$URL" -c 'select inet_server_port()')" = "$PORT" ]
CLEAN=(env -i "${DB_CLOCK_ENV[@]}" PATH="$PATH" HOME="$HOME")
"${CLEAN[@]}" DATABASE_URL="$URL" node scripts/migrate.mjs >/dev/null
"${CLEAN[@]}" DISPATCH_OTHERS_DB_URL="$URL" DISPATCH_OTHERS_RECORD="${DISPATCH_OTHERS_RECORD:-}" npx tsx --import "./$HOOKS" scripts/tests/campaign-dispatch-others-db.test.ts
