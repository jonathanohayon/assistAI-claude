#!/usr/bin/env bash
# The receptionist voice counts (lib/admin/voice-counts.ts, GET
# /api/admin/voice-counts) against a THROWAWAY Postgres (127.0.0.1:<free
# port>, data in the git-ignored .tmp/ folder), then stops it:
# scripts/tests/voice-counts-db.test.ts through the REAL route and the REAL
# query: seeded agent_configs rows give exactly the expected four counts
# (voice style / no voice / voice id drift / persona drift);
# signed out 401, a tenant 403; the body is the four integer counts only (no
# account id, e-mail, name or voice id); nothing is written (every table's
# md5 identical, agent_configs.updated_at unchanged, no event — not even for
# an unreadable stored voice). No migration. Never uses DATABASE_URL from
# your shell; clean env (no provider key). Mock data only.
set -euo pipefail
cd "$(dirname "$0")/.."
source scripts/lib/pg-free-port.sh
pick_free_port
pg_layout() {
  DIR=".tmp/pg-voice-counts-${PORT}"
  URL="postgres://postgres@127.0.0.1:${PORT}/postgres"
  rm -rf "$DIR" && mkdir -p "$DIR"
}
pg_layout
pg_on_exit 'pg_ctl -D "$DIR" -m fast stop >/dev/null; rm -rf "$DIR" "$DIR.log"'
pg_start_throwaway voice-counts
[ "$(psql -At "$URL" -c 'select inet_server_port()')" = "$PORT" ]
CLEAN=(env -i "${DB_CLOCK_ENV[@]}" PATH="$PATH" HOME="$HOME" LANG=en_US.UTF-8)
"${CLEAN[@]}" DATABASE_URL="$URL" node scripts/migrate.mjs >/dev/null
"${CLEAN[@]}" VOICE_COUNTS_DB_TEST_URL="$URL" \
  npx tsx --import "./scripts/tests/fixtures/voice-counts/hooks.mjs" scripts/tests/voice-counts-db.test.ts
