#!/usr/bin/env bash
# The voice PICKER on the engine the calls really run on (the engine override
# and the ENGINE × LANGUAGE fallback included), against a THROWAWAY Postgres
# (127.0.0.1:<free port>, data in the git-ignored .tmp/ folder), then stops it:
#   scripts/tests/voice-picker-fallback-db.test.ts: the equivalence table
#   (choice engine = payload engine, 30 states), samples always the served
#   engine's, the pick-then-call round trip, fail-open.
# Never uses DATABASE_URL from your shell; clean env (no provider key).
set -euo pipefail
cd "$(dirname "$0")/.."
source scripts/lib/pg-free-port.sh
pick_free_port
pg_layout() {
  TMP=".tmp/voice-picker-fallback-${PORT}"
  DIR="$TMP/pg"
  PGLOG="$TMP/pg.log"
  BASE="postgres://postgres@127.0.0.1:${PORT}"
  URL="$BASE/postgres"
  HOOKS="scripts/tests/fixtures/connectors-write/hooks.mjs"
  rm -rf "$TMP" && mkdir -p "$TMP/work"
}
pg_layout
pg_on_exit 'pg_ctl -D "$DIR" -m fast stop >/dev/null 2>&1 || true; rm -rf "$TMP"'
pg_start_throwaway voice-picker-fallback
[ "$(psql -At "$URL" -c 'select inet_server_port()')" = "$PORT" ]
CLEAN=(env -i "${DB_CLOCK_ENV[@]}" PATH="$PATH" HOME="$HOME" LANG=en_US.UTF-8)

"${CLEAN[@]}" DATABASE_URL="$URL" node scripts/migrate.mjs >/dev/null
"${CLEAN[@]}" VOICE_PICKER_FALLBACK_DB_TEST_URL="$URL" npx tsx --import "./$HOOKS" scripts/tests/voice-picker-fallback-db.test.ts
