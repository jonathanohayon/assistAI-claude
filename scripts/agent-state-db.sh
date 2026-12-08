#!/usr/bin/env bash
# Runs scripts/tests/agent-state-db.test.ts against a THROWAWAY Postgres
# (127.0.0.1:<free port>, data in the git-ignored .tmp/ folder), then stops it.
# Needs initdb/pg_ctl on PATH. Never uses DATABASE_URL from your shell, and
# runs with a clean env so no LiveKit/Twilio/OpenAI/email credential is
# visible. The hero's other fields are compared byte for byte against a
# COMMITTED copy of main's lib/dashboard-stats.ts
# (scripts/tests/fixtures/agent-state/dashboard-stats.main.ts), not against
# the `origin/main` git ref: #367's lesson, a suite that reads main at test
# time depends on the remote's state and goes red once a PR merges.
set -euo pipefail
cd "$(dirname "$0")/.."
source scripts/lib/pg-free-port.sh
pick_free_port
pg_layout() {
  DIR=".tmp/pg-agent-state-${PORT}"
  URL="postgres://postgres@127.0.0.1:${PORT}/postgres"
  rm -rf "$DIR" && mkdir -p "$DIR"
}
pg_layout
pg_on_exit 'pg_ctl -D "$DIR" -m fast stop >/dev/null; rm -rf "$DIR" "$DIR.log"'
pg_start_throwaway agent-state
[ "$(psql -At "$URL" -c 'select inet_server_port()')" = "$PORT" ]
env -i "${DB_CLOCK_ENV[@]}" PATH="$PATH" HOME="$HOME" DATABASE_URL="$URL" node scripts/migrate.mjs
env -i "${DB_CLOCK_ENV[@]}" PATH="$PATH" HOME="$HOME" AGENT_STATE_DB_URL="$URL" AGENT_STATE_MAIN_STATS="$PWD/scripts/tests/fixtures/agent-state/dashboard-stats.main.ts" \
  npx tsx scripts/tests/agent-state-db.test.ts
