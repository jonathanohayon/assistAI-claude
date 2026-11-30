#!/usr/bin/env bash
# Runs scripts/tests/calls-connector-filter-db.test.ts against a THROWAWAY
# Postgres (127.0.0.1:<free port>, data in the git-ignored .tmp/ folder), then
# stops it. Calls the real GET /api/dashboard/calls handler with ?connectorId=
# (own live / soft-deleted connector, another account's, unknown, malformed,
# admin ?asUserId) and compares the no-param response (body + SQL statements)
# with the agent filter forced absent (test-only seam), same tree. "@/auth" is mapped to a test session stub
# (scripts/tests/helpers/auth-session-stub.ts) by a test tsconfig in .tmp/.
# Never uses DATABASE_URL from your shell; clean env.
set -euo pipefail
cd "$(dirname "$0")/.."
source scripts/lib/pg-free-port.sh
pick_free_port
pg_layout() {
  DIR=".tmp/pg-calls-connector-filter-${PORT}"
  TSCONFIG="$PWD/.tmp/tsconfig.calls-connector-filter-${PORT}.json"
  URL="postgres://postgres@127.0.0.1:${PORT}/postgres"
  rm -rf "$DIR" && mkdir -p "$DIR"
}
pg_layout
pg_on_exit 'pg_ctl -D "$DIR" -m fast stop >/dev/null; rm -rf "$DIR" "$DIR.log" "$TSCONFIG"'
pg_start_throwaway calls-connector-filter
[ "$(psql -At "$URL" -c 'select inet_server_port()')" = "$PORT" ]
env -i "${DB_CLOCK_ENV[@]}" PATH="$PATH" HOME="$HOME" DATABASE_URL="$URL" node scripts/migrate.mjs
cat > "$TSCONFIG" <<'JSON'
{
  "extends": "../tsconfig.json",
  "compilerOptions": {
    "paths": { "@/auth": ["../scripts/tests/helpers/auth-session-stub.ts"], "@/*": ["../*"] }
  }
}
JSON
env -i "${DB_CLOCK_ENV[@]}" PATH="$PATH" HOME="$HOME" TSX_TSCONFIG_PATH="$TSCONFIG" CALLS_FILTER_DB_URL="$URL" \
  npx tsx scripts/tests/calls-connector-filter-db.test.ts
