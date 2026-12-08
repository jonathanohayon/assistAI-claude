#!/usr/bin/env bash
# The write routes that left "pending" in lib/api/site-route-table.ts
# (scripts/tests/site-routes-pending-db.test.ts) against a THROWAWAY Postgres
# (127.0.0.1:<free port>, data in the git-ignored .tmp/ folder), then stops it:
# each refused site's tenant gets 404 with nothing done; reception and admin
# sessions get today's answers; leads keeps its newly allowed routes. The
# session, the site guard's bypass and every external effect (dial, crawl /
# OpenAI, Google Sheet, Twilio) are module doubles
# (fixtures/site-routes-pending). Never uses DATABASE_URL from your shell;
# clean env; mock values only. TZ is carried from the caller (DB_CLOCK_ENV):
#   TZ=Asia/Jerusalem bash scripts/site-routes-pending-db.sh
#   TZ=UTC bash scripts/site-routes-pending-db.sh
set -euo pipefail
cd "$(dirname "$0")/.."
source scripts/lib/pg-free-port.sh
pick_free_port
pg_layout() {
  TMP=".tmp/site-routes-pending-${PORT}"
  DIR="$TMP/pg"
  PGLOG="$TMP/pg.log"
  URL="postgres://postgres@127.0.0.1:${PORT}/postgres"
  HOOKS="scripts/tests/fixtures/site-routes-pending/hooks.mjs"
  TEST="scripts/tests/site-routes-pending-db.test.ts"
  rm -rf "$TMP" && mkdir -p "$TMP"
}
pg_layout
pg_on_exit 'pg_ctl -D "$DIR" -m fast stop >/dev/null 2>&1 || true; rm -rf "$TMP"'
pg_start_throwaway site-routes-pending
[ "$(psql -At "$URL" -c 'select inet_server_port()')" = "$PORT" ]
env -i "${DB_CLOCK_ENV[@]}" PATH="$PATH" HOME="$HOME" DATABASE_URL="$URL" node scripts/migrate.mjs >/dev/null
env -i "${DB_CLOCK_ENV[@]}" PATH="$PATH" HOME="$HOME" LANG=en_US.UTF-8 SITE_PENDING_DB_TEST_URL="$URL" INTERNAL_SECRET="site-pending-mock-internal-secret" AUTH_SECRET="site-pending-mock-auth-secret" npx tsx --import "./$HOOKS" "$TEST"
