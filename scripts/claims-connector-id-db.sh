#!/usr/bin/env bash
# connector_number_claims.connector_id (migration 0070, add-only, NO backfill)
# against a THROWAWAY Postgres (127.0.0.1:<free port>, data in the git-ignored
# .tmp/ folder), then stops it:
#   0. migration 0070 writes NO data: on the seeded database at 0069
#      (scripts/fixtures/mission-m2a-seed.sql + a mock connector + old-form
#      claims "<key>:<connectorId>", the rows the pre-0070 code wrote), the
#      md5 of EVERY public table's rows is identical before and after; the
#      only schema change is the nullable connector_number_claims.connector_id
#      + its index + its FK (→ connectors ON DELETE SET NULL); claims rows not
#      rewritten (xmin), every old row's connector_id stays NULL (no
#      backfill); the ledger +1; a re-run and the raw SQL again are no-ops;
#   1. the FK: an unknown connector refused; a hard-deleted connector sets the
#      claim's connector_id NULL (the claim kept).
# The behaviour (claims write the column, replay / conflict on both forms,
# concurrency, the cleanup over both forms, dry end to end) is in
# scripts/tests/connector-numbers-db.test.ts (bash scripts/connector-numbers-db.sh).
# Never uses DATABASE_URL from your shell; clean env.
set -euo pipefail
cd "$(dirname "$0")/.."
source scripts/lib/pg-free-port.sh
pick_free_port
pg_layout() {
  TMP=".tmp/claims-connector-id-${PORT}"
  DIR="$TMP/pg"
  PGLOG="$TMP/pg.log"
  BASE="postgres://postgres@127.0.0.1:${PORT}"
  URL="$BASE/postgres"
  rm -rf "$TMP" && mkdir -p "$TMP/work"
}
pg_layout
pg_on_exit 'pg_ctl -D "$DIR" -m fast stop >/dev/null 2>&1 || true; rm -rf "$TMP"'
pg_start_throwaway claims-connector-id
[ "$(psql -At "$URL" -c 'select inet_server_port()')" = "$PORT" ]

q() { psql -X -q -At -v ON_ERROR_STOP=1 "$1" "${@:2}"; }

# ── 0. Migration 0070 writes no data ────────────────────────────────────
source scripts/lib/migrate-upto.sh
migration_sorts_after_all_before 0070_claims_connector_id
M="$BASE/m70"
psql -X -q -v ON_ERROR_STOP=1 "$URL" -c "CREATE DATABASE m70"
migrate_upto 0069_calls_turn_metrics "$M" "$TMP/work/m69"
psql -X -q -v ON_ERROR_STOP=1 "$M" -f scripts/fixtures/mission-m2a-seed.sql
q "$M" -c "INSERT INTO connectors (id, user_id, name, url, mode, secret, phone_number_id) SELECT '00000000-0000-4000-8000-0000000007c1', user_id, 'Mock bot', 'https://agent.example.com/hook', 'lead', 'mock-secret', id FROM phone_numbers ORDER BY id LIMIT 1"
# Old-form claims (the key carries the connector, no column yet) + a pre-link one.
q "$M" -c "INSERT INTO connector_number_claims (user_id, site, idempotency_key, e164, country_code, provider, twilio_sid, phone_number_id, status)
  SELECT c.user_id, 'vox', '00000000-0000-4000-a000-000000000001:00000000-0000-4000-8000-0000000007c1', p.phone_number, 'IL', 'dry', '', c.phone_number_id, 'active'
  FROM connectors c JOIN phone_numbers p ON p.id = c.phone_number_id"
q "$M" -c "INSERT INTO connector_number_claims (user_id, site, idempotency_key, e164, country_code, provider, status)
  SELECT user_id, 'vox', '00000000-0000-4000-a000-000000000002:00000000-0000-4000-8000-0000000007c1', '+15559720099', 'IL', 'dry', 'failed' FROM connectors
  UNION ALL SELECT user_id, 'vox', '00000000-0000-4000-a000-000000000003', '+15559720098', 'IL', 'dry', 'released' FROM connectors"
[ "$(q "$M" -c 'SELECT count(*) FROM connector_number_claims')" = "3" ]
schema() {
  q "$M" -c "SELECT table_name || '.' || column_name || ' ' || data_type || ' ' || is_nullable || ' ' || coalesce(column_default, '') FROM information_schema.columns WHERE table_schema = 'public' ORDER BY 1"
  q "$M" -c "SELECT 'index ' || indexname || ' ' || indexdef FROM pg_indexes WHERE schemaname = 'public' ORDER BY 1"
  q "$M" -c "SELECT 'constraint ' || conrelid::regclass || ' ' || conname || ' ' || pg_get_constraintdef(oid) FROM pg_constraint WHERE connamespace = 'public'::regnamespace ORDER BY 1"
}
schema > "$TMP/work/schema-before"
TABLES="$(q "$M" -c "SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE' ORDER BY 1")"
for t in $TABLES; do
  q "$M" -c "SELECT string_agg(quote_ident(column_name), ',' ORDER BY ordinal_position) FROM information_schema.columns WHERE table_schema = 'public' AND table_name = '$t'" > "$TMP/work/cols-$t"
done
# The SAME column list before and after (the new column excluded): the row md5 compares like with like.
snap() {
  for t in $TABLES; do
    q "$M" -c "SELECT '$t', count(*), md5(coalesce(string_agg(x::text, E'\n' ORDER BY x::text), '')) FROM (SELECT $(cat "$TMP/work/cols-$t") FROM \"$t\") x"
  done
}
snap > "$TMP/work/md5-before"
grep -q '^connector_number_claims|3|' "$TMP/work/md5-before"
grep -q '^connectors|1|' "$TMP/work/md5-before"
XMIN() { q "$M" -c "SELECT string_agg(xmin::text, ',' ORDER BY id) FROM connector_number_claims"; }
XMIN_BEFORE="$(XMIN)"
LEDGER_BEFORE="$(q "$M" -c 'SELECT count(*) FROM drizzle.__drizzle_migrations')"
migrate_upto 0070_claims_connector_id "$M" "$TMP/work/m70"
snap > "$TMP/work/md5-after"
schema > "$TMP/work/schema-after"
diff -u "$TMP/work/md5-before" "$TMP/work/md5-after" || { echo "migration 0070 changed table data" >&2; exit 1; }
SCHEMA_DIFF="$(diff "$TMP/work/schema-before" "$TMP/work/schema-after" | grep '^[<>]' || true)"
EXPECTED='> connector_number_claims.connector_id uuid YES 
> index connector_number_claims_connector_id_idx CREATE INDEX connector_number_claims_connector_id_idx ON public.connector_number_claims USING btree (connector_id)
> constraint connector_number_claims connector_number_claims_connector_id_connectors_id_fk FOREIGN KEY (connector_id) REFERENCES connectors(id) ON DELETE SET NULL'
[ "$SCHEMA_DIFF" = "$EXPECTED" ] || { echo "unexpected schema diff:"; echo "$SCHEMA_DIFF"; exit 1; } >&2
[ "$(XMIN)" = "$XMIN_BEFORE" ] || { echo "migration 0070 rewrote claims rows" >&2; exit 1; }
[ "$(q "$M" -c 'SELECT count(*) FROM connector_number_claims WHERE connector_id IS NOT NULL')" = "0" ] || { echo "migration 0070 backfilled connector_id" >&2; exit 1; }
[ "$(q "$M" -c 'SELECT count(*) FROM drizzle.__drizzle_migrations')" = "$((LEDGER_BEFORE + 1))" ]
migrate_upto 0070_claims_connector_id "$M" "$TMP/work/m70b"
PGOPTIONS="-c client_min_messages=warning" q "$M" -f drizzle/0070_claims_connector_id.sql
[ "$(q "$M" -c 'SELECT count(*) FROM drizzle.__drizzle_migrations')" = "$((LEDGER_BEFORE + 1))" ]
[ "$(XMIN)" = "$XMIN_BEFORE" ]
snap > "$TMP/work/md5-rerun"
cmp -s "$TMP/work/md5-before" "$TMP/work/md5-rerun"
schema > "$TMP/work/schema-rerun"
cmp -s "$TMP/work/schema-after" "$TMP/work/schema-rerun" || { echo "a re-run changed the schema" >&2; exit 1; }
echo "migration 0070: $(echo "$TABLES" | wc -w | tr -d ' ') tables, row md5 identical before/after (3 old-form claims kept as they are, connector_id NULL: no backfill); schema diff = connector_number_claims.connector_id (uuid, nullable) + its index + its FK (ON DELETE SET NULL) only; claims xmin unchanged; ledger +1; re-run + raw SQL no-op"

# ── 1. The FK ───────────────────────────────────────────────────────────
U="$(q "$M" -c "SELECT user_id FROM connectors LIMIT 1")"
! q "$M" -c "INSERT INTO connector_number_claims (user_id, site, idempotency_key, connector_id, e164, country_code, provider, status) VALUES ('$U', 'vox', 'k-unknown', '00000000-0000-4000-8000-00000000dead', '+15559720097', 'IL', 'dry', 'pending')" 2>/dev/null || { echo "an unknown connector accepted" >&2; exit 1; }
q "$M" -c "INSERT INTO connectors (id, user_id, name, url, mode, secret) VALUES ('00000000-0000-4000-8000-0000000007c2', '$U', 'Mock bot 2', 'https://agent2.example.com/hook', 'lead', 'mock-secret')"
q "$M" -c "INSERT INTO connector_number_claims (user_id, site, idempotency_key, connector_id, e164, country_code, provider, status) VALUES ('$U', 'vox', 'k-new', '00000000-0000-4000-8000-0000000007c2', '+15559720096', 'IL', 'dry', 'failed')"
q "$M" -c "DELETE FROM connectors WHERE id = '00000000-0000-4000-8000-0000000007c2'"
[ "$(q "$M" -c "SELECT count(*) || '/' || count(connector_id) FROM connector_number_claims WHERE idempotency_key = 'k-new'")" = "1/0" ] || { echo "ON DELETE SET NULL not applied" >&2; exit 1; }
echo "migration 0070 FK: an unknown connector refused; a hard-deleted connector → the claim kept, connector_id NULL"
