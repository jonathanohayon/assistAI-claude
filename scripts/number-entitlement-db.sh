#!/usr/bin/env bash
# The NUMBER ENTITLEMENT gate on connector-number purchases + the release of a
# dead trial's number (lib/connectors/number-entitlement.ts,
# lib/connectors/number-claims.ts releaseAccountClaims, the trial-cleanup and
# connector-numbers crons) against a THROWAWAY Postgres (127.0.0.1:<free
# port>, data in the git-ignored .tmp/ folder), then stops it:
# scripts/tests/number-entitlement-db.test.ts through the real routes,
# CONNECTOR_NUMBERS=on over the module hooks of the connector-numbers suite (a
# FAKE Twilio / LiveKit: never a real request). Never uses DATABASE_URL from
# your shell; clean env.
set -euo pipefail
cd "$(dirname "$0")/.."
source scripts/lib/pg-free-port.sh
pick_free_port
pg_layout() {
  TMP=".tmp/number-entitlement-${PORT}"
  DIR="$TMP/pg"
  PGLOG="$TMP/pg.log"
  BASE="postgres://postgres@127.0.0.1:${PORT}"
  URL="$BASE/postgres"
  HOOKS="scripts/tests/fixtures/connector-numbers/hooks.mjs"
  rm -rf "$TMP" && mkdir -p "$TMP/work"
}
pg_layout
pg_on_exit 'pg_ctl -D "$DIR" -m fast stop >/dev/null 2>&1 || true; rm -rf "$TMP"'
pg_start_throwaway number-entitlement
[ "$(psql -At "$URL" -c 'select inet_server_port()')" = "$PORT" ]
CLEAN=(env -i "${DB_CLOCK_ENV[@]}" PATH="$PATH" HOME="$HOME" LANG=en_US.UTF-8)

"${CLEAN[@]}" DATABASE_URL="$URL" node scripts/migrate.mjs >/dev/null
# The trial-cleanup route imports lib/email.ts (next-intl's getTranslations).
source scripts/lib/next-intl-stub-tsconfig.sh
write_next_intl_stub_tsconfig
"${CLEAN[@]}" TSX_TSCONFIG_PATH="$NEXT_INTL_STUB_TSCONFIG" NUMBER_ENTITLEMENT_DB_TEST_URL="$URL" \
  npx tsx --import "./$HOOKS" scripts/tests/number-entitlement-db.test.ts
