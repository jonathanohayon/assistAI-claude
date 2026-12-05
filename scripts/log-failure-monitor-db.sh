#!/usr/bin/env bash
# Runs scripts/tests/log-failure-monitor-db.test.ts against a THROWAWAY
# Postgres (127.0.0.1:<free port>, data in the git-ignored .tmp/ folder),
# migrated by the real scripts/migrate.mjs, then stops it: a FORCED events
# insert failure through the real logEvent is counted by event name, and the
# real monitor cron route sends ONE warning a day for it (senders injected,
# nothing sent). Needs initdb/pg_ctl on PATH. Never uses DATABASE_URL from
# your shell; clean env.
set -euo pipefail
cd "$(dirname "$0")/.."
source scripts/lib/pg-free-port.sh
pick_free_port
pg_layout() {
  TMP=".tmp/log-failure-monitor-${PORT}"
  DIR="$TMP/pg"
  URL="postgres://postgres@127.0.0.1:${PORT}/postgres"
  rm -rf "$TMP" && mkdir -p "$TMP"
}
pg_layout
pg_on_exit 'pg_ctl -D "$DIR" -m fast stop >/dev/null 2>&1 || true; rm -rf "$TMP"'
pg_start_throwaway log-failure-monitor
[ "$(psql -At "$URL" -c 'select inet_server_port()')" = "$PORT" ]
env -i "${DB_CLOCK_ENV[@]}" PATH="$PATH" HOME="$HOME" DATABASE_URL="$URL" node scripts/migrate.mjs >/dev/null
# The cron route imports lib/email.ts (next-intl's getTranslations): the
# shared test tsconfig maps "next-intl/server" to a stand-in.
source scripts/lib/next-intl-stub-tsconfig.sh
write_next_intl_stub_tsconfig
env -i "${DB_CLOCK_ENV[@]}" PATH="$PATH" HOME="$HOME" LANG=en_US.UTF-8 TSX_TSCONFIG_PATH="$NEXT_INTL_STUB_TSCONFIG" LOG_FAILURE_MONITOR_DB_TEST_URL="$URL" npx tsx scripts/tests/log-failure-monitor-db.test.ts
