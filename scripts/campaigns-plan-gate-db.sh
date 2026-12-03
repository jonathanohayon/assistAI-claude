#!/usr/bin/env bash
# Runs scripts/tests/campaigns-plan-gate-db.test.ts against a THROWAWAY
# Postgres (127.0.0.1:<free port>, data in the git-ignored .tmp/ folder), then stops it:
#   this tree: admin + entitled plan byte-identical to the COMMITTED snapshot
#   (scripts/tests/fixtures/campaigns-plan-gate/main-snapshot.json, recorded
#   once from origin/main 29ed9de2 through main's handlers, deterministic:
#   two recordings md5-identical), a plan without the feature refused,
#   test-call limits. It used to re-record from origin/main's tree on every
#   run with THIS tree's node_modules, which breaks as soon as a branch
#   removes a dependency main still imports (#510: xlsx). A suite never
#   assumes origin/main. To re-record after a deliberate behaviour change:
#   run the test with CAMPGATE_PHASE=main on that tree, by hand.
# The session and the dial are test doubles (module hooks): nothing is dialled.
# Never uses DATABASE_URL from your shell; clean env (no LiveKit/Twilio key).
set -euo pipefail
cd "$(dirname "$0")/.."
source scripts/lib/pg-free-port.sh
pick_free_port
pg_layout() {
  TMP=".tmp/campaigns-plan-gate-${PORT}"
  DIR="$TMP/pg"
  PGLOG="$TMP/pg.log"
  URL="postgres://postgres@127.0.0.1:${PORT}/postgres"
  SNAP="$PWD/scripts/tests/fixtures/campaigns-plan-gate/main-snapshot.json"
  HOOKS="scripts/tests/fixtures/campaigns-plan-gate/hooks.mjs"
  TEST="scripts/tests/campaigns-plan-gate-db.test.ts"
  rm -rf "$TMP" && mkdir -p "$TMP"
}
pg_layout
pg_on_exit 'pg_ctl -D "$DIR" -m fast stop >/dev/null 2>&1 || true; rm -rf "$TMP"'
pg_start_throwaway campaigns-plan-gate
[ "$(psql -At "$URL" -c 'select inet_server_port()')" = "$PORT" ]
env -i "${DB_CLOCK_ENV[@]}" PATH="$PATH" HOME="$HOME" DATABASE_URL="$URL" node scripts/migrate.mjs

echo "== this tree vs the committed main snapshot"
env -i "${DB_CLOCK_ENV[@]}" PATH="$PATH" HOME="$HOME" CAMPGATE_DB_URL="$URL" CAMPGATE_PHASE=branch \
  CAMPGATE_SNAPSHOT="$SNAP" npx tsx --import "./$HOOKS" "$TEST"
