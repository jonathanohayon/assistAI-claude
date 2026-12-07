#!/usr/bin/env bash
# Runs scripts/tests/connector-voice-view-db.test.ts against a THROWAWAY
# Postgres (127.0.0.1:<free port>, data in the git-ignored .tmp/ folder),
# then stops it: the « Voix et style » read (lib/voice/connector-voice-view.ts)
# on real rows (live / deleted / another account's connector, the account's
# engine and the product default, ifMatch across a name / number edit).
# Never uses DATABASE_URL from your shell; clean env (no provider key).
set -euo pipefail
cd "$(dirname "$0")/.."
source scripts/lib/pg-free-port.sh
pick_free_port
pg_layout() {
  DIR=".tmp/pg-connector-voice-view-${PORT}"
  URL="postgres://postgres@127.0.0.1:${PORT}/postgres"
  rm -rf "$DIR" && mkdir -p "$DIR"
}
pg_layout
pg_on_exit 'pg_ctl -D "$DIR" -m fast stop >/dev/null; rm -rf "$DIR" "$DIR.log"'
pg_start_throwaway connector-voice-view
[ "$(psql -At "$URL" -c 'select inet_server_port()')" = "$PORT" ]
CLEAN=(env -i "${DB_CLOCK_ENV[@]}" PATH="$PATH" HOME="$HOME" LANG=en_US.UTF-8)
"${CLEAN[@]}" DATABASE_URL="$URL" node scripts/migrate.mjs >/dev/null
psql -X -q -v ON_ERROR_STOP=1 "$URL" -f scripts/fixtures/mission-m2a-seed.sql
"${CLEAN[@]}" CONNECTOR_VOICE_VIEW_DB_TEST_URL="$URL" npx tsx scripts/tests/connector-voice-view-db.test.ts
