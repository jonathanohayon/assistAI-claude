#!/usr/bin/env bash
# Runs scripts/tests/migrate-log-db.test.ts against a THROWAWAY Postgres
# (127.0.0.1:<free port>, data in the git-ignored .tmp/ folder), then stops it:
# the REAL `node scripts/migrate.mjs` prints one "[migrate] applied <tag>" line
# per migration it applied, or "[migrate] up to date", and a failing log never
# fails the migration; a journal entry drizzle skipped is named in a WARNING
# line. Then scripts/tests/migration-monitor-db.test.ts: the monitor cron
# raises the critical alert for it (senders injected, nothing sent).
# Needs initdb/pg_ctl on PATH. Never uses DATABASE_URL from your shell; clean
# env (no ADMIN_* → the admin sync does not run).
set -euo pipefail
cd "$(dirname "$0")/.."
source scripts/lib/pg-free-port.sh
pick_free_port
pg_layout() {
  TMP=".tmp/migrate-log-${PORT}"
  DIR="$TMP/pg"
  URL="postgres://postgres@127.0.0.1:${PORT}/postgres"
  rm -rf "$TMP" && mkdir -p "$TMP/work"
}
pg_layout
pg_on_exit 'pg_ctl -D "$DIR" -m fast stop >/dev/null 2>&1 || true; rm -rf "$TMP"'
pg_start_throwaway migrate-log
[ "$(psql -At "$URL" -c 'select inet_server_port()')" = "$PORT" ]
env -i "${DB_CLOCK_ENV[@]}" PATH="$PATH" HOME="$HOME" MIGRATE_LOG_TEST_DATABASE_URL="$URL" MIGRATE_LOG_TEST_WORK="$PWD/$TMP/work" npx tsx scripts/tests/migrate-log-db.test.ts
# The monitor check, on a DB migrated by the real script.
MONITOR_URL="postgres://postgres@127.0.0.1:${PORT}/monitor"
psql -X -q -At -v ON_ERROR_STOP=1 "$URL" -c 'create database monitor'
env -i "${DB_CLOCK_ENV[@]}" PATH="$PATH" HOME="$HOME" DATABASE_URL="$MONITOR_URL" node scripts/migrate.mjs >/dev/null
# The cron route imports lib/email.ts (next-intl's getTranslations): the
# shared test tsconfig maps "next-intl/server" to a stand-in.
source scripts/lib/next-intl-stub-tsconfig.sh
write_next_intl_stub_tsconfig
env -i "${DB_CLOCK_ENV[@]}" PATH="$PATH" HOME="$HOME" LANG=en_US.UTF-8 TSX_TSCONFIG_PATH="$NEXT_INTL_STUB_TSCONFIG" MIGRATION_MONITOR_DB_TEST_URL="$MONITOR_URL" npx tsx scripts/tests/migration-monitor-db.test.ts
