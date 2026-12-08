#!/usr/bin/env bash
# The admin "coût réel par minute" tile against a THROWAWAY Postgres
# (127.0.0.1:<free port>, data in the git-ignored .tmp/ folder), then stops it:
# scripts/tests/real-cost-per-minute-db.test.ts seeds mock calls + call_metrics
# events and checks lib/finance/real-cost.ts at FIXED instants (window edges,
# the 20 s rule, tests, « sans mesure », Σ / mean / median / p10–p90, the low
# sample threshold, the join) and GET /api/admin/real-cost-per-minute (admin
# 200, tenant 403, signed out 401). Run it under TZ=UTC and TZ=Asia/Jerusalem.
# No migration. Never uses DATABASE_URL from your shell; clean env.
set -euo pipefail
cd "$(dirname "$0")/.."
source scripts/lib/pg-free-port.sh
pick_free_port
pg_layout() {
  TMP=".tmp/real-cost-per-minute-${PORT}"
  DIR="$TMP/pg"
  PGLOG="$TMP/pg.log"
  BASE="postgres://postgres@127.0.0.1:${PORT}"
  URL="$BASE/postgres"
  HOOKS="scripts/tests/fixtures/campaigns-plan-gate/hooks.mjs"
  rm -rf "$TMP" && mkdir -p "$TMP/work"
}
pg_layout
pg_on_exit 'pg_ctl -D "$DIR" -m fast stop >/dev/null 2>&1 || true; rm -rf "$TMP"'
pg_start_throwaway real-cost-per-minute
[ "$(psql -At "$URL" -c 'select inet_server_port()')" = "$PORT" ]
CLEAN=(env -i "${DB_CLOCK_ENV[@]}" PATH="$PATH" HOME="$HOME" LANG=en_US.UTF-8)
"${CLEAN[@]}" DATABASE_URL="$URL" node scripts/migrate.mjs >/dev/null
"${CLEAN[@]}" REAL_COST_DB_TEST_URL="$URL" npx tsx --import "./$HOOKS" scripts/tests/real-cost-per-minute-db.test.ts
