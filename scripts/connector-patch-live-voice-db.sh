#!/usr/bin/env bash
# The connector PATCH / create refuse a voice the call can't speak live (the
# picker's predicate), against a THROWAWAY Postgres (127.0.0.1:<free port>,
# data in the git-ignored .tmp/ folder), then stops it:
#   scripts/tests/connector-patch-live-voice-db.test.ts
# Never uses DATABASE_URL from your shell; clean env (no provider key).
set -euo pipefail
cd "$(dirname "$0")/.."
source scripts/lib/pg-free-port.sh
pick_free_port
pg_layout() {
  TMP=".tmp/connector-patch-live-voice-${PORT}"
  DIR="$TMP/pg"
  PGLOG="$TMP/pg.log"
  BASE="postgres://postgres@127.0.0.1:${PORT}"
  URL="$BASE/postgres"
  HOOKS="scripts/tests/fixtures/connectors-write/hooks.mjs"
  rm -rf "$TMP" && mkdir -p "$TMP/work"
}
pg_layout
pg_on_exit 'pg_ctl -D "$DIR" -m fast stop >/dev/null 2>&1 || true; rm -rf "$TMP"'
pg_start_throwaway connector-patch-live-voice
[ "$(psql -At "$URL" -c 'select inet_server_port()')" = "$PORT" ]
CLEAN=(env -i "${DB_CLOCK_ENV[@]}" PATH="$PATH" HOME="$HOME" LANG=en_US.UTF-8)

"${CLEAN[@]}" DATABASE_URL="$URL" node scripts/migrate.mjs >/dev/null
"${CLEAN[@]}" CONNECTOR_PATCH_LIVE_VOICE_DB_TEST_URL="$URL" npx tsx --import "./$HOOKS" scripts/tests/connector-patch-live-voice-db.test.ts
