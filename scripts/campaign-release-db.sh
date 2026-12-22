#!/usr/bin/env bash
# Runs scripts/tests/campaign-release-db.test.ts against a THROWAWAY Postgres
# (127.0.0.1:<free port>, data in the git-ignored .tmp/ folder), then stops it.
# Proves the release of contacts stuck in 'calling' (no result ever came) and
# the completion of running campaigns with nothing left, through the cron
# route: written only when CAMPAIGN_DISPATCH is on, counted only (no row
# changes) in off and dry; and the dispatcher's guarded requeue and unclaim (a
# row something else changed is left alone).
# Session and dial are test doubles (module hooks + an injected dialer):
# nothing is dialled. Never uses DATABASE_URL from your shell; clean env (no
# LiveKit/Twilio key).
set -euo pipefail
cd "$(dirname "$0")/.."
source scripts/lib/pg-free-port.sh
pick_free_port
pg_layout() {
  TMP=".tmp/campaign-release-${PORT}"
  DIR="$TMP/pg"
  PGLOG="$TMP/pg.log"
  URL="postgres://postgres@127.0.0.1:${PORT}/postgres"
  HOOKS="scripts/tests/fixtures/campaigns-plan-gate/hooks.mjs"
  TEST="scripts/tests/campaign-release-db.test.ts"
  rm -rf "$TMP" && mkdir -p "$TMP"
}
pg_layout
pg_on_exit 'pg_ctl -D "$DIR" -m fast stop >/dev/null 2>&1 || true; rm -rf "$TMP"'
pg_start_throwaway campaign-release
[ "$(psql -At "$URL" -c 'select inet_server_port()')" = "$PORT" ]
env -i "${DB_CLOCK_ENV[@]}" PATH="$PATH" HOME="$HOME" DATABASE_URL="$URL" node scripts/migrate.mjs
env -i "${DB_CLOCK_ENV[@]}" PATH="$PATH" HOME="$HOME" CAMPAIGN_RELEASE_DB_URL="$URL" npx tsx --import "./$HOOKS" "$TEST"
