#!/usr/bin/env bash
# SITE3: sign-in per host through the REAL Auth.js route handlers
# (auth-handlers.ts) and the real currentSite() → resolveSite, against a
# THROWAWAY Postgres (127.0.0.1:<free port>, data in the git-ignored .tmp/
# folder), then stops it. The test drops users_email_unique INSIDE that
# throwaway database to hold the same e-mail on 'reception' and 'vox' (SITE9
# drops it for real). Never uses DATABASE_URL from your shell; clean env (no
# provider key); every secret is a mock value. Mock data only (example.com).
set -euo pipefail
cd "$(dirname "$0")/.."
source scripts/lib/pg-free-port.sh
pick_free_port
pg_layout() {
  DIR=".tmp/pg-site3-auth-${PORT}"
  URL="postgres://postgres@127.0.0.1:${PORT}/postgres"
  rm -rf "$DIR" && mkdir -p "$DIR"
}
pg_layout
pg_on_exit 'pg_ctl -D "$DIR" -m fast stop >/dev/null; rm -rf "$DIR" "$DIR.log"'
PG_START_ENV=(env -i "${DB_CLOCK_ENV[@]}" PATH="$PATH" HOME="$HOME" LANG=en_US.UTF-8)
pg_start_throwaway site3-auth
[ "$(psql -At "$URL" -c 'select inet_server_port()')" = "$PORT" ]
CLEAN=(env -i "${DB_CLOCK_ENV[@]}" PATH="$PATH" HOME="$HOME" LANG=en_US.UTF-8)
"${CLEAN[@]}" DATABASE_URL="$URL" node scripts/migrate.mjs >/dev/null
"${CLEAN[@]}" SITE3_AUTH_DB_URL="$URL" INTERNAL_SECRET="site3-mock-internal-secret" AUTH_SECRET="site3-mock-auth-secret" \
  npx tsx --import "./scripts/tests/fixtures/site3-auth/hooks.mjs" scripts/tests/site3-auth-db.test.ts
