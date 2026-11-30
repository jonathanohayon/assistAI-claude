#!/usr/bin/env bash
# Voice sample plans follow OUR engine language table, against a THROWAWAY
# Postgres (127.0.0.1:<free port>, data in the git-ignored .tmp/ folder),
# then stops it: scripts/tests/voice-sample-plans-db.test.ts runs the REAL
# routes (POST /api/admin/voice-samples/generate, GET /api/voice/samples,
# the audio route) and the picker's voiceChoiceOn with FAKE renderers only
# (no provider call: fetch blocked, ws swapped for a counting double).
# Never uses DATABASE_URL from your shell; clean env (no provider key).
set -euo pipefail
cd "$(dirname "$0")/.."
source scripts/lib/pg-free-port.sh
pick_free_port
pg_layout() {
  TMP=".tmp/voice-sample-plans-${PORT}"
  DIR="$TMP/pg"
  PGLOG="$TMP/pg.log"
  BASE="postgres://postgres@127.0.0.1:${PORT}"
  URL="$BASE/postgres"
  HOOKS="scripts/tests/fixtures/voice-sample-plans/hooks.mjs"
  rm -rf "$TMP" && mkdir -p "$TMP/work"
}
pg_layout
pg_on_exit 'pg_ctl -D "$DIR" -m fast stop >/dev/null 2>&1 || true; rm -rf "$TMP"'
pg_start_throwaway voice-sample-plans
[ "$(psql -At "$URL" -c 'select inet_server_port()')" = "$PORT" ]
CLEAN=(env -i "${DB_CLOCK_ENV[@]}" PATH="$PATH" HOME="$HOME" LANG=en_US.UTF-8)

"${CLEAN[@]}" DATABASE_URL="$URL" node scripts/migrate.mjs >/dev/null
"${CLEAN[@]}" VOICE_SAMPLE_PLANS_DB_TEST_URL="$URL" npx tsx --import "./$HOOKS" scripts/tests/voice-sample-plans-db.test.ts
