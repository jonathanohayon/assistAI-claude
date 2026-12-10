#!/usr/bin/env bash
# Runs scripts/tests/call-end-delivered-db.test.ts against a THROWAWAY
# Postgres (127.0.0.1:<free port>, data in the git-ignored .tmp/ folder), then
# stops it: the REAL POST /api/calls/end recovers an announced « call-end not
# delivered » incident (lib/agent/call-end-alert.ts), its answer unchanged and
# not delayed by a hanging or throwing handler. Needs initdb/pg_ctl on PATH.
# Never uses DATABASE_URL from your shell, and runs with a clean env so no
# provider credential is visible.
set -euo pipefail
cd "$(dirname "$0")/.."
source scripts/lib/pg-free-port.sh
pick_free_port
pg_layout() {
  DIR=".tmp/pg-call-end-delivered-${PORT}"
  URL="postgres://postgres@127.0.0.1:${PORT}/postgres"
  rm -rf "$DIR" && mkdir -p "$DIR"
}
pg_layout
pg_on_exit 'pg_ctl -D "$DIR" -m fast stop >/dev/null; rm -rf "$DIR" "$DIR.log"'
pg_start_throwaway call-end-delivered
[ "$(psql -At "$URL" -c 'select inet_server_port()')" = "$PORT" ]
env -i "${DB_CLOCK_ENV[@]}" PATH="$PATH" HOME="$HOME" DATABASE_URL="$URL" node scripts/migrate.mjs
# The route imports the owner recap, whose wrapper uses next-intl's server
# entry: the shared test tsconfig maps it to a stand-in.
source scripts/lib/next-intl-stub-tsconfig.sh
write_next_intl_stub_tsconfig
env -i "${DB_CLOCK_ENV[@]}" PATH="$PATH" HOME="$HOME" TSX_TSCONFIG_PATH="$NEXT_INTL_STUB_TSCONFIG" CALL_END_DELIVERED_DB_URL="$URL" \
  npx tsx scripts/tests/call-end-delivered-db.test.ts
