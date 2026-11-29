#!/usr/bin/env bash
# SITE2: every e-mail → account lookup is (site, email). Runs
# scripts/tests/site-email-lookups-db.test.ts against a THROWAWAY Postgres
# (127.0.0.1:<free port>, data in the git-ignored .tmp/ folder), then stops
# it. The test drops users_email_unique INSIDE that throwaway database to hold
# the same e-mail on 'reception' and 'vox' (SITE9 drops it for real).
# Never uses DATABASE_URL from your shell; clean env (no provider key); the
# INTERNAL_SECRET and AUTH_SECRET are mock values. Mock data only (example.com).
set -euo pipefail
cd "$(dirname "$0")/.."
source scripts/lib/pg-free-port.sh
pick_free_port
pg_layout() {
  DIR=".tmp/pg-site-email-lookups-${PORT}"
  URL="postgres://postgres@127.0.0.1:${PORT}/postgres"
  rm -rf "$DIR" && mkdir -p "$DIR"
}
pg_layout
pg_on_exit 'pg_ctl -D "$DIR" -m fast stop >/dev/null; rm -rf "$DIR" "$DIR.log"'
PG_START_ENV=(env -i "${DB_CLOCK_ENV[@]}" PATH="$PATH" HOME="$HOME" LANG=en_US.UTF-8)
pg_start_throwaway site-email-lookups
[ "$(psql -At "$URL" -c 'select inet_server_port()')" = "$PORT" ]
CLEAN=(env -i "${DB_CLOCK_ENV[@]}" PATH="$PATH" HOME="$HOME" LANG=en_US.UTF-8)
"${CLEAN[@]}" DATABASE_URL="$URL" node scripts/migrate.mjs >/dev/null
"${CLEAN[@]}" SITE_EMAIL_LOOKUPS_DB_URL="$URL" INTERNAL_SECRET="site2-mock-internal-secret" AUTH_SECRET="site2-mock-auth-secret" npx tsx scripts/tests/site-email-lookups-db.test.ts
