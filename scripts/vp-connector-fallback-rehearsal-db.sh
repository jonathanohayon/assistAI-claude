#!/usr/bin/env bash
# REHEARSAL of the VP's live proof (connector ENGINE × LANGUAGE fallback)
# against a THROWAWAY Postgres (127.0.0.1:<free port>, data in the git-ignored
# .tmp/ folder), then stops it: scripts/tests/vp-connector-fallback-rehearsal-db.test.ts
# runs the recipe through the real routes and PRINTS each step (status +
# fields, the worker's [voice] line), restore included.
# Never uses DATABASE_URL from your shell; clean env (no provider key).
set -euo pipefail
cd "$(dirname "$0")/.."
source scripts/lib/pg-free-port.sh
pick_free_port
pg_layout() {
  TMP=".tmp/vp-connector-fallback-rehearsal-${PORT}"
  DIR="$TMP/pg"
  PGLOG="$TMP/pg.log"
  BASE="postgres://postgres@127.0.0.1:${PORT}"
  URL="$BASE/postgres"
  HOOKS="scripts/tests/fixtures/connectors-write/hooks.mjs"
  rm -rf "$TMP" && mkdir -p "$TMP/work"
}
pg_layout
pg_on_exit 'pg_ctl -D "$DIR" -m fast stop >/dev/null 2>&1 || true; rm -rf "$TMP"'
pg_start_throwaway vp-connector-fallback-rehearsal
[ "$(psql -At "$URL" -c 'select inet_server_port()')" = "$PORT" ]
CLEAN=(env -i "${DB_CLOCK_ENV[@]}" PATH="$PATH" HOME="$HOME" LANG=en_US.UTF-8)

"${CLEAN[@]}" DATABASE_URL="$URL" node scripts/migrate.mjs >/dev/null
"${CLEAN[@]}" VP_REHEARSAL_DB_TEST_URL="$URL" npx tsx --import "./$HOOKS" scripts/tests/vp-connector-fallback-rehearsal-db.test.ts
