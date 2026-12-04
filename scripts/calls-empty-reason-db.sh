#!/usr/bin/env bash
# Runs scripts/tests/calls-empty-reason-db.test.ts against a THROWAWAY
# Postgres (127.0.0.1:<free port>, data in the git-ignored .tmp/ folder), then
# stops it. The calls readers (reception GET /api/dashboard/calls[/id] and the
# vox readers) and the line's `emptyReason`. "@/auth" is mapped to a test
# session stub (scripts/tests/helpers/auth-session-stub.ts) by a test tsconfig
# in .tmp/. Never uses DATABASE_URL from your shell; clean env.
set -euo pipefail
cd "$(dirname "$0")/.."
source scripts/lib/pg-free-port.sh
pick_free_port
pg_layout() {
  DIR=".tmp/pg-calls-empty-reason-${PORT}"
  TSCONFIG="$PWD/.tmp/tsconfig.calls-empty-reason-${PORT}.json"
  URL="postgres://postgres@127.0.0.1:${PORT}/postgres"
  rm -rf "$DIR" && mkdir -p "$DIR"
}
pg_layout
pg_on_exit 'pg_ctl -D "$DIR" -m fast stop >/dev/null; rm -rf "$DIR" "$DIR.log" "$TSCONFIG"'
pg_start_throwaway calls-empty-reason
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
env -i "${DB_CLOCK_ENV[@]}" PATH="$PATH" HOME="$HOME" TSX_TSCONFIG_PATH="$TSCONFIG" CALLS_EMPTY_REASON_DB_URL="$URL" \
  npx tsx scripts/tests/calls-empty-reason-db.test.ts
