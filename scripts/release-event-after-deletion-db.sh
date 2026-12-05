#!/usr/bin/env bash
# A connector number's release retried by the hourly cleanup AFTER its account
# was deleted keeps its audit event (lib/connectors/number-claims.ts
# releaseClaim): user_id NULL + accountId in the metadata (events.user_id is a
# foreign key to users); a live account's release logs as before; the failed
# release's admin alert names the number. Against a THROWAWAY Postgres
# (127.0.0.1:<free port>, data in the git-ignored .tmp/ folder), then stops
# it: scripts/tests/release-event-after-deletion-db.test.ts through the real
# connector-numbers cron route over the module hooks of the connector-numbers
# suite (a FAKE Twilio / LiveKit: never a real request). Never uses
# DATABASE_URL from your shell; clean env.
set -euo pipefail
cd "$(dirname "$0")/.."
source scripts/lib/pg-free-port.sh
pick_free_port
pg_layout() {
  TMP=".tmp/release-event-after-deletion-${PORT}"
  DIR="$TMP/pg"
  PGLOG="$TMP/pg.log"
  BASE="postgres://postgres@127.0.0.1:${PORT}"
  URL="$BASE/postgres"
  HOOKS="scripts/tests/fixtures/connector-numbers/hooks.mjs"
  rm -rf "$TMP" && mkdir -p "$TMP/work"
}
pg_layout
pg_on_exit 'pg_ctl -D "$DIR" -m fast stop >/dev/null 2>&1 || true; rm -rf "$TMP"'
pg_start_throwaway release-event-after-deletion
[ "$(psql -At "$URL" -c 'select inet_server_port()')" = "$PORT" ]
CLEAN=(env -i "${DB_CLOCK_ENV[@]}" PATH="$PATH" HOME="$HOME" LANG=en_US.UTF-8)

"${CLEAN[@]}" DATABASE_URL="$URL" node scripts/migrate.mjs >/dev/null
"${CLEAN[@]}" RELEASE_EVENT_DB_TEST_URL="$URL" \
  npx tsx --import "./$HOOKS" scripts/tests/release-event-after-deletion-db.test.ts
