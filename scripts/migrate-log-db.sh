#!/usr/bin/env bash
# Runs scripts/tests/migrate-log-db.test.ts against a THROWAWAY Postgres
# (127.0.0.1:<free port>, data in the git-ignored .tmp/ folder), then stops it:
# the REAL `node scripts/migrate.mjs` prints one "[migrate] applied <tag>" line
# per migration it applied, or "[migrate] up to date", and a failing log never
# fails the migration. Needs initdb/pg_ctl on PATH. Never uses DATABASE_URL
# from your shell; clean env (no ADMIN_* → the admin sync does not run).
set -euo pipefail
cd "$(dirname "$0")/.."
source scripts/lib/pg-free-port.sh
pick_free_port
pg_layout() {
  TMP=".tmp/migrate-log-${PORT}"
  DIR="$TMP/pg"
  URL="postgres://postgres@127.0.0.1:${PORT}/postgres"
  rm -rf "$TMP" && mkdir -p "$TMP/work"
}
pg_layout
pg_on_exit 'pg_ctl -D "$DIR" -m fast stop >/dev/null 2>&1 || true; rm -rf "$TMP"'
pg_start_throwaway migrate-log
[ "$(psql -At "$URL" -c 'select inet_server_port()')" = "$PORT" ]
env -i "${DB_CLOCK_ENV[@]}" PATH="$PATH" HOME="$HOME" MIGRATE_LOG_TEST_DATABASE_URL="$URL" MIGRATE_LOG_TEST_WORK="$PWD/$TMP/work" npx tsx scripts/tests/migrate-log-db.test.ts
