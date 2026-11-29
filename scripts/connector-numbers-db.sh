#!/usr/bin/env bash
# Connector numbers B5 (propose / claim / release on delete / cleanup, behind
# CONNECTOR_NUMBERS and CONNECTORS_WRITE) against a THROWAWAY Postgres
# (127.0.0.1:<free port>, data in the git-ignored .tmp/ folder), then stops it:
#   0. migration 0067 (connector_number_claims, a new EMPTY table) writes NO
#      data: on the seeded database at 0066 (+ a mock connector and calls),
#      the md5 of EVERY public table's rows is identical before and after; the
#      only schema change is the new table's columns; rows not rewritten
#      (xmin); the ledger +1; a re-run and the raw SQL again are no-ops;
#   1. scripts/tests/connector-numbers-db.test.ts with a FAKE Twilio and a
#      FAKE LiveKit (module hooks): never a real request.
# Never uses DATABASE_URL from your shell; clean env.
set -euo pipefail
cd "$(dirname "$0")/.."
source scripts/lib/pg-free-port.sh
pick_free_port
pg_layout() {
  TMP=".tmp/connector-numbers-${PORT}"
  DIR="$TMP/pg"
  PGLOG="$TMP/pg.log"
  BASE="postgres://postgres@127.0.0.1:${PORT}"
  URL="$BASE/postgres"
  HOOKS="scripts/tests/fixtures/connector-numbers/hooks.mjs"
  rm -rf "$TMP" && mkdir -p "$TMP/work"
}
pg_layout
pg_on_exit 'pg_ctl -D "$DIR" -m fast stop >/dev/null 2>&1 || true; rm -rf "$TMP"'
pg_start_throwaway connector-numbers
[ "$(psql -At "$URL" -c 'select inet_server_port()')" = "$PORT" ]
CLEAN=(env -i "${DB_CLOCK_ENV[@]}" PATH="$PATH" HOME="$HOME" LANG=en_US.UTF-8)

q() { psql -X -q -At -v ON_ERROR_STOP=1 "$1" "${@:2}"; }

# ── 0. Migration 0067 writes no data ────────────────────────────────────
source scripts/lib/migrate-upto.sh
migration_sorts_after_all_before 0067_connector_number_claims
M="$BASE/m67"
psql -X -q -v ON_ERROR_STOP=1 "$URL" -c "CREATE DATABASE m67"
migrate_upto 0066_users_site "$M" "$TMP/work/m66"
psql -X -q -v ON_ERROR_STOP=1 "$M" -f scripts/fixtures/mission-m2a-seed.sql
q "$M" -c "INSERT INTO calls (user_id, from_number, to_number, duration_seconds) SELECT id, '+15550000201', '+15550000202', 60 FROM users"
q "$M" -c "INSERT INTO connectors (user_id, name, url, mode, secret, phone_number_id) SELECT user_id, 'Mock bot', 'https://agent.example.com/hook', 'lead', 'mock-secret', id FROM phone_numbers LIMIT 1"
[ "$(q "$M" -c "SELECT to_regclass('public.connector_number_claims') IS NULL")" = "t" ]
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
grep -q '^connectors|1|' "$TMP/work/md5-before"
grep -q '^phone_numbers|2|' "$TMP/work/md5-before"
XMIN() { q "$M" -c "SELECT (SELECT string_agg(xmin::text, ',' ORDER BY id) FROM phone_numbers) || '/' || (SELECT string_agg(xmin::text, ',' ORDER BY id) FROM connectors) || '/' || (SELECT string_agg(xmin::text, ',' ORDER BY id) FROM users)"; }
XMIN_BEFORE="$(XMIN)"
LEDGER_BEFORE="$(q "$M" -c 'SELECT count(*) FROM drizzle.__drizzle_migrations')"
migrate_upto 0067_connector_number_claims "$M" "$TMP/work/m67"
snap > "$TMP/work/md5-after"
schema > "$TMP/work/schema-after"
diff -u "$TMP/work/md5-before" "$TMP/work/md5-after" || { echo "migration 0067 changed table data" >&2; exit 1; }
SCHEMA_DIFF="$(diff "$TMP/work/schema-before" "$TMP/work/schema-after" | grep '^[<>]' || true)"
[ -n "$SCHEMA_DIFF" ] || { echo "migration 0067: no schema change?" >&2; exit 1; }
if echo "$SCHEMA_DIFF" | grep -qv '^> connector_number_claims\.'; then
  echo "unexpected schema diff (only connector_number_claims.* may be added):" >&2; echo "$SCHEMA_DIFF" >&2; exit 1
fi
[ "$(echo "$SCHEMA_DIFF" | wc -l | tr -d ' ')" = "13" ] || { echo "expected 13 new columns:"; echo "$SCHEMA_DIFF"; exit 1; } >&2
[ "$(q "$M" -c 'SELECT count(*) FROM connector_number_claims')" = "0" ]
[ "$(XMIN)" = "$XMIN_BEFORE" ] || { echo "migration 0067 rewrote rows" >&2; exit 1; }
[ "$(q "$M" -c 'SELECT count(*) FROM drizzle.__drizzle_migrations')" = "$((LEDGER_BEFORE + 1))" ]
migrate_upto 0067_connector_number_claims "$M" "$TMP/work/m67b"
q "$M" -f drizzle/0067_connector_number_claims.sql
[ "$(q "$M" -c 'SELECT count(*) FROM drizzle.__drizzle_migrations')" = "$((LEDGER_BEFORE + 1))" ]
[ "$(XMIN)" = "$XMIN_BEFORE" ]
snap > "$TMP/work/md5-rerun"
cmp -s "$TMP/work/md5-before" "$TMP/work/md5-rerun"
# The constraints: unique (user, key), the CHECKs.
U="$(q "$M" -c "SELECT id FROM users LIMIT 1")"
q "$M" -c "INSERT INTO connector_number_claims (user_id, site, idempotency_key, e164, country_code, provider, status) VALUES ('$U', 'vox', 'k1', '+15550000001', 'IL', 'dry', 'pending')"
! q "$M" -c "INSERT INTO connector_number_claims (user_id, site, idempotency_key, e164, country_code, provider, status) VALUES ('$U', 'vox', 'k1', '+15550000002', 'IL', 'dry', 'pending')" 2>/dev/null || { echo "duplicate (user, key) accepted" >&2; exit 1; }
! q "$M" -c "INSERT INTO connector_number_claims (user_id, site, idempotency_key, e164, country_code, provider, status) VALUES ('$U', 'mars', 'k2', '+15550000002', 'IL', 'dry', 'pending')" 2>/dev/null || { echo "bad site accepted" >&2; exit 1; }
! q "$M" -c "INSERT INTO connector_number_claims (user_id, site, idempotency_key, e164, country_code, provider, status) VALUES ('$U', 'vox', 'k3', '+15550000002', 'IL', 'acme', 'pending')" 2>/dev/null || { echo "bad provider accepted" >&2; exit 1; }
! q "$M" -c "INSERT INTO connector_number_claims (user_id, site, idempotency_key, e164, country_code, provider, status) VALUES ('$U', 'vox', 'k4', '+15550000002', 'IL', 'dry', 'bought')" 2>/dev/null || { echo "bad status accepted" >&2; exit 1; }
echo "migration 0067: $(echo "$TABLES" | wc -w | tr -d ' ') tables, row md5 identical before/after; schema diff = the new connector_number_claims table (13 columns, empty); xmin unchanged; ledger +1; re-run no-op; constraints hold"

# ── 1. The DB test ──────────────────────────────────────────────────────
"${CLEAN[@]}" DATABASE_URL="$URL" node scripts/migrate.mjs >/dev/null
"${CLEAN[@]}" CONNECTOR_NUMBERS_DB_TEST_URL="$URL" npx tsx --import "./$HOOKS" scripts/tests/connector-numbers-db.test.ts
