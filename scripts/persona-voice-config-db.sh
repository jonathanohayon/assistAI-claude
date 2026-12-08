#!/usr/bin/env bash
# POST /api/admin/internal-set-persona writes `voice` + voice_config and the
# persona columns + persona_config together (the dashboard's writers), against a
# THROWAWAY Postgres (127.0.0.1:<free port>, data in the git-ignored .tmp/
# folder), then stops it:
#   scripts/tests/persona-voice-config-db.test.ts: stored style and fields
#   kept, a NULL voice_config written as the dashboard writes it, a stored v2
#   voice kept, a stored persona kept except the written fields, a NULL or
#   newer-version persona written as the dashboard writes it, the
#   INTERNAL_SECRET gate unchanged; EVERY voice / persona writer (6 routes)
#   leaves the stored contracts = the helpers' output; sign-up responses
#   byte-equal to a pinned fixture. Twilio / LiveKit / e-mail are doubles
#   (scripts/tests/fixtures/persona-voice-config/hooks.mjs).
# Asserts the state of THIS tree only (no comparison with main).
# Never uses DATABASE_URL from your shell; clean env (no provider key).
set -euo pipefail
cd "$(dirname "$0")/.."
source scripts/lib/pg-free-port.sh
pick_free_port
pg_layout() {
  TMP=".tmp/persona-voice-config-${PORT}"
  DIR="$TMP/pg"
  PGLOG="$TMP/pg.log"
  BASE="postgres://postgres@127.0.0.1:${PORT}"
  URL="$BASE/postgres"
  HOOKS="scripts/tests/fixtures/persona-voice-config/hooks.mjs"
  rm -rf "$TMP" && mkdir -p "$TMP"
}
pg_layout
pg_on_exit 'pg_ctl -D "$DIR" -m fast stop >/dev/null 2>&1 || true; rm -rf "$TMP"'
pg_start_throwaway persona-voice-config
[ "$(psql -At "$URL" -c 'select inet_server_port()')" = "$PORT" ]
CLEAN=(env -i "${DB_CLOCK_ENV[@]}" PATH="$PATH" HOME="$HOME" LANG=en_US.UTF-8)

"${CLEAN[@]}" DATABASE_URL="$URL" node scripts/migrate.mjs >/dev/null
"${CLEAN[@]}" PERSONA_VOICE_CONFIG_DB_TEST_URL="$URL" npx tsx --import "./$HOOKS" scripts/tests/persona-voice-config-db.test.ts
