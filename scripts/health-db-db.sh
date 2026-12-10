#!/usr/bin/env bash
# Runs scripts/tests/health-db-db.test.ts against a THROWAWAY Postgres
# (127.0.0.1:<free port>, data in the git-ignored .tmp/ folder), then stops
# it. GET /api/health/db with a LIVE database → 200 { ok: true }; the same
# route after the database is STOPPED → 503 { ok: false }. Never uses
# DATABASE_URL from your shell; clean env.
set -euo pipefail
cd "$(dirname "$0")/.."
source scripts/lib/pg-free-port.sh
pick_free_port
pg_layout() {
  DIR=".tmp/pg-health-db-${PORT}"
  URL="postgres://postgres@127.0.0.1:${PORT}/postgres"
  rm -rf "$DIR" && mkdir -p "$DIR"
}
pg_layout
pg_on_exit 'pg_ctl -D "$DIR" -m fast stop >/dev/null 2>&1 || true; rm -rf "$DIR" "$DIR.log"'
pg_start_throwaway health-db
[ "$(psql -At "$URL" -c 'select inet_server_port()')" = "$PORT" ]
env -i "${DB_CLOCK_ENV[@]}" PATH="$PATH" HOME="$HOME" HEALTH_DB_DB_URL="$URL" HEALTH_DB_PG_DIR="$DIR" \
  npx tsx scripts/tests/health-db-db.test.ts
