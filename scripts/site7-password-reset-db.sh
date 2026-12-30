#!/usr/bin/env bash
# SITE7: the password reset (migration 0068_password_resets + the real
# handlers) against a THROWAWAY Postgres (127.0.0.1:<free port>, data in the
# git-ignored .tmp/ folder), then stops it:
#   1. migration 0068 writes NO data: on a seeded database at the migration
#      before it (scripts/fixtures/mission-m2a-seed.sql + mock example.com
#      rows), the md5 of EVERY public table's rows is identical before and
#      after; the only schema change is the new table password_resets (its
#      columns, primary key, unique token_hash, FK to users, partial unique
#      index on user_id WHERE used_at IS NULL); users rows are not rewritten
#      (xmin); the ledger grows by one; a re-run (and the raw SQL again) is a
#      no-op;
#   2. scripts/tests/site7-password-reset-db.test.ts on a fresh database with
#      every migration: request / confirm / sessions / concurrency / limits /
#      GET /api/dashboard/me (the session double comes from the
#      campaigns-plan-gate module hooks).
# Asserts the state of THIS tree only (no comparison with main). Never uses
# DATABASE_URL from your shell; clean env (no provider key). Mock data only.
set -euo pipefail
cd "$(dirname "$0")/.."
source scripts/lib/pg-free-port.sh
pick_free_port
pg_layout() {
  TMP=".tmp/site7-reset-${PORT}"
  DIR="$TMP/pg"
  PGLOG="$TMP/pg.log"
  BASE="postgres://postgres@127.0.0.1:${PORT}"
  URL="$BASE/postgres"
  rm -rf "$TMP" && mkdir -p "$TMP/work"
}
pg_layout
pg_on_exit 'pg_ctl -D "$DIR" -m fast stop >/dev/null 2>&1 || true; rm -rf "$TMP"'
pg_start_throwaway site7-password-reset
[ "$(psql -At "$URL" -c 'select inet_server_port()')" = "$PORT" ]
CLEAN=(env -i "${DB_CLOCK_ENV[@]}" PATH="$PATH" HOME="$HOME" LANG=en_US.UTF-8)
q() { psql -X -q -At -v ON_ERROR_STOP=1 "$URL" "$@"; }

M_RESET=0068_password_resets
# The migration just before it in the journal (so a renumber needs one edit).
M_BEFORE="$(TAG="$M_RESET" node -e 'const j = require("./drizzle/meta/_journal.json"); const i = j.entries.findIndex((e) => e.tag === process.env.TAG); if (i < 1) process.exit(1); console.log(j.entries[i - 1].tag)')"

# ── 1. Migration 0068 writes no data ────────────────────────────────────
source scripts/lib/migrate-upto.sh
migration_sorts_after_all_before "$M_RESET"
migrate_upto "$M_BEFORE" "$URL" "$TMP/work/before"
q -f scripts/fixtures/mission-m2a-seed.sql
q -c "INSERT INTO users (id, email, password_hash, role, site) VALUES
        ('00000000-0000-4000-8000-0000000007f1', 'mig7@example.com', 'x', 'user', 'vox'),
        ('00000000-0000-4000-8000-0000000007f2', 'mig7-google@example.com', '', 'user', 'reception');
      INSERT INTO events (user_id, source, event, message) VALUES ('00000000-0000-0000-0000-00000000000a', 'web', 'config_updated', 'mock');"
LEDGER_BEFORE="$(q -c 'SELECT count(*) FROM drizzle.__drizzle_migrations')"
schema() { q -c "SELECT table_name || '.' || column_name || ' ' || data_type || ' ' || is_nullable || ' ' || coalesce(column_default, '') FROM information_schema.columns WHERE table_schema = 'public' ORDER BY 1"; }
indexes() { q -c "SELECT indexname || ' ' || indexdef FROM pg_indexes WHERE schemaname = 'public' ORDER BY 1"; }
# PostgreSQL 18 also lists each NOT NULL column here (contype 'n'), 16 and 17
# don't: left out, schema() reads the same fact on every version (is_nullable).
constraints() { q -c "SELECT conrelid::regclass || '.' || conname || ' ' || pg_get_constraintdef(oid) FROM pg_constraint WHERE connamespace = 'public'::regnamespace AND contype <> 'n' ORDER BY 1"; }
schema > "$TMP/work/schema-before"
indexes > "$TMP/work/indexes-before"
constraints > "$TMP/work/constraints-before"
TABLES="$(q -c "SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE' ORDER BY 1")"
case " $(echo $TABLES) " in *" password_resets "*) echo "password_resets exists before 0068" >&2; exit 1 ;; esac
for t in $TABLES; do
  q -c "SELECT string_agg(quote_ident(column_name), ',' ORDER BY ordinal_position) FROM information_schema.columns WHERE table_schema = 'public' AND table_name = '$t'" > "$TMP/work/cols-$t"
done
snap() {
  for t in $TABLES; do
    q -c "SELECT '$t', count(*), md5(coalesce(string_agg(x::text, E'\n' ORDER BY x::text), '')) FROM (SELECT $(cat "$TMP/work/cols-$t") FROM \"$t\") x"
  done
}
snap > "$TMP/work/md5-before"
grep -q '^users|' "$TMP/work/md5-before"
XMIN="$(q -c "SELECT string_agg(xmin::text, ',' ORDER BY id) FROM users")"
migrate_upto "$M_RESET" "$URL" "$TMP/work/after"
snap > "$TMP/work/md5-after"
schema > "$TMP/work/schema-after"
indexes > "$TMP/work/indexes-after"
constraints > "$TMP/work/constraints-after"
if ! diff -u "$TMP/work/md5-before" "$TMP/work/md5-after"; then
  echo "migration 0068 changed table data" >&2
  exit 1
fi
d() { diff "$1" "$2" | grep '^[<>]' | sed 's/ *$//' || true; }
WANT_SCHEMA="> password_resets.created_at timestamp with time zone NO now()
> password_resets.expires_at timestamp with time zone NO
> password_resets.id uuid NO gen_random_uuid()
> password_resets.token_hash text NO
> password_resets.used_at timestamp with time zone YES
> password_resets.user_id uuid NO"
[ "$(d "$TMP/work/schema-before" "$TMP/work/schema-after")" = "$WANT_SCHEMA" ] \
  || { echo "unexpected column diff: $(d "$TMP/work/schema-before" "$TMP/work/schema-after")" >&2; exit 1; }
WANT_INDEXES="> password_resets_one_active_per_user CREATE UNIQUE INDEX password_resets_one_active_per_user ON public.password_resets USING btree (user_id) WHERE (used_at IS NULL)
> password_resets_pkey CREATE UNIQUE INDEX password_resets_pkey ON public.password_resets USING btree (id)
> password_resets_token_hash_unique CREATE UNIQUE INDEX password_resets_token_hash_unique ON public.password_resets USING btree (token_hash)"
[ "$(d "$TMP/work/indexes-before" "$TMP/work/indexes-after")" = "$WANT_INDEXES" ] \
  || { echo "unexpected index diff: $(d "$TMP/work/indexes-before" "$TMP/work/indexes-after")" >&2; exit 1; }
WANT_CONSTRAINTS="> password_resets.password_resets_pkey PRIMARY KEY (id)
> password_resets.password_resets_token_hash_unique UNIQUE (token_hash)
> password_resets.password_resets_user_id_users_id_fk FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE"
[ "$(d "$TMP/work/constraints-before" "$TMP/work/constraints-after")" = "$WANT_CONSTRAINTS" ] \
  || { echo "unexpected constraint diff: $(d "$TMP/work/constraints-before" "$TMP/work/constraints-after")" >&2; exit 1; }
[ "$(q -c 'SELECT count(*) FROM drizzle.__drizzle_migrations')" = "$((LEDGER_BEFORE + 1))" ]
[ "$(q -c 'SELECT count(*) FROM password_resets')" = "0" ]
[ "$(q -c "SELECT string_agg(xmin::text, ',' ORDER BY id) FROM users")" = "$XMIN" ] || { echo "migration 0068 rewrote users rows" >&2; exit 1; }
# A re-run applies nothing; the raw SQL again is a no-op.
migrate_upto "$M_RESET" "$URL" "$TMP/work/after2"
q -f "drizzle/${M_RESET}.sql" 2>"$TMP/work/rerun.err"
[ "$(q -c 'SELECT count(*) FROM drizzle.__drizzle_migrations')" = "$((LEDGER_BEFORE + 1))" ]
constraints > "$TMP/work/constraints-rerun"
indexes > "$TMP/work/indexes-rerun"
diff -u "$TMP/work/constraints-after" "$TMP/work/constraints-rerun"
diff -u "$TMP/work/indexes-after" "$TMP/work/indexes-rerun"
[ "$(q -c "SELECT string_agg(xmin::text, ',' ORDER BY id) FROM users")" = "$XMIN" ]
snap > "$TMP/work/md5-rerun"
diff -u "$TMP/work/md5-before" "$TMP/work/md5-rerun"
# The partial unique index holds: two ACTIVE tokens for one user are refused,
# a used one beside an active one is not; deleting the user cascades.
U=00000000-0000-4000-8000-0000000007f1
q -c "INSERT INTO password_resets (user_id, token_hash, expires_at) VALUES ('$U', 'h1', now() + interval '30 minutes')"
if q -c "INSERT INTO password_resets (user_id, token_hash, expires_at) VALUES ('$U', 'h2', now() + interval '30 minutes')" 2>"$TMP/work/dup.err"; then
  echo "two active tokens for one user were accepted" >&2; exit 1
fi
grep -q password_resets_one_active_per_user "$TMP/work/dup.err"
q -c "UPDATE password_resets SET used_at = now() WHERE token_hash = 'h1'; INSERT INTO password_resets (user_id, token_hash, expires_at) VALUES ('$U', 'h2', now() + interval '30 minutes')"
q -c "DELETE FROM users WHERE id = '$U'"
[ "$(q -c 'SELECT count(*) FROM password_resets')" = "0" ]
echo "migration 0068: $(echo "$TABLES" | wc -w | tr -d ' ') tables, row md5 identical before/after; schema diff = password_resets only (6 columns, pkey, token_hash unique, FK cascade, one-active partial unique); ledger +1; users xmin unchanged; re-run no-op"

# ── 2. The handlers, sessions and the account route ─────────────────────
FULL="$BASE/site7full"
q -c "CREATE DATABASE site7full"
"${CLEAN[@]}" DATABASE_URL="$FULL" node scripts/migrate.mjs >/dev/null
"${CLEAN[@]}" SITE7_RESET_DB_URL="$FULL" npx tsx --import ./scripts/tests/fixtures/campaigns-plan-gate/hooks.mjs scripts/tests/site7-password-reset-db.test.ts
