#!/usr/bin/env bash
# A DELETED ACCOUNT KEEPS ITS PAYMENT RECORD (migration 0079:
# payment_orders.user_id ON DELETE SET NULL, was CASCADE; lib/release-user.ts
# fullyDeleteUser nulls raw_response first) against a THROWAWAY Postgres
# (127.0.0.1:<free port>, data in the git-ignored .tmp/ folder), then stops it:
#   0. PRESENCE CONTROL at 0078 (before the change): pg_catalog reads the FK
#      action 'c' (CASCADE), user_id NOT NULL, and deleting a users row
#      DELETES its order (count 1 → 0): the loss this PR fixes is real;
#   1. migration 0079 writes NO data: on the seeded database at 0078
#      (scripts/fixtures/mission-m2a-seed.sql + mock orders), the md5 of EVERY
#      public table's rows is identical before and after; the only schema
#      change is payment_orders.user_id NOT NULL → nullable; the FK action
#      reads 'n' (SET NULL); payment_orders rows not rewritten (xmin); ledger
#      +1; a re-run and the raw SQL again are no-ops;
#   2. scripts/tests/payment-orders-deletion-db.test.ts: a PAYING account
#      deleted through the REAL POST /api/dashboard/delete-account → its order
#      rows survive, user_id NULL, raw_response NULL, every other column
#      byte-identical; another account's order untouched; the HYP callback on
#      an orphan order → the signed-out sign-in page of its site + locale
#      (reception /<l>/login, vox /<fr|en>/connexion), ?payment=account_gone
#      for an announced CCode 0, ?payment=failed otherwise; one admin-only
#      payment_for_deleted_account event per return, ONE alert per order
#      (the real alert ledger over double channels), « non vérifié » text;
#      no provider call; the row unchanged; an unknown order id keeps the
#      billing page's failed return with no event and no alert.
# Never uses DATABASE_URL from your shell; clean env (no provider key).
set -euo pipefail
cd "$(dirname "$0")/.."
source scripts/lib/pg-free-port.sh
pick_free_port
pg_layout() {
  TMP=".tmp/payment-orders-deletion-${PORT}"
  DIR="$TMP/pg"
  PGLOG="$TMP/pg.log"
  BASE="postgres://postgres@127.0.0.1:${PORT}"
  URL="$BASE/postgres"
  # The delete-account suite's module hooks (@/auth → a session the test
  # sets; Twilio / LiveKit → fakes that never send a request).
  HOOKS="scripts/tests/fixtures/delete-account-numbers/hooks.mjs"
  rm -rf "$TMP" && mkdir -p "$TMP/work"
}
pg_layout
pg_on_exit 'pg_ctl -D "$DIR" -m fast stop >/dev/null 2>&1 || true; rm -rf "$TMP"'
pg_start_throwaway payment-orders-deletion
[ "$(psql -At "$URL" -c 'select inet_server_port()')" = "$PORT" ]
CLEAN=(env -i "${DB_CLOCK_ENV[@]}" PATH="$PATH" HOME="$HOME" LANG=en_US.UTF-8)
q() { psql -X -q -At -v ON_ERROR_STOP=1 "$1" "${@:2}"; }

source scripts/lib/migrate-upto.sh
migration_sorts_after_all_before 0079_payment_orders_survive_deletion
FK="SELECT confdeltype FROM pg_constraint WHERE conname = 'payment_orders_user_id_users_id_fk' AND conrelid = 'payment_orders'::regclass"
NULLABLE="SELECT is_nullable FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'payment_orders' AND column_name = 'user_id'"
ORDER_SQL="INSERT INTO payment_orders (user_id, plan_key, period, currency, coin, expected_amount, status, expires_at, paid_at, hyp_transaction_id, raw_response)"

# ── 0. Presence control: at 0078 the cascade deletes the order ──────────
C="$BASE/m78"
q "$URL" -c "CREATE DATABASE m78"
migrate_upto 0078_calls_user_id_created_at "$C" "$TMP/work/c78"
[ "$(q "$C" -c "$FK")" = "c" ] || { echo "control: the 0078 FK is not CASCADE" >&2; exit 1; }
[ "$(q "$C" -c "$NULLABLE")" = "NO" ]
q "$C" -c "INSERT INTO users (id, email, password_hash) VALUES ('00000000-0000-4000-8000-0000000000c1', 'control@example.test', 'x');
           $ORDER_SQL VALUES ('00000000-0000-4000-8000-0000000000c1', 'global', 'monthly', 'EUR', '3', 89, 'paid', now(), now(), 'mock-txn-c1', '{\"CCode\":\"0\"}')"
[ "$(q "$C" -c 'SELECT count(*) FROM payment_orders')" = "1" ]
q "$C" -c "DELETE FROM users WHERE id = '00000000-0000-4000-8000-0000000000c1'"
[ "$(q "$C" -c 'SELECT count(*) FROM payment_orders')" = "0" ] || { echo "control: the 0078 cascade kept the order" >&2; exit 1; }
echo "control at 0078: FK action c (CASCADE), user_id NOT NULL; deleting the users row deleted its order (1 → 0)"

# ── 1. Migration 0079 writes no data ────────────────────────────────────
M="$BASE/m79"
q "$URL" -c "CREATE DATABASE m79"
migrate_upto 0078_calls_user_id_created_at "$M" "$TMP/work/m78"
q "$M" -f scripts/fixtures/mission-m2a-seed.sql
q "$M" -c "INSERT INTO users (id, email, password_hash) VALUES ('00000000-0000-4000-8000-0000000000f1', 'mig@example.test', 'x');
           $ORDER_SQL VALUES ('00000000-0000-4000-8000-0000000000f1', 'global', 'monthly', 'EUR', '3', 89, 'paid', now(), now(), 'mock-txn-1', '{\"CCode\":\"0\"}'),
                             ('00000000-0000-4000-8000-0000000000f1', 'premium', 'annual', 'ILS', '1', 6490, 'pending', now(), NULL, NULL, NULL)"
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
grep -q '^payment_orders|2|' "$TMP/work/md5-before"
XMIN() { q "$M" -c "SELECT string_agg(xmin::text, ',' ORDER BY id) FROM payment_orders"; }
XMIN_BEFORE="$(XMIN)"
LEDGER_BEFORE="$(q "$M" -c 'SELECT count(*) FROM drizzle.__drizzle_migrations')"
migrate_upto 0079_payment_orders_survive_deletion "$M" "$TMP/work/m79"
snap > "$TMP/work/md5-after"
schema > "$TMP/work/schema-after"
diff -u "$TMP/work/md5-before" "$TMP/work/md5-after" || { echo "migration 0079 changed table data" >&2; exit 1; }
SCHEMA_DIFF="$(diff "$TMP/work/schema-before" "$TMP/work/schema-after" | grep '^[<>]' || true)"
WANT_DIFF="$(printf '%s\n%s' '< payment_orders.user_id uuid NO ' '> payment_orders.user_id uuid YES ')"
[ "$SCHEMA_DIFF" = "$WANT_DIFF" ] || { echo "unexpected schema diff:"; echo "$SCHEMA_DIFF"; exit 1; } >&2
[ "$(q "$M" -c "$FK")" = "n" ] || { echo "the 0079 FK is not SET NULL" >&2; exit 1; }
[ "$(q "$M" -c "SELECT count(*) FROM pg_constraint WHERE conrelid = 'payment_orders'::regclass AND contype = 'f'")" = "1" ] || { echo "payment_orders: not exactly one FK" >&2; exit 1; }
[ "$(XMIN)" = "$XMIN_BEFORE" ] || { echo "migration 0079 rewrote payment_orders rows" >&2; exit 1; }
[ "$(q "$M" -c 'SELECT count(*) FROM drizzle.__drizzle_migrations')" = "$((LEDGER_BEFORE + 1))" ]
migrate_upto 0079_payment_orders_survive_deletion "$M" "$TMP/work/m79b"
q "$M" -f drizzle/0079_payment_orders_survive_deletion.sql
[ "$(q "$M" -c 'SELECT count(*) FROM drizzle.__drizzle_migrations')" = "$((LEDGER_BEFORE + 1))" ]
[ "$(q "$M" -c "$FK")" = "n" ]
[ "$(q "$M" -c "SELECT count(*) FROM pg_constraint WHERE conrelid = 'payment_orders'::regclass AND contype = 'f'")" = "1" ]
[ "$(XMIN)" = "$XMIN_BEFORE" ]
snap > "$TMP/work/md5-rerun"
cmp -s "$TMP/work/md5-after" "$TMP/work/md5-rerun"
echo "migration 0079: $(echo "$TABLES" | wc -w | tr -d ' ') tables, row md5 identical before/after; schema diff = payment_orders.user_id NOT NULL → nullable; FK action n (SET NULL), one FK; payment_orders xmin unchanged; ledger +1; re-run no-op"

# ── 2. The DB test (a fresh database, every migration) ──────────────────
TEST_DB="$BASE/orders"
q "$URL" -c "CREATE DATABASE orders"
"${CLEAN[@]}" DATABASE_URL="$TEST_DB" node scripts/migrate.mjs >/dev/null
# The delete-account route and the HYP callback import lib/email.ts
# (next-intl's getTranslations): the shared stub tsconfig.
source scripts/lib/next-intl-stub-tsconfig.sh
write_next_intl_stub_tsconfig
"${CLEAN[@]}" TZ=UTC TSX_TSCONFIG_PATH="$NEXT_INTL_STUB_TSCONFIG" PAYMENT_ORDERS_DELETION_DB_TEST_URL="$TEST_DB" \
  npx tsx --import "./$HOOKS" scripts/tests/payment-orders-deletion-db.test.ts
