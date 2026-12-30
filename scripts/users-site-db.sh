#!/usr/bin/env bash
# SITE1: users.site (migration 0066_users_site) against a THROWAWAY Postgres
# (127.0.0.1:<free port>, data in the git-ignored .tmp/ folder), then stops it:
#   1. migration 0066 writes NO data: on a seeded database at the migration before it
#      (scripts/fixtures/mission-m2a-seed.sql + mock example.com rows), the
#      md5 of EVERY public table's rows (over the columns that existed
#      before) is identical before and after; the only schema change is
#      users.site (+ its CHECK and the unique index on (site, lower(email)));
#      every row reads 'reception'; users rows are not rewritten (xmin); a
#      re-run (and the raw SQL again) is a no-op;
#   2. the constraints: the same e-mail twice in one site is refused, case
#      included (users_site_email_unique); the same e-mail in two sites is
#      STILL refused by users_email_unique (dropped only in SITE9); an
#      unknown site is refused by the CHECK;
#   3. the case-duplicate pre-check: on a database holding two e-mails that
#      differ only by case, the migration fails LOUDLY with the count, leaves
#      no partial state, and passes once the duplicate is gone;
#   4. worker payloads: scripts/config-bytes-snapshot.ts on ONE seeded
#      database with every site 'reception', then 'vox'/'leads': byte-identical
#      (users.site is never served to the worker), but for the campaigns of a
#      'leads' account without its app's agent: 409, no texts.
# Asserts the state of THIS tree only (no comparison with main). Never uses
# DATABASE_URL from your shell; clean env (no provider key). Mock data only.
set -euo pipefail
cd "$(dirname "$0")/.."
source scripts/lib/pg-free-port.sh
pick_free_port
pg_layout() {
  TMP=".tmp/users-site-${PORT}"
  DIR="$TMP/pg"
  PGLOG="$TMP/pg.log"
  BASE="postgres://postgres@127.0.0.1:${PORT}"
  URL="$BASE/postgres"
  rm -rf "$TMP" && mkdir -p "$TMP/work"
}
pg_layout
pg_on_exit 'pg_ctl -D "$DIR" -m fast stop >/dev/null 2>&1 || true; rm -rf "$TMP"'
pg_start_throwaway users-site
[ "$(psql -At "$URL" -c 'select inet_server_port()')" = "$PORT" ]
CLEAN=(env -i "${DB_CLOCK_ENV[@]}" PATH="$PATH" HOME="$HOME" LANG=en_US.UTF-8)
q() { psql -X -q -At -v ON_ERROR_STOP=1 "$URL" "$@"; }
# Runs one statement that MUST fail; prints its error text.
must_fail() {
  local db="$1" stmt="$2" out
  if out="$(psql -X -q -At -v ON_ERROR_STOP=1 "$db" -c "$stmt" 2>&1)"; then
    echo "expected failure, but it succeeded: $stmt" >&2
    exit 1
  fi
  printf '%s' "$out"
}
expect_in() {
  case "$1" in *"$2"*) ;; *) echo "expected \"$2\" in: $1" >&2; exit 1 ;; esac
}

M_SITE=0066_users_site
# The migration just before it in the journal (so a renumber needs one edit).
M_BEFORE="$(TAG="$M_SITE" node -e 'const j = require("./drizzle/meta/_journal.json"); const i = j.entries.findIndex((e) => e.tag === process.env.TAG); if (i < 1) process.exit(1); console.log(j.entries[i - 1].tag)')"

# ── 1. Migration 0066 writes no data ────────────────────────────────────
source scripts/lib/migrate-upto.sh
migration_sorts_after_all_before "$M_SITE"
migrate_upto "$M_BEFORE" "$URL" "$TMP/work/m63"
q -f scripts/fixtures/mission-m2a-seed.sql
q -c "INSERT INTO users (id, email, password_hash, role, developer_mode, door) VALUES
        ('00000000-0000-4000-8000-0000000000f1', 'mig@example.com', 'x', 'admin', true, 'sales'),
        ('00000000-0000-4000-8000-0000000000f2', 'Mixed.Case@Example.com', 'x', 'user', false, null);
      INSERT INTO events (user_id, source, event, message) VALUES ('00000000-0000-0000-0000-00000000000a', 'web', 'config_updated', 'mock');
      INSERT INTO calls (user_id, duration_seconds) VALUES ('00000000-0000-0000-0000-00000000000a', 42);"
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
grep -q '^agent_configs|3|' "$TMP/work/md5-before"
XMIN="$(q -c "SELECT string_agg(xmin::text, ',' ORDER BY id) FROM users")"
migrate_upto "$M_SITE" "$URL" "$TMP/work/m64"
snap > "$TMP/work/md5-after"
schema > "$TMP/work/schema-after"
indexes > "$TMP/work/indexes-after"
constraints > "$TMP/work/constraints-after"
if ! diff -u "$TMP/work/md5-before" "$TMP/work/md5-after"; then
  echo "migration 0066 changed table data" >&2
  exit 1
fi
d() { diff "$1" "$2" | grep '^[<>]' || true; }
[ "$(d "$TMP/work/schema-before" "$TMP/work/schema-after")" = "> users.site text NO 'reception'::text" ] \
  || { echo "unexpected column diff: $(d "$TMP/work/schema-before" "$TMP/work/schema-after")" >&2; exit 1; }
[ "$(d "$TMP/work/indexes-before" "$TMP/work/indexes-after")" = "> users_site_email_unique CREATE UNIQUE INDEX users_site_email_unique ON public.users USING btree (site, lower(email))" ] \
  || { echo "unexpected index diff: $(d "$TMP/work/indexes-before" "$TMP/work/indexes-after")" >&2; exit 1; }
[ "$(d "$TMP/work/constraints-before" "$TMP/work/constraints-after")" = "> users.users_site_check CHECK ((site = ANY (ARRAY['reception'::text, 'leads'::text, 'vox'::text])))" ] \
  || { echo "unexpected constraint diff: $(d "$TMP/work/constraints-before" "$TMP/work/constraints-after")" >&2; exit 1; }
# The global e-mail unique is still there (SITE9 drops it, not SITE1).
grep -q '^users.users_email_unique UNIQUE (email)$' "$TMP/work/constraints-after"
[ "$(q -c 'SELECT count(*) FROM drizzle.__drizzle_migrations')" = "$((LEDGER_BEFORE + 1))" ]
[ "$(q -c "SELECT count(*) FROM users")" = "5" ]
[ "$(q -c "SELECT count(*) FROM users WHERE site IS DISTINCT FROM 'reception'")" = "0" ]
[ "$(q -c "SELECT string_agg(xmin::text, ',' ORDER BY id) FROM users")" = "$XMIN" ] || { echo "migration 0066 rewrote users rows" >&2; exit 1; }
# A re-run applies nothing; the raw SQL again is a no-op.
migrate_upto "$M_SITE" "$URL" "$TMP/work/m64b"
q -f "drizzle/${M_SITE}.sql" 2>"$TMP/work/rerun.err"
[ "$(q -c 'SELECT count(*) FROM drizzle.__drizzle_migrations')" = "$((LEDGER_BEFORE + 1))" ]
[ "$(q -c "SELECT count(*) FROM pg_constraint WHERE conname = 'users_site_check'")" = "1" ]
[ "$(q -c "SELECT count(*) FROM pg_indexes WHERE indexname = 'users_site_email_unique'")" = "1" ]
[ "$(q -c "SELECT string_agg(xmin::text, ',' ORDER BY id) FROM users")" = "$XMIN" ]
snap > "$TMP/work/md5-rerun"
diff -u "$TMP/work/md5-before" "$TMP/work/md5-rerun"
echo "migration 0066: $(echo "$TABLES" | wc -w | tr -d ' ') tables, row md5 identical before/after; schema diff = users.site + users_site_check + users_site_email_unique only; users_email_unique kept; every row 'reception'; ledger +1; users xmin unchanged; re-run no-op"

# ── 2. The constraints ──────────────────────────────────────────────────
# A new row with no site is 'reception'.
q -c "INSERT INTO users (email, password_hash) VALUES ('new@example.com', 'x')"
[ "$(q -c "SELECT site FROM users WHERE email = 'new@example.com'")" = "reception" ]
# The same e-mail twice in one site: refused, whatever the case.
E="$(must_fail "$URL" "INSERT INTO users (email, password_hash) VALUES ('NEW@Example.COM', 'x')")"
expect_in "$E" 'users_site_email_unique'
E="$(must_fail "$URL" "INSERT INTO users (email, password_hash) VALUES ('mixed.case@example.com', 'x')")"
expect_in "$E" 'users_site_email_unique'
E="$(must_fail "$URL" "INSERT INTO users (email, password_hash, site) VALUES ('vox1@example.com', 'x', 'vox'), ('VOX1@example.com', 'x', 'vox')")"
expect_in "$E" 'users_site_email_unique'
# An update into a case-duplicate is refused too.
q -c "INSERT INTO users (email, password_hash) VALUES ('other@example.com', 'x')"
E="$(must_fail "$URL" "UPDATE users SET email = 'New@example.com' WHERE email = 'other@example.com'")"
expect_in "$E" 'users_site_email_unique'
# The same e-mail in two sites: still refused today by the global unique
# users_email_unique (SITE9 drops it, then this becomes allowed).
E="$(must_fail "$URL" "INSERT INTO users (email, password_hash, site) VALUES ('new@example.com', 'x', 'vox')")"
expect_in "$E" 'users_email_unique'
E="$(must_fail "$URL" "UPDATE users SET site = 'leads' WHERE email = 'new@example.com'; INSERT INTO users (email, password_hash) VALUES ('new@example.com', 'x')")"
expect_in "$E" 'users_email_unique'
[ "$(q -c "SELECT site FROM users WHERE email = 'new@example.com'")" = "reception" ]
# Each site accepts its own rows; an unknown site is refused by the CHECK.
q -c "INSERT INTO users (email, password_hash, site) VALUES ('l@example.com', 'x', 'leads'), ('v@example.com', 'x', 'vox')"
[ "$(q -c "SELECT string_agg(site, ',' ORDER BY site) FROM users WHERE email IN ('l@example.com', 'v@example.com')")" = "leads,vox" ]
E="$(must_fail "$URL" "INSERT INTO users (email, password_hash, site) VALUES ('s@example.com', 'x', 'sales')")"
expect_in "$E" 'users_site_check'
E="$(must_fail "$URL" "INSERT INTO users (email, password_hash, site) VALUES ('n@example.com', 'x', NULL)")"
expect_in "$E" 'null value in column "site"'
echo "constraints: one site + same e-mail (any case) refused; two sites + same e-mail refused by users_email_unique until SITE9; unknown/NULL site refused"

# ── 3. The case-duplicate pre-check fails loudly ────────────────────────
PRE="$BASE/pre"
q -c "CREATE DATABASE pre"
pq() { psql -X -q -At -v ON_ERROR_STOP=1 "$PRE" "$@"; }
migrate_upto "$M_BEFORE" "$PRE" "$TMP/work/pre63"
pq -c "INSERT INTO users (email, password_hash) VALUES
         ('case@example.com', 'x'), ('CASE@example.com', 'x'), ('Case@Example.com', 'x'),
         ('twin@example.com', 'x'), ('Twin@example.com', 'x'), ('single@example.com', 'x')"
# The read-only pre-check for prod (the PR body's query) sees 2 groups.
[ "$(pq -c "SELECT count(*) FROM (SELECT lower(email) FROM users GROUP BY 1 HAVING count(*) > 1) d")" = "2" ]
PRE_LEDGER="$(pq -c 'SELECT count(*) FROM drizzle.__drizzle_migrations')"
if (migrate_upto "$M_SITE" "$PRE" "$TMP/work/pre64") 2>"$TMP/work/pre64.err"; then
  echo "migration 0066 succeeded despite case duplicates" >&2
  exit 1
fi
ERR="$(cat "$TMP/work/pre64.err")"
expect_in "$ERR" 'SITE1 migration 0066_users_site: 2 e-mail group(s) differ only by case within one site'
expect_in "$ERR" 'SELECT site, lower(email), count(*) FROM users GROUP BY 1, 2 HAVING count(*) > 1'
# Nothing partial is left behind: no column, no index, no ledger row.
[ "$(pq -c "SELECT count(*) FROM information_schema.columns WHERE table_name = 'users' AND column_name = 'site'")" = "0" ]
[ "$(pq -c "SELECT count(*) FROM pg_indexes WHERE indexname = 'users_site_email_unique'")" = "0" ]
[ "$(pq -c 'SELECT count(*) FROM drizzle.__drizzle_migrations')" = "$PRE_LEDGER" ]
# Once the duplicates are gone, the same migration passes.
pq -c "DELETE FROM users WHERE email IN ('CASE@example.com', 'Case@Example.com', 'Twin@example.com')"
[ "$(pq -c "SELECT count(*) FROM (SELECT lower(email) FROM users GROUP BY 1 HAVING count(*) > 1) d")" = "0" ]
migrate_upto "$M_SITE" "$PRE" "$TMP/work/pre64b"
[ "$(pq -c "SELECT count(*) FROM pg_indexes WHERE indexname = 'users_site_email_unique'")" = "1" ]
[ "$(pq -c "SELECT count(*) FROM users WHERE site = 'reception'")" = "3" ]
echo "pre-check: 2 case-duplicate groups → migration refused with the count and the query, nothing partial; passes once fixed"

# ── 4. Worker payloads: users.site never changes a worker payload ───────
# One throwaway database with this tree's migrations + the seed (its
# agent_configs ids are random, so every snapshot comes from the same rows).
SNAP="$BASE/snap"
q -c "CREATE DATABASE snap"
"${CLEAN[@]}" DATABASE_URL="$SNAP" node scripts/migrate.mjs >/dev/null
psql -X -q -v ON_ERROR_STOP=1 "$SNAP" -f scripts/fixtures/mission-m2a-seed.sql
sq() { psql -X -q -At -v ON_ERROR_STOP=1 "$SNAP" "$@"; }
[ "$(sq -c "SELECT count(*) FROM users WHERE site IS DISTINCT FROM 'reception'")" = "0" ]
snapshot() { "${CLEAN[@]}" SNAP_OUT="$PWD/$TMP/$1" DATABASE_URL="$SNAP" INTERNAL_SECRET=mock npx tsx scripts/config-bytes-snapshot.ts; }
snapshot snap-reception.json
sq -c "UPDATE users SET site = CASE WHEN id::text LIKE '%a' THEN 'vox' ELSE 'leads' END"
[ "$(sq -c "SELECT count(DISTINCT site) FROM users")" = "2" ]
snapshot snap-other.json
N="$(node -e 'console.log(Object.keys(JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"))).length)' "$TMP/snap-reception.json")"
[ "$N" -gt 0 ] || { echo "empty payload snapshot" >&2; exit 1; }
node -e '
  const fs = require("fs");
  const [a, b] = process.argv.slice(1).map((f) => JSON.parse(fs.readFileSync(f, "utf8")));
  const refused = ["campaign d2", "session campaign d2", "campaign d9", "session campaign d9"]; // the campaigns of the leads account
  for (const k of refused) {
    if (a[k]?.status !== 200) throw new Error("not served to reception: " + k);
    a[k] = { status: 409, text: JSON.stringify({ error: "call_not_allowed" }) };
  }
  const differ = [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((k) => JSON.stringify(a[k]) !== JSON.stringify(b[k]));
  if (differ.length > 0) {
    console.error("payload snapshot differs (users.site changed a worker payload)\n  differs: " + differ.join("\n  differs: "));
    process.exit(1);
  }' "$TMP/snap-reception.json" "$TMP/snap-other.json"
# No served payload names the site column.
if grep -q '"site"' "$TMP/snap-other.json"; then echo 'a worker payload carries a "site" key' >&2; exit 1; fi
echo "worker payloads: ${N} responses byte-identical with every site reception and vox/leads, but for the 4 of the leads campaigns: 409 (md5 $(md5 -q "$TMP/snap-reception.json" 2>/dev/null || md5sum "$TMP/snap-reception.json" | cut -d' ' -f1))"
