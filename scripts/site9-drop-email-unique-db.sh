#!/usr/bin/env bash
# SITE9: migration 0071 drops the GLOBAL unique e-mail (users_email_unique),
# the ONE agreed DROP migration, against a THROWAWAY Postgres (127.0.0.1:<free
# port>, data in the git-ignored .tmp/ folder), then stops it:
#   0. the journal: 0071's `when` is above every earlier entry's (else drizzle
#      silently skips it in prod);
#   1. migration 0071 writes NO data: on the seeded database at 0070
#      (scripts/fixtures/mission-m2a-seed.sql + users on several sites), the
#      md5 of EVERY public table's rows is identical before and after; the
#      ONLY schema change is users_email_unique gone (the constraint and its
#      backing index); users rows not
#      rewritten (xmin); the ledger +1; a re-run and the raw SQL again are
#      no-ops;
#   2. the GUARD: with users_site_email_unique dropped, made non-unique, or
#      made invalid, applying 0071 FAILS, users_email_unique is still there
#      and the ledger is unchanged;
#   3. after 0071: the same e-mail (case variants too) holds one row on vox AND
#      one on reception; twice on the SAME site (any case) is refused by
#      users_site_email_unique.
# The per-site behaviour (sign-up, sign-in, Google, verification, reset) is in
# scripts/tests/site-email-lookups-db.test.ts, site3-auth-db.test.ts and
# site7-password-reset-db.test.ts. Never uses DATABASE_URL from your shell;
# clean env. Mock data only (example.com).
set -euo pipefail
cd "$(dirname "$0")/.."
source scripts/lib/pg-free-port.sh
pick_free_port
pg_layout() {
  TMP=".tmp/site9-drop-email-unique-${PORT}"
  DIR="$TMP/pg"
  PGLOG="$TMP/pg.log"
  BASE="postgres://postgres@127.0.0.1:${PORT}"
  URL="$BASE/postgres"
  rm -rf "$TMP" && mkdir -p "$TMP/work"
}
pg_layout
pg_on_exit 'pg_ctl -D "$DIR" -m fast stop >/dev/null 2>&1 || true; rm -rf "$TMP"'
pg_start_throwaway site9-drop-email-unique
[ "$(psql -At "$URL" -c 'select inet_server_port()')" = "$PORT" ]

q() { psql -X -q -At -v ON_ERROR_STOP=1 "$1" "${@:2}"; }
# Runs SQL that MUST fail; prints the error.
must_fail() {
  local out
  if out="$(psql -X -q -At -v ON_ERROR_STOP=1 "$1" -c "$2" 2>&1)"; then
    echo "expected a failure: $2" >&2; exit 1
  fi
  printf '%s' "$out"
}
expect_in() { case "$1" in *"$2"*) ;; *) echo "expected '$2' in: $1" >&2; exit 1 ;; esac; }
GLOBAL_Q="SELECT count(*) FROM pg_constraint WHERE conname = 'users_email_unique' AND conrelid = 'public.users'::regclass"

# ── 0. The journal order ────────────────────────────────────────────────
source scripts/lib/migrate-upto.sh
migration_sorts_after_all_before 0071_site9_drop_email_unique
echo "journal: 0071_site9_drop_email_unique sorts after every earlier entry"

# ── 1. Migration 0071 writes no data ────────────────────────────────────
M="$BASE/m71"
psql -X -q -v ON_ERROR_STOP=1 "$URL" -c "CREATE DATABASE m71"
migrate_upto 0070_claims_connector_id "$M" "$TMP/work/m70"
psql -X -q -v ON_ERROR_STOP=1 "$M" -f scripts/fixtures/mission-m2a-seed.sql
q "$M" -c "INSERT INTO users (email, password_hash, site) VALUES
  ('site9-rec@example.com', 'x', 'reception'), ('site9-vox@example.com', 'x', 'vox'), ('Site9-Leads@Example.com', 'x', 'leads')"
[ "$(q "$M" -c "$GLOBAL_Q")" = "1" ] || { echo "precondition: users_email_unique exists at 0070" >&2; exit 1; }
schema() {
  q "$M" -c "SELECT table_name || '.' || column_name || ' ' || data_type || ' ' || is_nullable || ' ' || coalesce(column_default, '') FROM information_schema.columns WHERE table_schema = 'public' ORDER BY 1"
  q "$M" -c "SELECT 'index ' || indexname || ' ' || indexdef FROM pg_indexes WHERE schemaname = 'public' ORDER BY 1"
  q "$M" -c "SELECT 'constraint ' || conrelid::regclass || ' ' || conname || ' ' || pg_get_constraintdef(oid) FROM pg_constraint WHERE connamespace = 'public'::regnamespace ORDER BY 1"
}
schema > "$TMP/work/schema-before"
TABLES="$(q "$M" -c "SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE' ORDER BY 1")"
snap() {
  for t in $TABLES; do
    q "$M" -c "SELECT '$t', count(*), md5(coalesce(string_agg(x::text, E'\n' ORDER BY x::text), '')) FROM \"$t\" x"
  done
}
snap > "$TMP/work/md5-before"
grep -q '^users|' "$TMP/work/md5-before"
USERS_BEFORE="$(q "$M" -c 'SELECT count(*) FROM users')"
[ "$USERS_BEFORE" -ge 3 ]
XMIN() { q "$M" -c "SELECT string_agg(xmin::text, ',' ORDER BY id) FROM users"; }
XMIN_BEFORE="$(XMIN)"
LEDGER_BEFORE="$(q "$M" -c 'SELECT count(*) FROM drizzle.__drizzle_migrations')"
migrate_upto 0071_site9_drop_email_unique "$M" "$TMP/work/m71"
snap > "$TMP/work/md5-after"
schema > "$TMP/work/schema-after"
diff -u "$TMP/work/md5-before" "$TMP/work/md5-after" || { echo "migration 0071 changed table data" >&2; exit 1; }
SCHEMA_DIFF="$(diff "$TMP/work/schema-before" "$TMP/work/schema-after" | grep '^[<>]' || true)"
# The constraint and its backing index (same name), nothing else.
EXPECTED='< index users_email_unique CREATE UNIQUE INDEX users_email_unique ON public.users USING btree (email)
< constraint users users_email_unique UNIQUE (email)'
[ "$SCHEMA_DIFF" = "$EXPECTED" ] || { echo "unexpected schema diff:"; echo "$SCHEMA_DIFF"; exit 1; } >&2
grep -q '^index users_site_email_unique CREATE UNIQUE INDEX users_site_email_unique ON public.users USING btree (site, lower(email))$' "$TMP/work/schema-after" \
  || { echo "users_site_email_unique missing after 0071" >&2; exit 1; }
[ "$(XMIN)" = "$XMIN_BEFORE" ] || { echo "migration 0071 rewrote users rows" >&2; exit 1; }
[ "$(q "$M" -c 'SELECT count(*) FROM drizzle.__drizzle_migrations')" = "$((LEDGER_BEFORE + 1))" ]
migrate_upto 0071_site9_drop_email_unique "$M" "$TMP/work/m71b"
PGOPTIONS="-c client_min_messages=warning" q "$M" -f drizzle/0071_site9_drop_email_unique.sql
[ "$(q "$M" -c 'SELECT count(*) FROM drizzle.__drizzle_migrations')" = "$((LEDGER_BEFORE + 1))" ]
[ "$(XMIN)" = "$XMIN_BEFORE" ]
snap > "$TMP/work/md5-rerun"
cmp -s "$TMP/work/md5-before" "$TMP/work/md5-rerun" || { echo "a re-run changed table data" >&2; exit 1; }
schema > "$TMP/work/schema-rerun"
cmp -s "$TMP/work/schema-after" "$TMP/work/schema-rerun" || { echo "a re-run changed the schema" >&2; exit 1; }
echo "migration 0071: $(echo "$TABLES" | wc -w | tr -d ' ') tables, row md5 identical before/after ($USERS_BEFORE users, xmin unchanged); schema diff = users_email_unique (constraint + its backing index) gone ONLY (users_site_email_unique kept); ledger +1; re-run + raw SQL no-op"

# ── 2. The guard ────────────────────────────────────────────────────────
# Each case: a fresh database at 0070, the per-site index broken, then 0071
# must FAIL and leave users_email_unique and the ledger as they were.
guard_case() {
  local name="$1" breaker="$2" G="$BASE/g_$1"
  psql -X -q -v ON_ERROR_STOP=1 "$URL" -c "CREATE DATABASE g_$name"
  migrate_upto 0070_claims_connector_id "$G" "$TMP/work/g70-$name"
  q "$G" -c "$breaker"
  local ledger
  ledger="$(q "$G" -c 'SELECT count(*) FROM drizzle.__drizzle_migrations')"
  if (migrate_upto 0071_site9_drop_email_unique "$G" "$TMP/work/g71-$name") 2>"$TMP/work/g71-$name.err"; then
    echo "guard ($name): 0071 applied without a valid per-site unique" >&2; exit 1
  fi
  grep -q 'SITE9 guard' "$TMP/work/g71-$name.err" || { echo "guard ($name): failed for another reason:" >&2; cat "$TMP/work/g71-$name.err" >&2; exit 1; }
  [ "$(q "$G" -c "$GLOBAL_Q")" = "1" ] || { echo "guard ($name): users_email_unique dropped anyway" >&2; exit 1; }
  [ "$(q "$G" -c 'SELECT count(*) FROM drizzle.__drizzle_migrations')" = "$ledger" ] || { echo "guard ($name): the ledger moved" >&2; exit 1; }
  # The raw SQL refuses too.
  E="$(must_fail "$G" "$(cat drizzle/0071_site9_drop_email_unique.sql)")"
  expect_in "$E" 'SITE9 guard'
  [ "$(q "$G" -c "$GLOBAL_Q")" = "1" ]
}
guard_case missing "DROP INDEX users_site_email_unique"
guard_case nonunique "DROP INDEX users_site_email_unique; CREATE INDEX users_site_email_unique ON users (site, lower(email))"
guard_case invalid "UPDATE pg_index SET indisvalid = false WHERE indexrelid = 'public.users_site_email_unique'::regclass"
echo "guard: users_site_email_unique missing / non-unique / invalid → 0071 FAILS (drizzle and raw SQL), users_email_unique still there, ledger unchanged"

# ── 3. After 0071: one account per site per e-mail ──────────────────────
q "$M" -c "INSERT INTO users (email, password_hash, site) VALUES ('twin@example.com', 'x', 'reception')"
q "$M" -c "INSERT INTO users (email, password_hash, site) VALUES ('Twin@Example.COM', 'x', 'vox')"
q "$M" -c "INSERT INTO users (email, password_hash, site) VALUES ('TWIN@example.com', 'x', 'leads')"
[ "$(q "$M" -c "SELECT string_agg(site, ',' ORDER BY site) FROM users WHERE lower(email) = 'twin@example.com'")" = "leads,reception,vox" ]
E="$(must_fail "$M" "INSERT INTO users (email, password_hash, site) VALUES ('twin@example.com', 'x', 'vox')")"
expect_in "$E" 'users_site_email_unique'
E="$(must_fail "$M" "INSERT INTO users (email, password_hash, site) VALUES ('TWIN@EXAMPLE.COM', 'x', 'reception')")"
expect_in "$E" 'users_site_email_unique'
E="$(must_fail "$M" "UPDATE users SET site = 'vox' WHERE email = 'twin@example.com'")"
expect_in "$E" 'users_site_email_unique'
[ "$(q "$M" -c "SELECT count(*) FROM users WHERE lower(email) = 'twin@example.com'")" = "3" ]
echo "after 0071: the same e-mail (case variants) = one row each on reception, vox, leads; twice on one site (any case, insert or update) refused by users_site_email_unique"
