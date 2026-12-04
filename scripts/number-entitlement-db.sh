#!/usr/bin/env bash
# The NUMBER ENTITLEMENT gate on connector-number purchases + the release of a
# dead trial's number (lib/connectors/number-entitlement.ts,
# lib/connectors/number-claims.ts releaseAccountClaims, the trial-cleanup and
# connector-numbers crons) against a THROWAWAY Postgres (127.0.0.1:<free
# port>, data in the git-ignored .tmp/ folder), then stops it:
# scripts/tests/number-entitlement-db.test.ts through the real routes,
# CONNECTOR_NUMBERS=on over the module hooks of the connector-numbers suite (a
# FAKE Twilio / LiveKit: never a real request). Never uses DATABASE_URL from
# your shell; clean env.
set -euo pipefail
cd "$(dirname "$0")/.."
source scripts/lib/pg-free-port.sh
pick_free_port
pg_layout() {
  TMP=".tmp/number-entitlement-${PORT}"
  DIR="$TMP/pg"
  PGLOG="$TMP/pg.log"
  BASE="postgres://postgres@127.0.0.1:${PORT}"
  URL="$BASE/postgres"
  HOOKS="scripts/tests/fixtures/connector-numbers/hooks.mjs"
  rm -rf "$TMP" && mkdir -p "$TMP/work"
}
pg_layout
pg_on_exit 'pg_ctl -D "$DIR" -m fast stop >/dev/null 2>&1 || true; rm -rf "$TMP"'
pg_start_throwaway number-entitlement
[ "$(psql -At "$URL" -c 'select inet_server_port()')" = "$PORT" ]
CLEAN=(env -i "${DB_CLOCK_ENV[@]}" PATH="$PATH" HOME="$HOME" LANG=en_US.UTF-8)

q() { psql -X -q -At -v ON_ERROR_STOP=1 "$1" "${@:2}"; }

# ── 0. Migration 0073 (the EXCEPTION, VP 04/12: the status CHECK widened by a
# drop + re-add, no data step): on main's schema (up to 0072) WITH a claim
# row in every status that exists before it (pending, active, releasing,
# released, failed without a SID, failed with a SID, failed with a SID and
# released_at), every row of every table is byte-identical on its existing
# columns afterwards; the new column reads 0; 'unknown' is accepted; any
# other status is still refused; a re-run of the SQL is a no-op.
source scripts/lib/migrate-upto.sh
migration_sorts_after_all_before 0073_claims_unknown_release_attempts
M="$BASE/m73"
psql -X -q -v ON_ERROR_STOP=1 "$URL" -c "CREATE DATABASE m73"
migrate_upto 0072_account_time_zone "$M" "$TMP/work/m72"
U="00000000-0000-4000-8000-000000000a73"
q "$M" -c "INSERT INTO users (id, email, password_hash, role, subscription_status, site) VALUES ('$U', 'm73@number-entitlement.example.test', 'x', 'user', 'trialing', 'vox')"
q "$M" -c "INSERT INTO phone_numbers (id, user_id, phone_number, label, twilio_sid, country_code) VALUES ('00000000-0000-4000-8000-000000000b73', '$U', '+97225550730', 'Agent', 'PNmockm73a', 'IL')"
i=0
for row in "pending||" "active|PNmockm73a|" "releasing|PNmockm73b|" "released|PNmockm73c|now()" "failed||" "failed|PNmockm73d|" "failed|PNmockm73e|now()"; do
  i=$((i + 1))
  IFS='|' read -r st sid rel <<<"$row"
  q "$M" -c "INSERT INTO connector_number_claims (user_id, site, idempotency_key, e164, country_code, provider, twilio_sid, status, released_at, phone_number_id)
    VALUES ('$U', 'vox', 'mock-key-$i', '+9722555074$i', 'IL', 'twilio', '$sid', '$st', ${rel:-NULL}, $([ "$st" = active ] && echo "'00000000-0000-4000-8000-000000000b73'" || echo NULL))"
done
[ "$(q "$M" -c "SELECT string_agg(DISTINCT status, ',' ORDER BY status) FROM connector_number_claims")" = "active,failed,pending,released,releasing" ]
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
grep -q '^connector_number_claims|7|' "$TMP/work/md5-before"
migrate_upto 0073_claims_unknown_release_attempts "$M" "$TMP/work/m73"
snap > "$TMP/work/md5-after"
diff -u "$TMP/work/md5-before" "$TMP/work/md5-after" || { echo "migration 0073 changed existing data" >&2; exit 1; }
[ "$(q "$M" -c "SELECT count(*) FROM connector_number_claims WHERE release_attempts <> 0")" = "0" ]
q "$M" -c "INSERT INTO connector_number_claims (user_id, site, idempotency_key, e164, country_code, provider, status) VALUES ('$U', 'vox', 'mock-key-unknown', '+97225550749', 'IL', 'twilio', 'unknown')"
if q "$M" -c "INSERT INTO connector_number_claims (user_id, site, idempotency_key, e164, country_code, provider, status) VALUES ('$U', 'vox', 'mock-key-bogus', '+97225550748', 'IL', 'twilio', 'bogus')" 2>/dev/null; then
  echo "migration 0073: the CHECK no longer refuses an unknown status" >&2; exit 1
fi
q "$M" -f drizzle/0073_claims_unknown_release_attempts.sql
q "$M" -c "DELETE FROM connector_number_claims WHERE idempotency_key = 'mock-key-unknown'"
snap > "$TMP/work/md5-rerun"
diff -u "$TMP/work/md5-before" "$TMP/work/md5-rerun" || { echo "a re-run of 0073 changed data" >&2; exit 1; }
echo "ok: migration 0073 on main's schema with a claim in every status: existing columns byte-identical, release_attempts 0, 'unknown' accepted, others refused, re-run no-op"

# ── The fresh database: every migration, then the test ─────────────────
"${CLEAN[@]}" DATABASE_URL="$URL" node scripts/migrate.mjs >/dev/null
# The trial-cleanup route imports lib/email.ts (next-intl's getTranslations).
source scripts/lib/next-intl-stub-tsconfig.sh
write_next_intl_stub_tsconfig
"${CLEAN[@]}" TSX_TSCONFIG_PATH="$NEXT_INTL_STUB_TSCONFIG" NUMBER_ENTITLEMENT_DB_TEST_URL="$URL" \
  npx tsx --import "./$HOOKS" scripts/tests/number-entitlement-db.test.ts
