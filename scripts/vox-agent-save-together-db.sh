#!/usr/bin/env bash
# Runs scripts/tests/vox-agent-save-together-db.test.ts against a THROWAWAY
# Postgres (127.0.0.1:<free port>, data in the git-ignored .tmp/ folder),
# then stops it: the one-request save of a vox agent and its voice
# (PATCH /api/vox/connectors/[id]/save) keeps both or neither, whatever is
# refused or fails, and answers as recorded.
# RECORD=<file>: writes the answers there instead of comparing them.
# The suite's clock is FIXED (DB_TEST_AT, default Mon 2026-12-07 10:00
# Asia/Jerusalem) unless the caller sets one.
# Never uses DATABASE_URL from your shell; clean env (no provider key).
set -euo pipefail
cd "$(dirname "$0")/.."
export DB_TEST_AT="${DB_TEST_AT:-2026-12-07T10:00:00+02:00}"
source scripts/lib/pg-free-port.sh
pick_free_port
pg_layout() {
  TMP=".tmp/vox-agent-save-together-${PORT}"
  DIR="$TMP/pg"
  PGLOG="$TMP/pg.log"
  URL="postgres://postgres@127.0.0.1:${PORT}/postgres"
  HOOKS="scripts/tests/fixtures/connectors-write/hooks.mjs"
  rm -rf "$TMP" && mkdir -p "$TMP/work"
}
pg_layout
pg_on_exit 'pg_ctl -D "$DIR" -m fast stop >/dev/null 2>&1 || true; rm -rf "$TMP"'
pg_start_throwaway vox-agent-save-together
[ "$(psql -At "$URL" -c 'select inet_server_port()')" = "$PORT" ]
CLEAN=(env -i "${DB_CLOCK_ENV[@]}" PATH="$PATH" HOME="$HOME" LANG=en_US.UTF-8)

"${CLEAN[@]}" DATABASE_URL="$URL" node scripts/migrate.mjs >/dev/null
"${CLEAN[@]}" VOX_AGENT_SAVE_TOGETHER_DB_TEST_URL="$URL" RECORD="${RECORD:-}" npx tsx --import "./$HOOKS" scripts/tests/vox-agent-save-together-db.test.ts
