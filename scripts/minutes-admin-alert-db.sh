#!/usr/bin/env bash
# The minutes admin alert (cron/billing Phase 5, lib/minutes-admin-alerts.ts)
# against a THROWAWAY Postgres (127.0.0.1:<free port>, data in the git-ignored
# .tmp/ folder), then stops it: scripts/tests/minutes-admin-alert-db.test.ts
# through the REAL cron route and the REAL alertAdmins, the senders and the
# clock injected (nothing is ever sent): 100 % then 200 % = exactly 2 alerts,
# re-runs none, a new period again, a trial vox account, reception never,
# USAGE_WARNINGS_ENABLED unset = no customer e-mail, no address / number,
# fail-open, and the trial gate on a vox connect trial account.
# No migration (the claim is an app_settings row). Never uses DATABASE_URL
# from your shell; clean env (no provider key). Mock data only.
set -euo pipefail
cd "$(dirname "$0")/.."
source scripts/lib/pg-free-port.sh
pick_free_port
pg_layout() {
  DIR=".tmp/pg-minutes-admin-alert-${PORT}"
  URL="postgres://postgres@127.0.0.1:${PORT}/postgres"
  rm -rf "$DIR" && mkdir -p "$DIR"
}
pg_layout
pg_on_exit 'pg_ctl -D "$DIR" -m fast stop >/dev/null; rm -rf "$DIR" "$DIR.log"'
pg_start_throwaway minutes-admin-alert
[ "$(psql -At "$URL" -c 'select inet_server_port()')" = "$PORT" ]
CLEAN=(env -i "${DB_CLOCK_ENV[@]}" PATH="$PATH" HOME="$HOME" LANG=en_US.UTF-8)
"${CLEAN[@]}" DATABASE_URL="$URL" node scripts/migrate.mjs >/dev/null
# The cron route imports lib/email.ts (next-intl's getTranslations): the
# shared test tsconfig maps "next-intl/server" to a stand-in.
source scripts/lib/next-intl-stub-tsconfig.sh
write_next_intl_stub_tsconfig
"${CLEAN[@]}" TSX_TSCONFIG_PATH="$NEXT_INTL_STUB_TSCONFIG" MINUTES_ALERT_DB_TEST_URL="$URL" \
  npx tsx scripts/tests/minutes-admin-alert-db.test.ts
