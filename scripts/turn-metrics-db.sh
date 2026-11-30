#!/usr/bin/env bash
# Per-turn response times (calls.turn_metrics, migration 0069) against a
# THROWAWAY Postgres (127.0.0.1:<free port>, data in the git-ignored .tmp/
# folder), then stops it:
#   0. migration 0069 writes NO data: on the seeded database at 0068
#      (scripts/fixtures/mission-m2a-seed.sql + mock calls), the md5 of EVERY
#      public table's rows is identical before and after; the only schema
#      change is the nullable calls.turn_metrics; calls rows not rewritten
#      (xmin); ledger +1; a re-run and the raw SQL again are no-ops; the
#      41-case worker payload snapshot is byte-identical at 0068 and at 0069
#      (only while 0069 is the newest migration, as in connectors-write-db.sh);
#   1. scripts/tests/turn-metrics-db.test.ts: the REAL calls/end handler stores
#      it (strict parse, recomputed p50 / max, the mismatch event), the REAL
#      detail route serves responseTimes (kind agent only) and the admin-only
#      adminTurnMetrics, the list carries none;
#   2. worker payloads with turn metrics on every call: byte-identical to the
#      same database with every turn_metrics NULL (never served to the worker).
# Never uses DATABASE_URL from your shell; clean env (no provider key).
set -euo pipefail
cd "$(dirname "$0")/.."
source scripts/lib/pg-free-port.sh
pick_free_port
pg_layout() {
  TMP=".tmp/turn-metrics-${PORT}"
  DIR="$TMP/pg"
  PGLOG="$TMP/pg.log"
  BASE="postgres://postgres@127.0.0.1:${PORT}"
  URL="$BASE/postgres"
  HOOKS="scripts/tests/fixtures/turn-metrics/hooks.mjs"
  rm -rf "$TMP" && mkdir -p "$TMP/work"
}
pg_layout
pg_on_exit 'pg_ctl -D "$DIR" -m fast stop >/dev/null 2>&1 || true; rm -rf "$TMP"'
pg_start_throwaway turn-metrics
[ "$(psql -At "$URL" -c 'select inet_server_port()')" = "$PORT" ]
CLEAN=(env -i "${DB_CLOCK_ENV[@]}" PATH="$PATH" HOME="$HOME" LANG=en_US.UTF-8)

q() { psql -X -q -At -v ON_ERROR_STOP=1 "$1" "${@:2}"; }

# ── 0. Migration 0069 writes no data ────────────────────────────────────
source scripts/lib/migrate-upto.sh
migration_sorts_after_all_before 0069_calls_turn_metrics
M="$BASE/m69"
psql -X -q -v ON_ERROR_STOP=1 "$URL" -c "CREATE DATABASE m69"
migrate_upto 0068_password_resets "$M" "$TMP/work/m68"
psql -X -q -v ON_ERROR_STOP=1 "$M" -f scripts/fixtures/mission-m2a-seed.sql
q "$M" -c "INSERT INTO calls (user_id, from_number, to_number, duration_seconds) SELECT id, '+15550000701', '+15550000702', 60 FROM users"
PAYLOAD_PROOF=0
[ "$(node -e 'const j=require("./drizzle/meta/_journal.json");process.stdout.write(j.entries[j.entries.length-1].tag)')" = "0069_calls_turn_metrics" ] && PAYLOAD_PROOF=1
mig_snapshot() { [ "$PAYLOAD_PROOF" = 1 ] || return 0; "${CLEAN[@]}" SNAP_OUT="$PWD/$TMP/$1" DATABASE_URL="$M" INTERNAL_SECRET=mock npx tsx scripts/config-bytes-snapshot.ts >/dev/null; }
mig_snapshot snap-m68.json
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
migrate_upto 0069_calls_turn_metrics "$M" "$TMP/work/m69"
snap > "$TMP/work/md5-after"
schema > "$TMP/work/schema-after"
diff -u "$TMP/work/md5-before" "$TMP/work/md5-after" || { echo "migration 0069 changed table data" >&2; exit 1; }
SCHEMA_DIFF="$(diff "$TMP/work/schema-before" "$TMP/work/schema-after" | grep '^[<>]' || true)"
[ "$SCHEMA_DIFF" = "> calls.turn_metrics jsonb YES " ] || { echo "unexpected schema diff:"; echo "$SCHEMA_DIFF"; exit 1; } >&2
[ "$(XMIN)" = "$XMIN_BEFORE" ] || { echo "migration 0069 rewrote calls rows" >&2; exit 1; }
[ "$(q "$M" -c 'SELECT count(*) FROM drizzle.__drizzle_migrations')" = "$((LEDGER_BEFORE + 1))" ]
[ "$(q "$M" -c 'SELECT count(*) FROM calls WHERE turn_metrics IS NOT NULL')" = "0" ]
migrate_upto 0069_calls_turn_metrics "$M" "$TMP/work/m69b"
q "$M" -f drizzle/0069_calls_turn_metrics.sql
[ "$(q "$M" -c 'SELECT count(*) FROM drizzle.__drizzle_migrations')" = "$((LEDGER_BEFORE + 1))" ]
[ "$(XMIN)" = "$XMIN_BEFORE" ]
snap > "$TMP/work/md5-rerun"
cmp -s "$TMP/work/md5-before" "$TMP/work/md5-rerun"
mig_snapshot snap-m69.json
if [ "$PAYLOAD_PROOF" = 1 ]; then
  cmp -s "$TMP/snap-m68.json" "$TMP/snap-m69.json" || { echo "payload snapshot differs at 0068 vs 0069" >&2; exit 1; }
  N="$(node -e 'console.log(Object.keys(JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"))).length)' "$TMP/snap-m68.json")"
  echo "migration 0069: ${N}-case payloads identical at 0068 / 0069"
else
  echo "migration 0069: the 0068-vs-0069 payload proof is skipped (0069 is no longer the newest migration; it held when 0069 landed)"
fi
echo "migration 0069: $(echo "$TABLES" | wc -w | tr -d ' ') tables, row md5 identical before/after; schema diff = calls.turn_metrics (jsonb, nullable); calls xmin unchanged; ledger +1; re-run no-op"

# ── 1. The DB test (real calls/end + detail + list handlers) ────────────
"${CLEAN[@]}" DATABASE_URL="$URL" node scripts/migrate.mjs >/dev/null
# /api/calls/end calls next-intl's getTranslations: the shared stub tsconfig.
source scripts/lib/next-intl-stub-tsconfig.sh
write_next_intl_stub_tsconfig
"${CLEAN[@]}" TSX_TSCONFIG_PATH="$NEXT_INTL_STUB_TSCONFIG" TURN_METRICS_DB_URL="$URL" \
  npx tsx --import "./$HOOKS" scripts/tests/turn-metrics-db.test.ts

# ── 2. Worker payloads: turn metrics are never served to the worker ─────
SNAP="$BASE/snap"
psql -X -q -v ON_ERROR_STOP=1 "$URL" -c "CREATE DATABASE snap"
"${CLEAN[@]}" DATABASE_URL="$SNAP" node scripts/migrate.mjs >/dev/null
psql -X -q -v ON_ERROR_STOP=1 "$SNAP" -f scripts/fixtures/mission-m2a-seed.sql
sq() { psql -X -q -At -v ON_ERROR_STOP=1 "$SNAP" "$@"; }
sq -c "INSERT INTO calls (user_id, from_number, to_number, duration_seconds) SELECT id, '+15550000701', '+15550000702', 60 FROM users"
snapshot() { "${CLEAN[@]}" SNAP_OUT="$PWD/$TMP/$1" DATABASE_URL="$SNAP" INTERNAL_SECRET=mock npx tsx scripts/config-bytes-snapshot.ts >/dev/null; }
snapshot snap-null.json
sq -c "UPDATE calls SET turn_metrics = '{\"kind\":\"agent\",\"v\":1,\"turns\":[{\"t_ms\":1000,\"agent_ms\":800,\"reply_ms\":1500}],\"totalTurns\":1,\"measuredAgentTurns\":1,\"measuredReplyTurns\":1,\"agentFailedTurns\":0,\"measuredFirstSoundTurns\":0,\"unmeasuredReplyTurns\":0,\"agentTimedOutTurns\":0,\"turnsWithoutAgent\":0,\"callerTurnsDiscarded\":0,\"p50AgentMs\":800,\"maxAgentMs\":800,\"p50ReplyMs\":1500,\"maxReplyMs\":1500,\"p50FirstSoundMs\":null,\"maxFirstSoundMs\":null}'::jsonb"
[ "$(sq -c 'SELECT count(*) FROM calls WHERE turn_metrics IS NULL')" = "0" ]
snapshot snap-set.json
N="$(node -e 'console.log(Object.keys(JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"))).length)' "$TMP/snap-null.json")"
[ "$N" -gt 0 ] || { echo "empty payload snapshot" >&2; exit 1; }
cmp -s "$TMP/snap-null.json" "$TMP/snap-set.json" || { echo "payload snapshot differs with turn metrics set" >&2; exit 1; }
echo "worker payloads: ${N} responses byte-identical with every calls.turn_metrics NULL / set"
