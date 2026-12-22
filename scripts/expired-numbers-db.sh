#!/usr/bin/env bash
# The numbers of expired paid accounts (migration 0082 + cron/billing Phase 6,
# lib/expired-numbers.ts) against a THROWAWAY Postgres (127.0.0.1:<free port>,
# data in the git-ignored .tmp/ folder), then stops it:
#   1. migration 0082 writes NO data (row md5 of every table, users xmin), adds
#      only its table, and is a no-op when run again;
#   2. scripts/tests/expired-numbers-db.test.ts: the real cron route in dry, then
#      the real effects with the sender, the clock and the number provider
#      injected: no e-mail is sent, no number is released for real.
# Never uses DATABASE_URL from your shell; clean env (no provider key).
set -euo pipefail
cd "$(dirname "$0")/.."
source scripts/lib/pg-free-port.sh
pick_free_port
pg_layout() {
  TMP=".tmp/expired-numbers-${PORT}"
  DIR="$TMP/pg"
  PGLOG="$TMP/pg.log"
  URL="postgres://postgres@127.0.0.1:${PORT}/postgres"
  rm -rf "$TMP" && mkdir -p "$TMP/work"
}
pg_layout
pg_on_exit 'pg_ctl -D "$DIR" -m fast stop >/dev/null 2>&1 || true; rm -rf "$TMP"'
pg_start_throwaway expired-numbers
[ "$(psql -At "$URL" -c 'select inet_server_port()')" = "$PORT" ]
CLEAN=(env -i "${DB_CLOCK_ENV[@]}" PATH="$PATH" HOME="$HOME" LANG=en_US.UTF-8)
q() { psql -X -q -At -v ON_ERROR_STOP=1 "$URL" "$@"; }

# ── 1. Migration 0082 writes no data ────────────────────────────────────
source scripts/lib/migrate-upto.sh
migration_sorts_after_all_before 0082_expired_number_releases
migrate_upto 0081_connectors_avatar "$URL" "$TMP/work/m81"
q -f scripts/fixtures/mission-m2a-seed.sql
q -c "INSERT INTO users (id, email, password_hash, role, subscription_status, subscription_period, paid_until, locale) VALUES
        ('00000000-0000-4000-8000-0000000000f1', 'mig-admin@example.com', 'x', 'admin', 'active', 'monthly', now() + interval '2 days', 'fr'),
        ('00000000-0000-4000-8000-0000000000f2', 'mig-user@example.com', 'x', 'user', 'active', 'monthly', now() + interval '2 days', 'he');
      INSERT INTO payment_orders (user_id, plan_key, period, currency, coin, expected_amount, status, expires_at, paid_at, products) VALUES
        ('00000000-0000-4000-8000-0000000000f2', 'premium', 'monthly', 'ILS', '1', 10, 'paid', now(), now(), '[{\"kind\":\"base\",\"product\":\"reception\",\"period\":\"monthly\",\"amount\":10}]'::jsonb);
      INSERT INTO events (user_id, source, event, message) VALUES ('00000000-0000-4000-8000-0000000000f2', 'web', 'config_updated', 'mock');"
LEDGER_BEFORE="$(q -c 'SELECT count(*) FROM drizzle.__drizzle_migrations')"
schema() { q -c "SELECT table_name || '.' || column_name || ' ' || data_type || ' ' || is_nullable || ' ' || coalesce(column_default, '') FROM information_schema.columns WHERE table_schema = 'public' ORDER BY 1"; }
schema > "$TMP/work/schema-before"
TABLES="$(q -c "SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE' ORDER BY 1")"
for t in $TABLES; do
  q -c "SELECT string_agg(quote_ident(column_name), ',' ORDER BY ordinal_position) FROM information_schema.columns WHERE table_schema = 'public' AND table_name = '$t'" > "$TMP/work/cols-$t"
done
snap() {
  for t in $TABLES; do
    q -c "SELECT '$t', count(*), md5(coalesce(string_agg(x::text, E'\n' ORDER BY x::text), '')) FROM (SELECT $(cat "$TMP/work/cols-$t") FROM \"$t\") x"
  done
}
snap > "$TMP/work/md5-before"
grep -q '^users|5|' "$TMP/work/md5-before"
grep -q '^payment_orders|1|' "$TMP/work/md5-before"
XMIN="$(q -c "SELECT string_agg(xmin::text, ',' ORDER BY id) FROM users")"
migrate_upto 0082_expired_number_releases "$URL" "$TMP/work/m82"
snap > "$TMP/work/md5-after"
schema > "$TMP/work/schema-after"
if ! diff -u "$TMP/work/md5-before" "$TMP/work/md5-after"; then
  echo "migration 0082 changed table data" >&2
  exit 1
fi
SCHEMA_DIFF="$(diff "$TMP/work/schema-before" "$TMP/work/schema-after" | grep '^[<>]' || true)"
WANT_DIFF="> expired_number_releases.first_tried_at timestamp with time zone NO 
> expired_number_releases.id uuid NO gen_random_uuid()
> expired_number_releases.last_tried_at timestamp with time zone NO 
> expired_number_releases.period_end timestamp with time zone NO 
> expired_number_releases.release_at timestamp with time zone YES 
> expired_number_releases.released_at timestamp with time zone YES 
> expired_number_releases.user_id uuid NO 
> expired_number_releases.warned_at timestamp with time zone YES "
[ "$SCHEMA_DIFF" = "$WANT_DIFF" ] || { echo "unexpected schema diff: $SCHEMA_DIFF" >&2; exit 1; }
[ "$(q -c 'SELECT count(*) FROM expired_number_releases')" = "0" ]
[ "$(q -c 'SELECT count(*) FROM drizzle.__drizzle_migrations')" = "$((LEDGER_BEFORE + 1))" ]
[ "$(q -c "SELECT string_agg(xmin::text, ',' ORDER BY id) FROM users")" = "$XMIN" ] || { echo "migration 0082 rewrote users rows" >&2; exit 1; }
# A re-run applies nothing; the raw SQL again is a no-op (idempotent).
migrate_upto 0082_expired_number_releases "$URL" "$TMP/work/m82b"
q -f drizzle/0082_expired_number_releases.sql 2>/dev/null
[ "$(q -c 'SELECT count(*) FROM drizzle.__drizzle_migrations')" = "$((LEDGER_BEFORE + 1))" ]
[ "$(q -c "SELECT string_agg(xmin::text, ',' ORDER BY id) FROM users")" = "$XMIN" ]
snap > "$TMP/work/md5-rerun"
cmp -s "$TMP/work/md5-before" "$TMP/work/md5-rerun"
echo "migration 0082: $(echo "$TABLES" | wc -w | tr -d ' ') tables, row md5 identical before/after; schema diff = expired_number_releases only; ledger +1; users xmin unchanged; re-run no-op"

# ── 2. The DB test (every migration from here on), through the real route ─
"${CLEAN[@]}" DATABASE_URL="$URL" node scripts/migrate.mjs >/dev/null
# The route imports lib/email.ts (next-intl's getTranslations): the shared
# test tsconfig maps "next-intl/server" to a stand-in.
source scripts/lib/next-intl-stub-tsconfig.sh
write_next_intl_stub_tsconfig
"${CLEAN[@]}" TSX_TSCONFIG_PATH="$NEXT_INTL_STUB_TSCONFIG" EXPIRED_NUMBERS_DB_TEST_URL="$URL" \
  npx tsx scripts/tests/expired-numbers-db.test.ts
