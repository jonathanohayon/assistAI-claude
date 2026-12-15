#!/usr/bin/env bash
# #671 OpenAI GPT-Live against a THROWAWAY Postgres (127.0.0.1:<free port>,
# data in the git-ignored .tmp/ folder), then stops it: every migration + the
# mission seed (scripts/fixtures/mission-m2a-seed.sql), then
# scripts/tests/gpt-live-db.test.ts through the real routes: to GPT-Live and
# back byte-identical, the write guard, Hebrew refused / served on OpenAI, no
# product override, the admin engine route's state, Finance's per-row cost.
# Never uses DATABASE_URL from your shell; clean env.
set -euo pipefail
cd "$(dirname "$0")/.."
source scripts/lib/pg-free-port.sh
pick_free_port
pg_layout() {
  TMP=".tmp/gpt-live-${PORT}"
  DIR="$TMP/pg"
  PGLOG="$TMP/pg.log"
  BASE="postgres://postgres@127.0.0.1:${PORT}"
  URL="$BASE/postgres"
  HOOKS="scripts/tests/fixtures/campaigns-plan-gate/hooks.mjs"
  rm -rf "$TMP" && mkdir -p "$TMP/work"
}
pg_layout
pg_on_exit 'pg_ctl -D "$DIR" -m fast stop >/dev/null 2>&1 || true; rm -rf "$TMP"'
pg_start_throwaway gpt-live
[ "$(psql -At "$URL" -c 'select inet_server_port()')" = "$PORT" ]
CLEAN=(env -i "${DB_CLOCK_ENV[@]}" PATH="$PATH" HOME="$HOME" LANG=en_US.UTF-8)
"${CLEAN[@]}" DATABASE_URL="$URL" node scripts/migrate.mjs >/dev/null
psql -X -q -v ON_ERROR_STOP=1 "$URL" -f scripts/fixtures/mission-m2a-seed.sql
"${CLEAN[@]}" GPT_LIVE_DB_TEST_URL="$URL" npx tsx --import "./$HOOKS" scripts/tests/gpt-live-db.test.ts
