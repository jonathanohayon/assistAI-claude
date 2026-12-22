#!/usr/bin/env bash
# Runs scripts/tests/campaign-timezone-db.test.ts against a THROWAWAY
# Postgres (127.0.0.1:<free port>, data in the git-ignored .tmp/ folder), then
# stops it. Proves, through the REAL claim (lib/campaigns/claimCampaignJobs),
# that a campaign whose call-window timezone Postgres does not recognise is
# simply not claimed and never stops the claim of the other campaigns, and
# that the call hours of recognised zones are honoured exactly as before.
# Only the claim runs: no dispatcher, no dialer, network blocked in the test.
# Never uses DATABASE_URL from your shell; clean env (no LiveKit/Twilio key).
set -euo pipefail
cd "$(dirname "$0")/.."
source scripts/lib/pg-free-port.sh
pick_free_port
pg_layout() {
  TMP=".tmp/campaign-timezone-${PORT}"
  DIR="$TMP/pg"
  PGLOG="$TMP/pg.log"
  URL="postgres://postgres@127.0.0.1:${PORT}/postgres"
  TEST="scripts/tests/campaign-timezone-db.test.ts"
  rm -rf "$TMP" && mkdir -p "$TMP"
}
pg_layout
pg_on_exit 'pg_ctl -D "$DIR" -m fast stop >/dev/null 2>&1 || true; rm -rf "$TMP"'
pg_start_throwaway campaign-timezone
[ "$(psql -At "$URL" -c 'select inet_server_port()')" = "$PORT" ]
env -i "${DB_CLOCK_ENV[@]}" PATH="$PATH" HOME="$HOME" DATABASE_URL="$URL" node scripts/migrate.mjs
env -i "${DB_CLOCK_ENV[@]}" PATH="$PATH" HOME="$HOME" CAMPAIGN_TIMEZONE_DB_URL="$URL" npx tsx "$TEST"
