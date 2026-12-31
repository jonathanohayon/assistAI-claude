#!/usr/bin/env bash
# Runs scripts/tests/db-older-connections-db.test.ts against a THROWAWAY
# Postgres (127.0.0.1:<free port>, data in the git-ignored .tmp/ folder), which
# the test stops and starts again: once plain, once encrypted. Needs
# initdb/pg_ctl/openssl on PATH. Never uses DATABASE_URL from your shell, and
# runs with a clean env.
set -euo pipefail
cd "$(dirname "$0")/.."
source scripts/lib/pg-free-port.sh
pick_free_port
pg_layout() {
  DIR=".tmp/pg-db-older-connections-${PORT}"
  URL="postgres://postgres@127.0.0.1:${PORT}/postgres"
  rm -rf "$DIR" && mkdir -p "$DIR"
}
pg_layout
pg_on_exit 'pg_ctl -D "$DIR" -m fast stop >/dev/null; rm -rf "$DIR" "$DIR.log"'
pg_start_throwaway db-older-connections
[ "$(psql -At "$URL" -c 'select inet_server_port()')" = "$PORT" ]
node scripts/patch-postgres.mjs
openssl req -new -x509 -days 2 -nodes -subj /CN=localhost -out "$DIR/server.crt" -keyout "$DIR/server.key" 2>/dev/null
chmod 600 "$DIR/server.key"
psql -q "$URL" -c "ALTER SYSTEM SET ssl = on" -c "SELECT pg_reload_conf()" >/dev/null
for MODE in disable require; do
  env -i "${DB_CLOCK_ENV[@]}" PATH="$PATH" HOME="$HOME" OLDER_DB_SSL="$MODE" OLDER_DB_DIR="$DIR" OLDER_DB_URL="$URL" \
    npx tsx scripts/tests/db-older-connections-db.test.ts
done
