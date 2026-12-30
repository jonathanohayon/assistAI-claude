#!/usr/bin/env bash
# Runs scripts/tests/db-connections-db.test.ts against a THROWAWAY Postgres
# (127.0.0.1:<free port>, data in the git-ignored .tmp/ folder), which the test
# stops and starts again. Needs initdb/pg_ctl on PATH. Never uses DATABASE_URL
# from your shell, and runs with a clean env. AWAY_S: how long the longest stop
# lasts (3 s by default).
set -euo pipefail
cd "$(dirname "$0")/.."
source scripts/lib/pg-free-port.sh
pick_free_port
pg_layout() {
  DIR=".tmp/pg-db-connections-${PORT}"
  URL="postgres://postgres@127.0.0.1:${PORT}/postgres"
  rm -rf "$DIR" && mkdir -p "$DIR"
}
pg_layout
pg_on_exit 'pg_ctl -D "$DIR" -m fast stop >/dev/null; rm -rf "$DIR" "$DIR.log"'
pg_start_throwaway db-connections
[ "$(psql -At "$URL" -c 'select inet_server_port()')" = "$PORT" ]
node scripts/patch-postgres.mjs
env -i "${DB_CLOCK_ENV[@]}" PATH="$PATH" HOME="$HOME" AWAY_S="${AWAY_S:-3}" DB_CONNECTIONS_DB_DIR="$DIR" DB_CONNECTIONS_DB_URL="$URL" \
  npx tsx scripts/tests/db-connections-db.test.ts
