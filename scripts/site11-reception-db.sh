#!/usr/bin/env bash
# SITE11, existing reception accounts when vox / leads goes live
# (scripts/tests/site11-reception-db.test.ts) against a THROWAWAY Postgres
# (127.0.0.1:<free port>, data in the git-ignored .tmp/ folder), then stops
# it: the session-config payloads and the dispatcher's dial byte-identical in
# the 4 SITES_LIVE combinations; with vox + leads live, existing connectors /
# campaigns kept and served, new ones refused (409 wrong_site), the legacy
# card and its routes gone, the stored settings kept. The session, the dial
# and the plan features are module doubles (fixtures/campaigns-plan-gate).
# Never uses DATABASE_URL from your shell; clean env; mock values only.
set -euo pipefail
cd "$(dirname "$0")/.."
source scripts/lib/pg-free-port.sh
pick_free_port
pg_layout() {
  TMP=".tmp/site11-reception-${PORT}"
  DIR="$TMP/pg"
  PGLOG="$TMP/pg.log"
  URL="postgres://postgres@127.0.0.1:${PORT}/postgres"
  HOOKS="scripts/tests/fixtures/campaigns-plan-gate/hooks.mjs"
  TEST="scripts/tests/site11-reception-db.test.ts"
  rm -rf "$TMP" && mkdir -p "$TMP"
}
pg_layout
pg_on_exit 'pg_ctl -D "$DIR" -m fast stop >/dev/null 2>&1 || true; rm -rf "$TMP"'
pg_start_throwaway site11-reception
[ "$(psql -At "$URL" -c 'select inet_server_port()')" = "$PORT" ]
env -i "${DB_CLOCK_ENV[@]}" PATH="$PATH" HOME="$HOME" DATABASE_URL="$URL" node scripts/migrate.mjs >/dev/null
env -i "${DB_CLOCK_ENV[@]}" PATH="$PATH" HOME="$HOME" TZ=UTC SITE11_DB_TEST_URL="$URL" npx tsx --import "./$HOOKS" "$TEST"
