#!/usr/bin/env bash
# The admin-editable demo agent against a THROWAWAY Postgres (127.0.0.1:<free
# port>, data in the git-ignored .tmp/ folder), then stops it:
# scripts/tests/demo-agent-db.test.ts. No migration of its own (app_settings).
# Never uses DATABASE_URL from your shell; clean env: no provider key, the
# model request is answered by a fake fetch. Mock data only (example.com).
set -euo pipefail
cd "$(dirname "$0")/.."
source scripts/lib/pg-free-port.sh
pick_free_port
pg_layout() {
  DIR=".tmp/pg-demo-agent-${PORT}"
  URL="postgres://postgres@127.0.0.1:${PORT}/postgres"
  rm -rf "$DIR" && mkdir -p "$DIR"
}
pg_layout
pg_on_exit 'pg_ctl -D "$DIR" -m fast stop >/dev/null; rm -rf "$DIR" "$DIR.log"'
pg_start_throwaway demo-agent
[ "$(psql -At "$URL" -c 'select inet_server_port()')" = "$PORT" ]
CLEAN=(env -i "${DB_CLOCK_ENV[@]}" PATH="$PATH" HOME="$HOME" LANG=en_US.UTF-8 TZ=UTC)
"${CLEAN[@]}" DATABASE_URL="$URL" node scripts/migrate.mjs >/dev/null
"${CLEAN[@]}" DEMO_AGENT_DB_TEST_URL="$URL" \
  npx tsx --import "./scripts/tests/fixtures/voice-try/hooks.mjs" scripts/tests/demo-agent-db.test.ts
