#!/usr/bin/env bash
# Runs scripts/tests/calls-routes-db.test.ts against a THROWAWAY Postgres
# (127.0.0.1:<free port>, data in the git-ignored .tmp/ folder), then stops it.
# Tenant Calls page (lib/calls/query.ts): join trap, outbound exclusion, scope,
# figures, keyset pagination, outcome filter. Never uses DATABASE_URL from your
# shell; clean env.
set -euo pipefail
cd "$(dirname "$0")/.."
source scripts/lib/pg-free-port.sh
pick_free_port
pg_layout() {
  DIR=".tmp/pg-calls-routes-${PORT}"
  URL="postgres://postgres@127.0.0.1:${PORT}/postgres"
  rm -rf "$DIR" && mkdir -p "$DIR"
}
pg_layout
pg_on_exit 'pg_ctl -D "$DIR" -m fast stop >/dev/null; rm -rf "$DIR" "$DIR.log"'
pg_start_throwaway calls-routes
[ "$(psql -At "$URL" -c 'select inet_server_port()')" = "$PORT" ]
env -i "${DB_CLOCK_ENV[@]}" PATH="$PATH" HOME="$HOME" DATABASE_URL="$URL" node scripts/migrate.mjs
env -i "${DB_CLOCK_ENV[@]}" PATH="$PATH" HOME="$HOME" CALLS_ROUTES_TEST_DB_URL="$URL" \
  npx tsx scripts/tests/calls-routes-db.test.ts
