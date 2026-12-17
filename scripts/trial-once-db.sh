#!/usr/bin/env bash
# ONE TRIAL PER VERIFIED E-MAIL (lib/trial-history.ts) against a THROWAWAY
# Postgres (127.0.0.1:<free port>, data in the git-ignored .tmp/ folder), then
# stops it: migration 0074 (a new table, nothing else touched) and 0080 (the
# deferred trial's two NULL columns + CHECK, no data step), then
# scripts/tests/trial-once-db.test.ts through the real code (the password
# step, the Google sign-in, the deletion, the trial-cleanup and monitor crons,
# the claim route, the admin fresh-trial route) over the FAKE Twilio / LiveKit
# module hooks of the connector-numbers suite (never a real request; Google is
# never called). TRIAL_EMAIL_KEY is generated at run time by the test. Never
# uses DATABASE_URL from your shell; clean env.
set -euo pipefail
cd "$(dirname "$0")/.."
source scripts/lib/pg-free-port.sh
pick_free_port
pg_layout() {
  TMP=".tmp/trial-once-${PORT}"
  DIR="$TMP/pg"
  PGLOG="$TMP/pg.log"
  BASE="postgres://postgres@127.0.0.1:${PORT}"
  URL="$BASE/postgres"
  HOOKS="scripts/tests/fixtures/connector-numbers/hooks.mjs"
  rm -rf "$TMP" && mkdir -p "$TMP/work"
}
pg_layout
pg_on_exit 'pg_ctl -D "$DIR" -m fast stop >/dev/null 2>&1 || true; rm -rf "$TMP"'
pg_start_throwaway trial-once
[ "$(psql -At "$URL" -c 'select inet_server_port()')" = "$PORT" ]
CLEAN=(env -i "${DB_CLOCK_ENV[@]}" PATH="$PATH" HOME="$HOME" LANG=en_US.UTF-8)

q() { psql -X -q -At -v ON_ERROR_STOP=1 "$1" "${@:2}"; }

# ── 0. Migration 0074 (ADD-only: a NEW table + two NULL users columns, no
# data step, no backfill): on main's schema (up to 0073) with a verified
# account, every row of every existing table is byte-identical on its
# existing columns afterwards; trial_history exists and is EMPTY; the new
# users columns are NULL everywhere; a re-run of the SQL is a no-op.
source scripts/lib/migrate-upto.sh
migration_sorts_after_all_before 0074_trial_history
M="$BASE/m74"
psql -X -q -v ON_ERROR_STOP=1 "$URL" -c "CREATE DATABASE m74"
migrate_upto 0073_claims_unknown_release_attempts "$M" "$TMP/work/m73"
q "$M" -c "INSERT INTO users (id, email, password_hash, role, subscription_status, email_verified, site) VALUES ('00000000-0000-4000-8000-000000000a74', 'm74@example.com', 'x', 'user', 'trial_paused', true, 'vox')"
TABLES="$(q "$M" -c "SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE' ORDER BY 1")"
# Each table's EXISTING columns (before 0074): the new users columns are compared apart.
for t in $TABLES; do
  q "$M" -c "SELECT string_agg(quote_ident(column_name), ',' ORDER BY ordinal_position) FROM information_schema.columns WHERE table_schema = 'public' AND table_name = '$t'" > "$TMP/work/cols-$t"
done
snap() {
  for t in $TABLES; do
    q "$M" -c "SELECT '$t', count(*), md5(coalesce(string_agg(x::text, E'\n' ORDER BY x::text), '')) FROM (SELECT $(cat "$TMP/work/cols-$t") FROM \"$t\") x"
  done
}
snap > "$TMP/work/md5-before"
migrate_upto 0074_trial_history "$M" "$TMP/work/m74"
snap > "$TMP/work/md5-after"
diff -u "$TMP/work/md5-before" "$TMP/work/md5-after" || { echo "migration 0074 changed existing data" >&2; exit 1; }
[ "$(q "$M" -c "SELECT count(*) FROM trial_history")" = "0" ]
[ "$(q "$M" -c "SELECT count(*) FROM users WHERE trial_restarted_at IS NOT NULL OR trial_reused_at IS NOT NULL")" = "0" ]
q "$M" -f drizzle/0074_trial_history.sql
snap > "$TMP/work/md5-rerun"
diff -u "$TMP/work/md5-before" "$TMP/work/md5-rerun" || { echo "a re-run of 0074 changed data" >&2; exit 1; }
echo "ok: migration 0074 on main's schema: existing columns byte-identical, trial_history empty, new users columns NULL (no backfill), re-run no-op"

# ── 0b. Migration 0080 (VP 17/12, the trial DEFERRED: two NULL users columns
# + a CHECK on the cause, no data step, no backfill): on main's schema (up to
# 0079) with a verified account, every row of every table is byte-identical
# on its existing columns afterwards; the new columns are NULL everywhere; a
# re-run of the SQL is a no-op; the CHECK refuses a cause outside
# key_missing / lookup_failed and accepts both.
migration_sorts_after_all_before 0080_trial_deferred
M80="$BASE/m80"
psql -X -q -v ON_ERROR_STOP=1 "$URL" -c "CREATE DATABASE m80"
migrate_upto 0079_payment_orders_survive_deletion "$M80" "$TMP/work/m79"
q "$M80" -c "INSERT INTO users (id, email, password_hash, role, subscription_status, email_verified, site, trial_reused_at) VALUES ('00000000-0000-4000-8000-000000000a80', 'm80@example.com', 'x', 'user', 'trial_paused', true, 'vox', now())"
TABLES80="$(q "$M80" -c "SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE' ORDER BY 1")"
for t in $TABLES80; do
  q "$M80" -c "SELECT string_agg(quote_ident(column_name), ',' ORDER BY ordinal_position) FROM information_schema.columns WHERE table_schema = 'public' AND table_name = '$t'" > "$TMP/work/cols80-$t"
done
snap80() {
  for t in $TABLES80; do
    q "$M80" -c "SELECT '$t', count(*), md5(coalesce(string_agg(x::text, E'\n' ORDER BY x::text), '')) FROM (SELECT $(cat "$TMP/work/cols80-$t") FROM \"$t\") x"
  done
}
snap80 > "$TMP/work/md5-80-before"
migrate_upto 0080_trial_deferred "$M80" "$TMP/work/m80"
snap80 > "$TMP/work/md5-80-after"
diff -u "$TMP/work/md5-80-before" "$TMP/work/md5-80-after" || { echo "migration 0080 changed existing data" >&2; exit 1; }
[ "$(q "$M80" -c "SELECT count(*) FROM users WHERE trial_deferred_at IS NOT NULL OR trial_deferred_cause IS NOT NULL")" = "0" ]
q "$M80" -f drizzle/0080_trial_deferred.sql
snap80 > "$TMP/work/md5-80-rerun"
diff -u "$TMP/work/md5-80-before" "$TMP/work/md5-80-rerun" || { echo "a re-run of 0080 changed data" >&2; exit 1; }
[ "$(q "$M80" -c "SELECT count(*) FROM pg_constraint WHERE conname = 'users_trial_deferred_cause_check'")" = "1" ]
if q "$M80" -c "UPDATE users SET trial_deferred_cause = 'nope' WHERE id = '00000000-0000-4000-8000-000000000a80'" 2>/dev/null; then
  echo "the 0080 CHECK accepted an unknown cause" >&2; exit 1
fi
q "$M80" -c "UPDATE users SET trial_deferred_at = now(), trial_deferred_cause = 'key_missing' WHERE id = '00000000-0000-4000-8000-000000000a80'"
q "$M80" -c "UPDATE users SET trial_deferred_cause = 'lookup_failed' WHERE id = '00000000-0000-4000-8000-000000000a80'"
echo "ok: migration 0080 on main's schema: existing columns byte-identical, new columns NULL (no backfill), re-run no-op, the cause CHECK closed"

# ── The fresh database: every migration, then the test ─────────────────
"${CLEAN[@]}" DATABASE_URL="$URL" node scripts/migrate.mjs >/dev/null
# The trial-cleanup route imports lib/email.ts (next-intl's getTranslations).
source scripts/lib/next-intl-stub-tsconfig.sh
write_next_intl_stub_tsconfig
"${CLEAN[@]}" TSX_TSCONFIG_PATH="$NEXT_INTL_STUB_TSCONFIG" TRIAL_ONCE_DB_TEST_URL="$URL" \
  npx tsx --import "./$HOOKS" scripts/tests/trial-once-db.test.ts

# ── The dump: no readable address anywhere in trial_history ─────────────
# (the test leaves its rows in place; every mock address is <local>@<domain>
# with the locals and domains below).
pg_dump -h 127.0.0.1 -p "$PORT" -U postgres --data-only --table=trial_history postgres > "$TMP/work/trial_history.sql"
[ "$(grep -c "^COPY public.trial_history" "$TMP/work/trial_history.sql")" = "1" ]
awk '/^COPY public.trial_history/{f=1;next} /^\\\./{f=0} f' "$TMP/work/trial_history.sql" > "$TMP/work/trial_history.rows"
rows="$(wc -l < "$TMP/work/trial_history.rows" | tr -d ' ')"
[ "$rows" -ge 3 ] || { echo "expected the test's trial_history rows in the dump, got $rows" >&2; exit 1; }
for needle in returner gmailuser freshface trialender neverstarted deferred lookupfail example.com gmail.com googlemail; do
  if grep -qi -- "$needle" "$TMP/work/trial_history.sql"; then
    echo "trial_history dump contains '$needle'" >&2; exit 1
  fi
done
for needle in '@' '.com'; do
  if grep -qF -- "$needle" "$TMP/work/trial_history.rows"; then
    echo "trial_history dump contains '$needle'" >&2; exit 1
  fi
done
echo "ok: the trial_history dump ($rows rows) holds no local part, no domain, no @"
