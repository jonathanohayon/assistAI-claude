#!/usr/bin/env bash
# Number purchase hardening against a THROWAWAY Postgres (127.0.0.1:<free
# port>, data in the git-ignored .tmp/ folder), then stops it:
# scripts/tests/number-purchase-hardening-db.test.ts with a FAKE Twilio and a
# FAKE LiveKit (module hooks of the connector-numbers suite): never a real
# request. Never uses DATABASE_URL from your shell; clean env.
set -euo pipefail
cd "$(dirname "$0")/.."
source scripts/lib/pg-free-port.sh
pick_free_port
pg_layout() {
  DIR=".tmp/pg-number-purchase-hardening-${PORT}"
  URL="postgres://postgres@127.0.0.1:${PORT}/postgres"
  HOOKS="scripts/tests/fixtures/connector-numbers/hooks.mjs"
  rm -rf "$DIR" && mkdir -p "$DIR"
}
pg_layout
pg_on_exit 'pg_ctl -D "$DIR" -m fast stop >/dev/null; rm -rf "$DIR" "$DIR.log"'
pg_start_throwaway number-purchase-hardening
[ "$(psql -At "$URL" -c 'select inet_server_port()')" = "$PORT" ]
env -i "${DB_CLOCK_ENV[@]}" PATH="$PATH" HOME="$HOME" DATABASE_URL="$URL" node scripts/migrate.mjs >/dev/null
env -i "${DB_CLOCK_ENV[@]}" PATH="$PATH" HOME="$HOME" NUMBER_HARDENING_DB_TEST_URL="$URL" npx tsx --import "./$HOOKS" scripts/tests/number-purchase-hardening-db.test.ts
