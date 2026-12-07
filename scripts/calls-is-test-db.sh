#!/usr/bin/env bash
# calls.is_test (migration 0076, lib/calls/is-test.ts) against a THROWAWAY
# Postgres (127.0.0.1:<free port>, data in the git-ignored .tmp/ folder), then
# stops it:
#   0. migration 0076 writes NO data: on the seeded database at 0075
#      (scripts/fixtures/mission-m2a-seed.sql + mock calls), the md5 of EVERY
#      public table's rows is identical before and after; the only schema
#      change is calls.is_test (boolean NOT NULL DEFAULT false); calls rows
#      not rewritten (xmin); ledger +1; a re-run and the raw SQL again are
#      no-ops; the worker payload snapshot is byte-identical at 0075 and at
#      0076 (only while 0076 is the newest migration);
#   1. scripts/tests/calls-is-test-db.test.ts: the REAL calls/end handler
#      (isTest true / absent / false), and every reader of calls (excludes or
#      counts tests), the trial gate's statement;
#   2. worker payloads with is_test true on every call: byte-identical to the
#      same database with every is_test false (never served to the worker).
# Never uses DATABASE_URL from your shell; clean env (no provider key).
set -euo pipefail
cd "$(dirname "$0")/.."
source scripts/lib/pg-free-port.sh
pick_free_port
pg_layout() {
  TMP=".tmp/calls-is-test-${PORT}"
  DIR="$TMP/pg"
  PGLOG="$TMP/pg.log"
  BASE="postgres://postgres@127.0.0.1:${PORT}"
  URL="$BASE/postgres"
  HOOKS="scripts/tests/fixtures/calls-is-test/hooks.mjs"
  rm -rf "$TMP" && mkdir -p "$TMP/work"
}
pg_layout
pg_on_exit 'pg_ctl -D "$DIR" -m fast stop >/dev/null 2>&1 || true; rm -rf "$TMP"'
pg_start_throwaway calls-is-test
[ "$(psql -At "$URL" -c 'select inet_server_port()')" = "$PORT" ]
CLEAN=(env -i "${DB_CLOCK_ENV[@]}" PATH="$PATH" HOME="$HOME" LANG=en_US.UTF-8)

q() { psql -X -q -At -v ON_ERROR_STOP=1 "$1" "${@:2}"; }

# ── 0. Migration 0076 writes no data ────────────────────────────────────
source scripts/lib/migrate-upto.sh
migration_sorts_after_all_before 0076_calls_is_test
M="$BASE/m76"
psql -X -q -v ON_ERROR_STOP=1 "$URL" -c "CREATE DATABASE m76"
migrate_upto 0075_events_user_event_created "$M" "$TMP/work/m75"
psql -X -q -v ON_ERROR_STOP=1 "$M" -f scripts/fixtures/mission-m2a-seed.sql
q "$M" -c "INSERT INTO calls (user_id, from_number, to_number, duration_seconds) SELECT id, '+15550000801', '+15550000802', 60 FROM users"
PAYLOAD_PROOF=0
[ "$(node -e 'const j=require("./drizzle/meta/_journal.json");process.stdout.write(j.entries[j.entries.length-1].tag)')" = "0076_calls_is_test" ] && PAYLOAD_PROOF=1
mig_snapshot() { [ "$PAYLOAD_PROOF" = 1 ] || return 0; "${CLEAN[@]}" SNAP_OUT="$PWD/$TMP/$1" DATABASE_URL="$M" INTERNAL_SECRET=mock npx tsx scripts/config-bytes-snapshot.ts >/dev/null; }
mig_snapshot snap-m75.json
schema() { q "$M" -c "SELECT table_name || '.' || column_name || ' ' || data_type || ' ' || is_nullable || ' ' || coalesce(column_default, '') FROM information_schema.columns WHERE table_schema = 'public' ORDER BY 1"; }
schema > "$TMP/work/schema-before"
TABLES="$(q "$M" -c "SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE' ORDER BY 1")"
for t in $TABLES; do
  q "$M" -c "SELECT string_agg(quote_ident(column_name), ',' ORDER BY ordinal_position) FROM information_schema.columns WHERE table_schema = 'public' AND table_name = '$t'" > "$TMP/work/cols-$t"
done
snap() {
  for t in $TABLES; do
    q "$M" -c "SELECT '$t', count(*), md5(coalesce(string_agg(x::text, E'\n' ORDER BY x::text), '')) FROM (SELECT $(cat "$TMP/work/cols-$t") FROM \"$t\") x"
  done
}
snap > "$TMP/work/md5-before"
CALLS_N="$(q "$M" -c 'SELECT count(*) FROM calls')"
[ "$CALLS_N" -gt 0 ] || { echo "no mock calls to prove the migration on" >&2; exit 1; }
grep -q "^calls|${CALLS_N}|" "$TMP/work/md5-before"
XMIN() { q "$M" -c "SELECT string_agg(xmin::text, ',' ORDER BY id) FROM calls"; }
XMIN_BEFORE="$(XMIN)"
LEDGER_BEFORE="$(q "$M" -c 'SELECT count(*) FROM drizzle.__drizzle_migrations')"
migrate_upto 0076_calls_is_test "$M" "$TMP/work/m76"
snap > "$TMP/work/md5-after"
schema > "$TMP/work/schema-after"
diff -u "$TMP/work/md5-before" "$TMP/work/md5-after" || { echo "migration 0076 changed table data" >&2; exit 1; }
SCHEMA_DIFF="$(diff "$TMP/work/schema-before" "$TMP/work/schema-after" | grep '^[<>]' || true)"
[ "$SCHEMA_DIFF" = "> calls.is_test boolean NO false" ] || { echo "unexpected schema diff:"; echo "$SCHEMA_DIFF"; exit 1; } >&2
[ "$(XMIN)" = "$XMIN_BEFORE" ] || { echo "migration 0076 rewrote calls rows" >&2; exit 1; }
[ "$(q "$M" -c 'SELECT count(*) FROM drizzle.__drizzle_migrations')" = "$((LEDGER_BEFORE + 1))" ]
[ "$(q "$M" -c 'SELECT count(*) FROM calls WHERE is_test')" = "0" ]
migrate_upto 0076_calls_is_test "$M" "$TMP/work/m76b"
q "$M" -f drizzle/0076_calls_is_test.sql
[ "$(q "$M" -c 'SELECT count(*) FROM drizzle.__drizzle_migrations')" = "$((LEDGER_BEFORE + 1))" ]
[ "$(XMIN)" = "$XMIN_BEFORE" ]
snap > "$TMP/work/md5-rerun"
cmp -s "$TMP/work/md5-after" "$TMP/work/md5-rerun"
mig_snapshot snap-m76.json
if [ "$PAYLOAD_PROOF" = 1 ]; then
  cmp -s "$TMP/snap-m75.json" "$TMP/snap-m76.json" || { echo "payload snapshot differs at 0075 vs 0076" >&2; exit 1; }
  N="$(node -e 'console.log(Object.keys(JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"))).length)' "$TMP/snap-m75.json")"
  echo "migration 0076: ${N}-case payloads identical at 0075 / 0076"
else
  echo "migration 0076: the 0075-vs-0076 payload proof is skipped (0076 is no longer the newest migration; it held when 0076 landed)"
fi
echo "migration 0076: $(echo "$TABLES" | wc -w | tr -d ' ') tables, row md5 identical before/after; schema diff = calls.is_test (boolean NOT NULL DEFAULT false); calls xmin unchanged; ledger +1; re-run no-op"

# ── 1. The DB test (real calls/end + every reader of calls) ─────────────
"${CLEAN[@]}" DATABASE_URL="$URL" node scripts/migrate.mjs >/dev/null
# /api/calls/end calls next-intl's getTranslations: the shared stub tsconfig.
source scripts/lib/next-intl-stub-tsconfig.sh
write_next_intl_stub_tsconfig
"${CLEAN[@]}" TSX_TSCONFIG_PATH="$NEXT_INTL_STUB_TSCONFIG" CALLS_IS_TEST_DB_URL="$URL" \
  npx tsx --import "./$HOOKS" scripts/tests/calls-is-test-db.test.ts

# ── 2. Worker payloads: is_test is never served to the worker ───────────
SNAP="$BASE/snap"
psql -X -q -v ON_ERROR_STOP=1 "$URL" -c "CREATE DATABASE snap"
"${CLEAN[@]}" DATABASE_URL="$SNAP" node scripts/migrate.mjs >/dev/null
psql -X -q -v ON_ERROR_STOP=1 "$SNAP" -f scripts/fixtures/mission-m2a-seed.sql
sq() { psql -X -q -At -v ON_ERROR_STOP=1 "$SNAP" "$@"; }
sq -c "INSERT INTO calls (user_id, from_number, to_number, duration_seconds) SELECT id, '+15550000801', '+15550000802', 60 FROM users"
snapshot() { "${CLEAN[@]}" SNAP_OUT="$PWD/$TMP/$1" DATABASE_URL="$SNAP" INTERNAL_SECRET=mock npx tsx scripts/config-bytes-snapshot.ts >/dev/null; }
snapshot snap-false.json
sq -c "UPDATE calls SET is_test = true"
[ "$(sq -c 'SELECT count(*) FROM calls WHERE NOT is_test')" = "0" ]
snapshot snap-true.json
N="$(node -e 'console.log(Object.keys(JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"))).length)' "$TMP/snap-false.json")"
[ "$N" -gt 0 ] || { echo "empty payload snapshot" >&2; exit 1; }
cmp -s "$TMP/snap-false.json" "$TMP/snap-true.json" || { echo "payload snapshot differs with is_test set" >&2; exit 1; }
echo "worker payloads: ${N} responses byte-identical with every calls.is_test false / true"
