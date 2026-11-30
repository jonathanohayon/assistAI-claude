#!/usr/bin/env bash
# SITE10, the leads site, end to end through the REAL routes
# (scripts/tests/site10-leads-db.test.ts) against a THROWAWAY Postgres
# (127.0.0.1:<free port>, data in the git-ignored .tmp/ folder), then stops
# it: leads closed (SITES_LIVE unset) = no account; sign-up → onboarding (no
# number) → agent → campaign → test call → start, in CAMPAIGN_DISPATCH=dry
# (no dial, the sales order 409 sales_not_open) and =on (the sales base paid
# through a mock HYP, a dispatch tick dials via the fake); the campaigns gate
# (reception / vox / leads without sales → 403); every number path refused
# for leads. HYP is a mock (fetch refuses every other host); the session, the
# dial and the e-mail SDK are module doubles. Never uses DATABASE_URL from
# your shell; clean env; every secret and sender is a mock value.
set -euo pipefail
cd "$(dirname "$0")/.."
source scripts/lib/pg-free-port.sh
pick_free_port
pg_layout() {
  DIR=".tmp/pg-site10-leads-${PORT}"
  URL="postgres://postgres@127.0.0.1:${PORT}/postgres"
  rm -rf "$DIR" && mkdir -p "$DIR"
}
pg_layout
pg_on_exit 'pg_ctl -D "$DIR" -m fast stop >/dev/null; rm -rf "$DIR" "$DIR.log"'
PG_START_ENV=(env -i "${DB_CLOCK_ENV[@]}" PATH="$PATH" HOME="$HOME" LANG=en_US.UTF-8)
pg_start_throwaway site10-leads
[ "$(psql -At "$URL" -c 'select inet_server_port()')" = "$PORT" ]
CLEAN=(env -i "${DB_CLOCK_ENV[@]}" PATH="$PATH" HOME="$HOME" LANG=en_US.UTF-8)
"${CLEAN[@]}" DATABASE_URL="$URL" node scripts/migrate.mjs >/dev/null
"${CLEAN[@]}" TZ=UTC SITE10_DB_TEST_URL="$URL" \
  npx tsx --import "./scripts/tests/fixtures/site10-leads/hooks.mjs" scripts/tests/site10-leads-db.test.ts
