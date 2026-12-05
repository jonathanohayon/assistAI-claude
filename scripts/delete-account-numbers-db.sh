#!/usr/bin/env bash
# Deleting an account (POST /api/dashboard/delete-account, the real handler
# under a session for the account) releases its CONNECTOR number before the
# users row goes, and a failed release is retried by the hourly
# connector-numbers cron after the account is gone (lib/release-user.ts
# fullyDeleteUser, lib/connectors/number-claims.ts releaseAccountClaims /
# releaseClaim), against a THROWAWAY Postgres (127.0.0.1:<free port>, data in
# the git-ignored .tmp/ folder), then stops it:
# scripts/tests/delete-account-numbers-db.test.ts, CONNECTOR_NUMBERS=on over
# a FAKE Twilio / LiveKit (module hooks: never a real request). Never uses
# DATABASE_URL from your shell; clean env.
set -euo pipefail
cd "$(dirname "$0")/.."
source scripts/lib/pg-free-port.sh
pick_free_port
pg_layout() {
  TMP=".tmp/delete-account-numbers-${PORT}"
  DIR="$TMP/pg"
  PGLOG="$TMP/pg.log"
  URL="postgres://postgres@127.0.0.1:${PORT}/postgres"
  HOOKS="scripts/tests/fixtures/delete-account-numbers/hooks.mjs"
  rm -rf "$TMP" && mkdir -p "$TMP"
}
pg_layout
pg_on_exit 'pg_ctl -D "$DIR" -m fast stop >/dev/null 2>&1 || true; rm -rf "$TMP"'
pg_start_throwaway delete-account-numbers
[ "$(psql -At "$URL" -c 'select inet_server_port()')" = "$PORT" ]
CLEAN=(env -i "${DB_CLOCK_ENV[@]}" PATH="$PATH" HOME="$HOME" LANG=en_US.UTF-8)

"${CLEAN[@]}" DATABASE_URL="$URL" node scripts/migrate.mjs >/dev/null
# The connector routes import lib/email.ts (next-intl's getTranslations).
source scripts/lib/next-intl-stub-tsconfig.sh
write_next_intl_stub_tsconfig
"${CLEAN[@]}" TSX_TSCONFIG_PATH="$NEXT_INTL_STUB_TSCONFIG" DELETE_ACCOUNT_NUMBERS_DB_TEST_URL="$URL" \
  npx tsx --import "./$HOOKS" scripts/tests/delete-account-numbers-db.test.ts
