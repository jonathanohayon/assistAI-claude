#!/usr/bin/env bash
# Runs scripts/tests/db-query-queue-db.test.ts against a THROWAWAY Postgres
# (127.0.0.1:<free port>, data in the git-ignored .tmp/ folder). Needs
# initdb/pg_ctl on PATH. Never uses DATABASE_URL from your shell, and runs with
# a clean env.
set -euo pipefail
cd "$(dirname "$0")/.."
source scripts/lib/pg-free-port.sh
pick_free_port
pg_layout() {
  DIR=".tmp/pg-db-query-queue-${PORT}"
  URL="postgres://postgres@127.0.0.1:${PORT}/postgres"
  rm -rf "$DIR" && mkdir -p "$DIR"
}
pg_layout
pg_on_exit 'pg_ctl -D "$DIR" -m fast stop >/dev/null; rm -rf "$DIR" "$DIR.log"'
pg_start_throwaway db-query-queue
[ "$(psql -At "$URL" -c 'select inet_server_port()')" = "$PORT" ]
[ -n "${AS_INSTALLED:-}" ] || node scripts/patch-postgres.mjs
env -i "${DB_CLOCK_ENV[@]}" PATH="$PATH" HOME="$HOME" DB_QUERY_QUEUE_DB_URL="$URL" \
  npx tsx scripts/tests/db-query-queue-db.test.ts
