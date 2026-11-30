#!/usr/bin/env bash
# One product family per site (lib/site-offers.ts: vox = Connect, leads =
# sales, reception = everything until SITE11) and the site-aware early sender
# check, through the REAL routes (scripts/tests/vox-connect-only-db.test.ts)
# against a THROWAWAY Postgres (127.0.0.1:<free port>, data in the
# git-ignored .tmp/ folder), then stops it. Every plan / trial / order path,
# tenant and admin: a vox or leads account → 409 wrong_site with zero side
# effects (no row, no event, no HYP request, no e-mail); a reception account
# → as today. HYP is a mock (fetch refuses every other host), the session and
# the e-mail SDK are module doubles. Never uses DATABASE_URL from your shell;
# clean env; every secret and sender is a mock value. Mock data only.
set -euo pipefail
cd "$(dirname "$0")/.."
source scripts/lib/pg-free-port.sh
pick_free_port
pg_layout() {
  DIR=".tmp/pg-vox-connect-only-${PORT}"
  URL="postgres://postgres@127.0.0.1:${PORT}/postgres"
  rm -rf "$DIR" && mkdir -p "$DIR"
}
pg_layout
pg_on_exit 'pg_ctl -D "$DIR" -m fast stop >/dev/null; rm -rf "$DIR" "$DIR.log"'
PG_START_ENV=(env -i "${DB_CLOCK_ENV[@]}" PATH="$PATH" HOME="$HOME" LANG=en_US.UTF-8)
pg_start_throwaway vox-connect-only
[ "$(psql -At "$URL" -c 'select inet_server_port()')" = "$PORT" ]
CLEAN=(env -i "${DB_CLOCK_ENV[@]}" PATH="$PATH" HOME="$HOME" LANG=en_US.UTF-8)
"${CLEAN[@]}" DATABASE_URL="$URL" node scripts/migrate.mjs >/dev/null
"${CLEAN[@]}" TZ=UTC VOXONLY_DB_TEST_URL="$URL" \
  npx tsx --import "./scripts/tests/fixtures/hyp-orders/hooks.mjs" scripts/tests/vox-connect-only-db.test.ts
