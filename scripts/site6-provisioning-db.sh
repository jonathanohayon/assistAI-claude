#!/usr/bin/env bash
# SITE6: an account is born with its site's product, the onboarding purchase
# is reception-only, and no request ever falls back to another account
# (scripts/tests/site6-provisioning-db.test.ts), through the real code
# against a THROWAWAY Postgres (127.0.0.1:<free port>, data in the
# git-ignored .tmp/ folder), then stops it. Twilio and LiveKit are module
# doubles (nothing is sent). Never uses DATABASE_URL from your shell; clean
# env (no provider key, SITE_HOSTS unset); every secret is a mock value.
# Mock data only (example.com, +1555).
set -euo pipefail
cd "$(dirname "$0")/.."
source scripts/lib/pg-free-port.sh
pick_free_port
pg_layout() {
  DIR=".tmp/pg-site6-provisioning-${PORT}"
  URL="postgres://postgres@127.0.0.1:${PORT}/postgres"
  rm -rf "$DIR" && mkdir -p "$DIR"
}
pg_layout
pg_on_exit 'pg_ctl -D "$DIR" -m fast stop >/dev/null; rm -rf "$DIR" "$DIR.log"'
PG_START_ENV=(env -i "${DB_CLOCK_ENV[@]}" PATH="$PATH" HOME="$HOME" LANG=en_US.UTF-8)
pg_start_throwaway site6-provisioning
[ "$(psql -At "$URL" -c 'select inet_server_port()')" = "$PORT" ]
CLEAN=(env -i "${DB_CLOCK_ENV[@]}" PATH="$PATH" HOME="$HOME" LANG=en_US.UTF-8)
"${CLEAN[@]}" DATABASE_URL="$URL" node scripts/migrate.mjs >/dev/null
"${CLEAN[@]}" SITE6_DB_TEST_URL="$URL" INTERNAL_SECRET="site6-mock-internal-secret" \
  npx tsx --import "./scripts/tests/fixtures/site6-provisioning/hooks.mjs" scripts/tests/site6-provisioning-db.test.ts
