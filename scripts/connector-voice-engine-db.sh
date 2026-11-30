#!/usr/bin/env bash
# A connector's chosen voice on every engine, against a THROWAWAY Postgres
# (127.0.0.1:<free port>, data in the git-ignored .tmp/ folder), then stops it:
#   scripts/tests/connector-voice-engine-db.test.ts: the real connector write
#   → the real inbound payload → the worker's voice (test oracle), 18 cases;
#   PATCH; the tenant gate; byte-identity; the admin engine switch.
# CVOICE_REPORT=1 prints the 18-case table instead of asserting (to measure main).
# Never uses DATABASE_URL from your shell; clean env (no provider key).
set -euo pipefail
cd "$(dirname "$0")/.."
source scripts/lib/pg-free-port.sh
pick_free_port
pg_layout() {
  TMP=".tmp/connector-voice-engine-${PORT}"
  DIR="$TMP/pg"
  PGLOG="$TMP/pg.log"
  BASE="postgres://postgres@127.0.0.1:${PORT}"
  URL="$BASE/postgres"
  HOOKS="scripts/tests/fixtures/connectors-write/hooks.mjs"
  rm -rf "$TMP" && mkdir -p "$TMP/work"
}
pg_layout
pg_on_exit 'pg_ctl -D "$DIR" -m fast stop >/dev/null 2>&1 || true; rm -rf "$TMP"'
pg_start_throwaway connector-voice-engine
[ "$(psql -At "$URL" -c 'select inet_server_port()')" = "$PORT" ]
CLEAN=(env -i "${DB_CLOCK_ENV[@]}" PATH="$PATH" HOME="$HOME" LANG=en_US.UTF-8)

"${CLEAN[@]}" DATABASE_URL="$URL" node scripts/migrate.mjs >/dev/null
"${CLEAN[@]}" ${CVOICE_REPORT:+CVOICE_REPORT="$CVOICE_REPORT"} CONNECTOR_VOICE_ENGINE_DB_TEST_URL="$URL" npx tsx --import "./$HOOKS" scripts/tests/connector-voice-engine-db.test.ts
