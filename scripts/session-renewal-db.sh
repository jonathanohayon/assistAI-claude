#!/usr/bin/env bash
# Sliding session, end to end: sign-in through the REAL Auth.js handlers,
# navigations through the REAL proxy.ts (the cookie renewal), server reads
# through a real route handler, with the real currentSite() → resolveSite,
# against a THROWAWAY Postgres (127.0.0.1:<free port>, data in the git-ignored
# .tmp/ folder), then stops it. The test fixes its own JS clock and advances
# it by hand. Never uses DATABASE_URL from your shell; clean env (no provider
# key); every secret is a mock value. Mock data only (example.com).
set -euo pipefail
cd "$(dirname "$0")/.."
source scripts/lib/pg-free-port.sh
pick_free_port
pg_layout() {
  DIR=".tmp/pg-session-renewal-${PORT}"
  URL="postgres://postgres@127.0.0.1:${PORT}/postgres"
  rm -rf "$DIR" && mkdir -p "$DIR"
}
pg_layout
pg_on_exit 'pg_ctl -D "$DIR" -m fast stop >/dev/null; rm -rf "$DIR" "$DIR.log"'
PG_START_ENV=(env -i "${DB_CLOCK_ENV[@]}" PATH="$PATH" HOME="$HOME" LANG=en_US.UTF-8)
pg_start_throwaway session-renewal
[ "$(psql -At "$URL" -c 'select inet_server_port()')" = "$PORT" ]
CLEAN=(env -i "${DB_CLOCK_ENV[@]}" PATH="$PATH" HOME="$HOME" LANG=en_US.UTF-8)
"${CLEAN[@]}" DATABASE_URL="$URL" node scripts/migrate.mjs >/dev/null
"${CLEAN[@]}" SESSION_RENEWAL_DB_URL="$URL" INTERNAL_SECRET="renewal-mock-internal-secret" AUTH_SECRET="renewal-mock-auth-secret" \
  npx tsx --import "./scripts/tests/fixtures/site3-auth/hooks.mjs" scripts/tests/session-renewal-db.test.ts
