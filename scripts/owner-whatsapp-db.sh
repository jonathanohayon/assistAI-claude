#!/usr/bin/env bash
# The owner's WhatsApp number through the three routes that save it, against a
# THROWAWAY Postgres (127.0.0.1:<free port>, data in the git-ignored .tmp/
# folder), then stops it: scripts/tests/owner-whatsapp-db.test.ts.
# Never uses DATABASE_URL from your shell; clean env (no provider key). The
# sign-in double: scripts/tests/fixtures/persona-voice-config/hooks.mjs.
set -euo pipefail
cd "$(dirname "$0")/.."
source scripts/lib/pg-free-port.sh
pick_free_port
pg_layout() {
  TMP=".tmp/owner-whatsapp-${PORT}"
  DIR="$TMP/pg"
  PGLOG="$TMP/pg.log"
  BASE="postgres://postgres@127.0.0.1:${PORT}"
  URL="$BASE/postgres"
  HOOKS="scripts/tests/fixtures/persona-voice-config/hooks.mjs"
  rm -rf "$TMP" && mkdir -p "$TMP"
}
pg_layout
pg_on_exit 'pg_ctl -D "$DIR" -m fast stop >/dev/null 2>&1 || true; rm -rf "$TMP"'
pg_start_throwaway owner-whatsapp
[ "$(psql -At "$URL" -c 'select inet_server_port()')" = "$PORT" ]
CLEAN=(env -i "${DB_CLOCK_ENV[@]}" PATH="$PATH" HOME="$HOME" LANG=en_US.UTF-8)

"${CLEAN[@]}" DATABASE_URL="$URL" node scripts/migrate.mjs >/dev/null
"${CLEAN[@]}" ONLY="${ONLY:-}" OWNER_WHATSAPP_DB_TEST_URL="$URL" npx tsx --import "./$HOOKS" scripts/tests/owner-whatsapp-db.test.ts
