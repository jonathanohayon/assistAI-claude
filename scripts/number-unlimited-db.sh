#!/usr/bin/env bash
# Free unlimited vox accounts take one number per agent, and the page's read
# (lib/connectors/number-availability.ts) agrees with the claim in every state,
# against a THROWAWAY Postgres (127.0.0.1:<free port>, data in the git-ignored
# .tmp/ folder), then stops it: scripts/tests/number-unlimited-db.test.ts
# through the real admin / create / claim routes, CONNECTOR_NUMBERS=dry (+1555
# mock numbers), the module hooks of the connector-numbers suite (a FAKE Twilio
# / LiveKit: never a real request or purchase).
# Never uses DATABASE_URL from your shell; clean env.
set -euo pipefail
cd "$(dirname "$0")/.."
source scripts/lib/pg-free-port.sh
pick_free_port
pg_layout() {
  TMP=".tmp/number-unlimited-${PORT}"
  DIR="$TMP/pg"
  PGLOG="$TMP/pg.log"
  BASE="postgres://postgres@127.0.0.1:${PORT}"
  URL="$BASE/postgres"
  HOOKS="scripts/tests/fixtures/connector-numbers/hooks.mjs"
  rm -rf "$TMP" && mkdir -p "$TMP/work"
}
pg_layout
pg_on_exit 'pg_ctl -D "$DIR" -m fast stop >/dev/null 2>&1 || true; rm -rf "$TMP"'
pg_start_throwaway number-unlimited
[ "$(psql -At "$URL" -c 'select inet_server_port()')" = "$PORT" ]
CLEAN=(env -i "${DB_CLOCK_ENV[@]}" PATH="$PATH" HOME="$HOME" LANG=en_US.UTF-8)

"${CLEAN[@]}" DATABASE_URL="$URL" node scripts/migrate.mjs >/dev/null
"${CLEAN[@]}" CONNECTOR_NUMBERS_DB_TEST_URL="$URL" npx tsx --import "./$HOOKS" scripts/tests/number-unlimited-db.test.ts
