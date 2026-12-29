#!/usr/bin/env bash
# Runs scripts/tests/call-centres-reads-db.test.ts against a THROWAWAY
# Postgres (127.0.0.1:<free port>, data in the git-ignored .tmp/ folder), then
# stops it: the real read routes of the internal call-centres API (options,
# voices, limits, path), next to accounts they must never answer about.
# Never uses DATABASE_URL from your shell; clean env (no provider key); every
# secret is a mock value set by the test. Mock data only.
set -euo pipefail
cd "$(dirname "$0")/.."
source scripts/lib/pg-free-port.sh
pick_free_port
pg_layout() {
  DIR=".tmp/pg-call-centres-reads-${PORT}"
  URL="postgres://postgres@127.0.0.1:${PORT}/postgres"
  rm -rf "$DIR" && mkdir -p "$DIR"
}
pg_layout
pg_on_exit 'pg_ctl -D "$DIR" -m fast stop >/dev/null; rm -rf "$DIR" "$DIR.log"'
pg_start_throwaway call-centres-reads
[ "$(psql -At "$URL" -c 'select inet_server_port()')" = "$PORT" ]
CLEAN=(env -i "${DB_CLOCK_ENV[@]}" PATH="$PATH" HOME="$HOME" LANG=en_US.UTF-8)
"${CLEAN[@]}" DATABASE_URL="$URL" node scripts/migrate.mjs >/dev/null
"${CLEAN[@]}" CALL_CENTRES_READS_DB_URL="$URL" npx tsx --import ./scripts/tests/fixtures/call-centres-session/hooks.mjs scripts/tests/call-centres-reads-db.test.ts
