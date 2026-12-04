#!/usr/bin/env bash
# G2, the account time zone (users.time_zone, migration 0072, add-only, NO
# data step), against a THROWAWAY Postgres (127.0.0.1:<free port>, data in the
# git-ignored .tmp/ folder), then stops it:
#   0. migration 0072 writes NO data: on the seeded database at 0071
#      (scripts/fixtures/mission-m2a-seed.sql), the md5 of EVERY public
#      table's rows is identical before and after; the only schema change is
#      the nullable users.time_zone (text); users rows not rewritten (xmin);
#      every row's time_zone stays NULL; the ledger +1; a re-run and the raw
#      SQL again are no-ops;
#   1. scripts/tests/account-timezone-db.test.ts: the admin write (PATCH
#      /api/admin/users/[id] { timeZone }, the four gate cases), the tenant
#      account save that cannot write it, the admin GET that returns it;
#   2. worker payloads, scripts/config-bytes-snapshot.ts on ONE seeded
#      database (every migration):
#      (a) account a's zone set to Europe/Paris → ONLY account a's inbound
#          cases change, on ONE leaf: timeZone added ("Europe/Paris");
#      (b) set back to NULL → byte-identical to before (absent when NULL);
#      (c) an invalid stored value → the same leaves, served "Asia/Jerusalem".
# Never uses DATABASE_URL from your shell; clean env (no provider key).
set -euo pipefail
cd "$(dirname "$0")/.."
source scripts/lib/pg-free-port.sh
pick_free_port
pg_layout() {
  TMP=".tmp/account-timezone-${PORT}"
  DIR="$TMP/pg"
  PGLOG="$TMP/pg.log"
  BASE="postgres://postgres@127.0.0.1:${PORT}"
  URL="$BASE/postgres"
  DIFF="scripts/tests/fixtures/engine-override/payload-diff.mjs"
  rm -rf "$TMP" && mkdir -p "$TMP/work"
}
pg_layout
pg_on_exit 'pg_ctl -D "$DIR" -m fast stop >/dev/null 2>&1 || true; rm -rf "$TMP"'
pg_start_throwaway account-timezone
[ "$(psql -At "$URL" -c 'select inet_server_port()')" = "$PORT" ]
CLEAN=(env -i "${DB_CLOCK_ENV[@]}" PATH="$PATH" HOME="$HOME" LANG=en_US.UTF-8)

q() { psql -X -q -At -v ON_ERROR_STOP=1 "$1" "${@:2}"; }

# ── 0. Migration 0072 writes no data ────────────────────────────────────
source scripts/lib/migrate-upto.sh
migration_sorts_after_all_before 0072_account_time_zone
M="$BASE/m72"
psql -X -q -v ON_ERROR_STOP=1 "$URL" -c "CREATE DATABASE m72"
migrate_upto 0071_site9_drop_email_unique "$M" "$TMP/work/m71"
psql -X -q -v ON_ERROR_STOP=1 "$M" -f scripts/fixtures/mission-m2a-seed.sql
NUSERS="$(q "$M" -c 'SELECT count(*) FROM users')"
[ "$NUSERS" -gt 0 ] || { echo "the seed has no users" >&2; exit 1; }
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
grep -q "^users|${NUSERS}|" "$TMP/work/md5-before"
XMIN() { q "$M" -c "SELECT string_agg(xmin::text, ',' ORDER BY id) FROM users"; }
XMIN_BEFORE="$(XMIN)"
LEDGER_BEFORE="$(q "$M" -c 'SELECT count(*) FROM drizzle.__drizzle_migrations')"
migrate_upto 0072_account_time_zone "$M" "$TMP/work/m72"
snap > "$TMP/work/md5-after"
schema > "$TMP/work/schema-after"
diff -u "$TMP/work/md5-before" "$TMP/work/md5-after" || { echo "migration 0072 changed table data" >&2; exit 1; }
SCHEMA_DIFF="$(diff "$TMP/work/schema-before" "$TMP/work/schema-after" | grep '^[<>]' || true)"
EXPECTED='> users.time_zone text YES '
[ "$SCHEMA_DIFF" = "$EXPECTED" ] || { echo "unexpected schema diff:"; echo "$SCHEMA_DIFF"; exit 1; } >&2
[ "$(XMIN)" = "$XMIN_BEFORE" ] || { echo "migration 0072 rewrote users rows" >&2; exit 1; }
[ "$(q "$M" -c 'SELECT count(*) FROM users WHERE time_zone IS NOT NULL')" = "0" ] || { echo "migration 0072 wrote time_zone" >&2; exit 1; }
[ "$(q "$M" -c 'SELECT count(*) FROM drizzle.__drizzle_migrations')" = "$((LEDGER_BEFORE + 1))" ]
migrate_upto 0072_account_time_zone "$M" "$TMP/work/m72b"
PGOPTIONS="-c client_min_messages=warning" q "$M" -f drizzle/0072_account_time_zone.sql
[ "$(q "$M" -c 'SELECT count(*) FROM drizzle.__drizzle_migrations')" = "$((LEDGER_BEFORE + 1))" ]
[ "$(XMIN)" = "$XMIN_BEFORE" ]
snap > "$TMP/work/md5-rerun"
cmp -s "$TMP/work/md5-before" "$TMP/work/md5-rerun"
schema > "$TMP/work/schema-rerun"
cmp -s "$TMP/work/schema-after" "$TMP/work/schema-rerun" || { echo "a re-run changed the schema" >&2; exit 1; }
echo "migration 0072: $(echo "$TABLES" | wc -w | tr -d ' ') tables, row md5 identical before/after (${NUSERS} users, time_zone NULL: no data step); schema diff = users.time_zone (text, nullable) only; users xmin unchanged; ledger +1; re-run no-op"

# ── 1. The admin write / tenant / admin GET ─────────────────────────────
"${CLEAN[@]}" DATABASE_URL="$URL" node scripts/migrate.mjs >/dev/null
"${CLEAN[@]}" ACCOUNT_TZ_DB_TEST_URL="$URL" \
  npx tsx --import "./scripts/tests/fixtures/account-timezone/hooks.mjs" scripts/tests/account-timezone-db.test.ts

# ── 2. Worker payloads ──────────────────────────────────────────────────
SNAP="$BASE/snap"
psql -X -q -At "$URL" -c "CREATE DATABASE snap"
"${CLEAN[@]}" DATABASE_URL="$SNAP" node scripts/migrate.mjs >/dev/null
psql -X -q -v ON_ERROR_STOP=1 "$SNAP" -f scripts/fixtures/mission-m2a-seed.sql
A="00000000-0000-0000-0000-00000000000a"
snapshot() {
  "${CLEAN[@]}" SNAP_OUT="$PWD/$TMP/$1" DATABASE_URL="$SNAP" INTERNAL_SECRET=mock npx tsx scripts/config-bytes-snapshot.ts >/dev/null
}
[ "$(q "$SNAP" -c 'SELECT count(*) FROM users WHERE time_zone IS NOT NULL')" = "0" ]
snapshot null.json
N="$(node -e 'console.log(Object.keys(JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"))).length)' "$TMP/null.json")"
[ "$N" -gt 0 ] || { echo "empty payload snapshot" >&2; exit 1; }
grep -q '"timeZone' "$TMP/null.json" && { echo "timeZone served while every account is NULL" >&2; exit 1; }

T=$'\t'
WANT=""
for c in "config phone a" "config web a" "session call_me a" "session phone a" "session web a"; do
  WANT+="${c}${T}timeZone"$'\n'
done
WANT="$(printf '%s' "$WANT" | LC_ALL=C sort)"
check_diff() { # <label> <after file> <served value>
  node "$DIFF" "$TMP/null.json" "$TMP/$2" > "$TMP/$2.diff"
  if [ "$(cat "$TMP/$2.diff")" != "$WANT" ]; then
    echo "($1) unexpected payload diff (expected vs got):" >&2
    diff -u <(printf '%s\n' "$WANT") "$TMP/$2.diff" >&2 || true
    exit 1
  fi
  node -e '
    const s = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"));
    for (const k of ["config phone a", "config web a", "session call_me a", "session phone a", "session web a"]) {
      const v = JSON.parse(s[k].text).timeZone;
      if (v !== process.argv[2]) { console.error(k, "served", v); process.exit(1); }
    }
  ' "$TMP/$2" "$3"
}

q "$SNAP" -c "UPDATE users SET time_zone = 'Europe/Paris' WHERE id = '$A'"
snapshot paris.json
check_diff a paris.json Europe/Paris
echo "(a) account a = Europe/Paris: $(grep -c . "$TMP/paris.json.diff") changed leaves, all 'timeZone' (\"Europe/Paris\") added on account a's inbound cases; b, c, campaigns, outbound tests, previews unchanged (${N} responses)"

q "$SNAP" -c "UPDATE users SET time_zone = NULL WHERE id = '$A'"
snapshot null-again.json
cmp -s "$TMP/null.json" "$TMP/null-again.json" || { echo "(b) NULL again differs:" >&2; node "$DIFF" "$TMP/null.json" "$TMP/null-again.json" >&2; exit 1; }
echo "(b) back to NULL: ${N} responses byte-identical to before"

q "$SNAP" -c "UPDATE users SET time_zone = 'Mars/Olympus' WHERE id = '$A'"
snapshot invalid.json
check_diff c invalid.json Asia/Jerusalem
echo "(c) an invalid stored zone: the same leaves, served \"Asia/Jerusalem\""
