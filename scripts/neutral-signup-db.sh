#!/usr/bin/env bash
# Runs scripts/tests/neutral-signup-db.test.ts against a THROWAWAY Postgres
# (127.0.0.1:<free port>, data in the git-ignored .tmp/ folder), then stops it:
# the neutral sign-up (every address layout answers the same, no row / code
# for an existing address, the owner notice once a day, the unverified
# young / old / owns-something layouts) and the session of a correct code
# (the one-time token through a real Auth.js callback). Never uses
# DATABASE_URL from your shell; clean env (no provider key); AUTH_SECRET is
# a mock value. Mock data only.
set -euo pipefail
cd "$(dirname "$0")/.."
source scripts/lib/pg-free-port.sh
pick_free_port
pg_layout() {
  DIR=".tmp/pg-neutral-signup-${PORT}"
  URL="postgres://postgres@127.0.0.1:${PORT}/postgres"
  rm -rf "$DIR" && mkdir -p "$DIR"
}
pg_layout
pg_on_exit 'pg_ctl -D "$DIR" -m fast stop >/dev/null; rm -rf "$DIR" "$DIR.log"'
pg_start_throwaway neutral-signup
[ "$(psql -At "$URL" -c 'select inet_server_port()')" = "$PORT" ]
CLEAN=(env -i "${DB_CLOCK_ENV[@]}" PATH="$PATH" HOME="$HOME" LANG=en_US.UTF-8)
"${CLEAN[@]}" DATABASE_URL="$URL" node scripts/migrate.mjs >/dev/null
"${CLEAN[@]}" NEUTRAL_SIGNUP_DB_URL="$URL" AUTH_SECRET="neutral-signup-mock-auth-secret" npx tsx scripts/tests/neutral-signup-db.test.ts
