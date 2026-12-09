#!/usr/bin/env bash
# The pre-rendered opener (OpenAI audio) is served and rendered ONLY on an
# OpenAI-served call, against a THROWAWAY Postgres (127.0.0.1:<free port>,
# data in the git-ignored .tmp/ folder), then stops it. Every migration, then
# scripts/tests/opener-engine-db.test.ts (the real GET /api/agent/greeting-audio,
# the real warmGreetingAudioForUser, the real session payload for the
# equivalence; the render is a counting fake, never OpenAI).
# Never uses DATABASE_URL from your shell; clean env (no provider key).
set -euo pipefail
cd "$(dirname "$0")/.."
source scripts/lib/pg-free-port.sh
pick_free_port
pg_layout() {
  TMP=".tmp/opener-engine-${PORT}"
  DIR="$TMP/pg"
  PGLOG="$TMP/pg.log"
  BASE="postgres://postgres@127.0.0.1:${PORT}"
  URL="$BASE/postgres"
  HOOKS="scripts/tests/fixtures/campaigns-plan-gate/hooks.mjs"
  rm -rf "$TMP" && mkdir -p "$TMP"
}
pg_layout
pg_on_exit 'pg_ctl -D "$DIR" -m fast stop >/dev/null 2>&1 || true; rm -rf "$TMP"'
pg_start_throwaway opener-engine
[ "$(psql -At "$URL" -c 'select inet_server_port()')" = "$PORT" ]
CLEAN=(env -i "${DB_CLOCK_ENV[@]}" PATH="$PATH" HOME="$HOME" LANG=en_US.UTF-8)

"${CLEAN[@]}" DATABASE_URL="$URL" node scripts/migrate.mjs >/dev/null
"${CLEAN[@]}" OPENER_ENGINE_DB_TEST_URL="$URL" npx tsx --import "./$HOOKS" scripts/tests/opener-engine-db.test.ts
