#!/usr/bin/env bash
# The owner's e-mails about their own agent (lib/connectors/agent-alert.ts)
# against a THROWAWAY Postgres (127.0.0.1:<free port>, data in the git-ignored
# .tmp/ folder), then stops it: scripts/tests/agent-alert-db.test.ts drives the
# REAL POST /api/calls/end (once a day, calls ending together, recovery,
# tests, excluded agents, a failing or hanging sender). No network, no e-mail.
# Never uses DATABASE_URL from your shell; clean env (no provider key).
set -euo pipefail
cd "$(dirname "$0")/.."
source scripts/lib/pg-free-port.sh
pick_free_port
pg_layout() {
  TMP=".tmp/agent-alert-${PORT}"
  DIR="$TMP/pg"
  PGLOG="$TMP/pg.log"
  URL="postgres://postgres@127.0.0.1:${PORT}/postgres"
  rm -rf "$TMP" && mkdir -p "$TMP"
}
pg_layout
pg_on_exit 'pg_ctl -D "$DIR" -m fast stop >/dev/null 2>&1 || true; rm -rf "$TMP"'
pg_start_throwaway agent-alert
[ "$(psql -At "$URL" -c 'select inet_server_port()')" = "$PORT" ]
env -i "${DB_CLOCK_ENV[@]}" PATH="$PATH" HOME="$HOME" DATABASE_URL="$URL" node scripts/migrate.mjs >/dev/null
# /api/calls/end calls next-intl's getTranslations, which only runs inside
# Next: the shared test tsconfig maps "next-intl/server" to a stand-in.
source scripts/lib/next-intl-stub-tsconfig.sh
write_next_intl_stub_tsconfig
env -i "${DB_CLOCK_ENV[@]}" PATH="$PATH" HOME="$HOME" LANG=en_US.UTF-8 TSX_TSCONFIG_PATH="$NEXT_INTL_STUB_TSCONFIG" \
  AGENT_ALERT_DB_URL="$URL" npx tsx scripts/tests/agent-alert-db.test.ts
