#!/usr/bin/env bash
# #708 the pre-#706 orphan events scrub (trial-cleanup step), against a THROWAWAY Postgres
# (127.0.0.1:<free port>, data in the git-ignored .tmp/ folder), then stops it:
# scripts/tests/orphan-events-scrub-db.test.ts seeds user-less events before and
# after the cutoff plus a live account's, runs lib/events/orphan-scrub-run.ts in
# count-only mode (the whole events table byte-identical) and in write mode
# (content-gated, idempotent, drains by the cap). Never uses DATABASE_URL from your shell; clean env.
set -euo pipefail
cd "$(dirname "$0")/.."
source scripts/lib/pg-free-port.sh
pick_free_port
pg_layout() {
  TMP=".tmp/orphan-events-scrub-${PORT}"
  DIR="$TMP/pg"
  PGLOG="$TMP/pg.log"
  BASE="postgres://postgres@127.0.0.1:${PORT}"
  URL="$BASE/postgres"
  HOOKS="scripts/tests/fixtures/campaigns-plan-gate/hooks.mjs"
  rm -rf "$TMP" && mkdir -p "$TMP/work"
}
pg_layout
pg_on_exit 'pg_ctl -D "$DIR" -m fast stop >/dev/null 2>&1 || true; rm -rf "$TMP"'
pg_start_throwaway orphan-events-scrub
[ "$(psql -At "$URL" -c 'select inet_server_port()')" = "$PORT" ]
CLEAN=(env -i "${DB_CLOCK_ENV[@]}" PATH="$PATH" HOME="$HOME" LANG=en_US.UTF-8)
"${CLEAN[@]}" DATABASE_URL="$URL" node scripts/migrate.mjs >/dev/null
"${CLEAN[@]}" ORPHAN_EVENTS_SCRUB_DB_TEST_URL="$URL" npx tsx --import "./$HOOKS" scripts/tests/orphan-events-scrub-db.test.ts
