#!/usr/bin/env bash
# The verified gate against a THROWAWAY Postgres (scripts/tests/verified-gate-db.test.ts):
# a real sign-up (unverified) is refused on a write, verifies itself through
# the real /api/auth/verify-email, then passes. Local Postgres only.
#   bash scripts/verified-gate-db.sh
set -euo pipefail
cd "$(dirname "$0")/.."
source scripts/lib/pg-free-port.sh
pick_free_port
pg_layout() {
  TMP=".tmp/verified-gate-${PORT}"
  DIR="$TMP/pg"
  PGLOG="$TMP/pg.log"
  URL="postgres://postgres@127.0.0.1:${PORT}/postgres"
  rm -rf "$TMP" && mkdir -p "$TMP"
}
pg_layout
pg_on_exit 'pg_ctl -D "$DIR" -m fast stop >/dev/null 2>&1 || true; rm -rf "$TMP"'
pg_start_throwaway verified-gate
[ "$(psql -At "$URL" -c 'select inet_server_port()')" = "$PORT" ]
env -i "${DB_CLOCK_ENV[@]}" PATH="$PATH" HOME="$HOME" LANG=en_US.UTF-8 DATABASE_URL="$URL" node scripts/migrate.mjs >/dev/null
env -i "${DB_CLOCK_ENV[@]}" PATH="$PATH" HOME="$HOME" LANG=en_US.UTF-8 VERIFIED_GATE_DB_URL="$URL" \
  npx tsx --import ./scripts/tests/fixtures/campaigns-plan-gate/hooks.mjs scripts/tests/verified-gate-db.test.ts
