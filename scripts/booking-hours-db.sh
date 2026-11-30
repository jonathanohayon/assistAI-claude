#!/usr/bin/env bash
# G1 (BOOKING_HOURS) against a THROWAWAY Postgres (127.0.0.1:<free port>,
# data in the git-ignored .tmp/ folder), then stops it:
#   1. scripts/tests/booking-hours-db.test.ts: the real account read of the
#      hours gate on the mock seed;
#   2. worker payloads, scripts/config-bytes-snapshot.ts on ONE seeded
#      database (scripts/fixtures/mission-m2a-seed.sql, every migration):
#      (a) BOOKING_HOURS unset vs "admin" with no admin account → every case
#          byte-identical;
#      (b) "on" → ONLY account a's inbound cases change (a has one place), on
#          ONE leaf: calendarPlaces added; b (no place) and c (empty list),
#          campaigns, outbound tests and the previews don't move;
#      (c) account a made admin + "admin" → exactly the same bytes as (b).
#      The added calendarPlaces of (b) is printed (the G1c diff).
# Never uses DATABASE_URL from your shell; clean env (no provider key).
set -euo pipefail
cd "$(dirname "$0")/.."
source scripts/lib/pg-free-port.sh
pick_free_port
pg_layout() {
  TMP=".tmp/booking-hours-${PORT}"
  DIR="$TMP/pg"
  PGLOG="$TMP/pg.log"
  BASE="postgres://postgres@127.0.0.1:${PORT}"
  URL="$BASE/postgres"
  DIFF="scripts/tests/fixtures/engine-override/payload-diff.mjs"
  rm -rf "$TMP" && mkdir -p "$TMP/work"
}
pg_layout
pg_on_exit 'pg_ctl -D "$DIR" -m fast stop >/dev/null 2>&1 || true; rm -rf "$TMP"'
pg_start_throwaway booking-hours
[ "$(psql -At "$URL" -c 'select inet_server_port()')" = "$PORT" ]
CLEAN=(env -i "${DB_CLOCK_ENV[@]}" PATH="$PATH" HOME="$HOME" LANG=en_US.UTF-8)

# ── 1. The DB test ─────────────────────────────────────────────────────────
"${CLEAN[@]}" DATABASE_URL="$URL" node scripts/migrate.mjs >/dev/null
psql -X -q -v ON_ERROR_STOP=1 "$URL" -f scripts/fixtures/mission-m2a-seed.sql
"${CLEAN[@]}" BOOKING_HOURS_DB_TEST_URL="$URL" npx tsx scripts/tests/booking-hours-db.test.ts

# ── 2. Worker payloads ─────────────────────────────────────────────────────
SNAP="$BASE/snap"
psql -X -q -At "$URL" -c "CREATE DATABASE snap"
"${CLEAN[@]}" DATABASE_URL="$SNAP" node scripts/migrate.mjs >/dev/null
psql -X -q -v ON_ERROR_STOP=1 "$SNAP" -f scripts/fixtures/mission-m2a-seed.sql
sq() { psql -X -q -At -v ON_ERROR_STOP=1 "$SNAP" "$@"; }
# snapshot <file> [BOOKING_HOURS value] (none = empty = off)
snapshot() {
  "${CLEAN[@]}" BOOKING_HOURS="${2:-}" SNAP_OUT="$PWD/$TMP/$1" DATABASE_URL="$SNAP" INTERNAL_SECRET=mock npx tsx scripts/config-bytes-snapshot.ts >/dev/null
}
md5of() { md5 -q "$1" 2>/dev/null || md5sum "$1" | cut -d' ' -f1; }
[ "$(sq -c "select count(*) from users where role = 'admin'")" = "0" ] || { echo "the seed has an admin account" >&2; exit 1; }

snapshot off.json
N="$(node -e 'console.log(Object.keys(JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"))).length)' "$TMP/off.json")"
[ "$N" -gt 0 ] || { echo "empty payload snapshot" >&2; exit 1; }
snapshot admin-noadmin.json admin
if ! cmp -s "$TMP/off.json" "$TMP/admin-noadmin.json"; then
  echo "(a) payloads differ between BOOKING_HOURS unset and admin (no admin account):" >&2
  node "$DIFF" "$TMP/off.json" "$TMP/admin-noadmin.json" >&2
  exit 1
fi
echo "(a) worker payloads: ${N} responses byte-identical, BOOKING_HOURS unset vs admin with no admin account (md5 $(md5of "$TMP/off.json"))"

T=$'\t'
snapshot on.json on
node "$DIFF" "$TMP/off.json" "$TMP/on.json" > "$TMP/on.diff"
WANT=""
for c in "config phone a" "config web a" "session call_me a" "session phone a" "session web a"; do
  WANT+="${c}${T}calendarPlaces"$'\n'
done
WANT="$(printf '%s' "$WANT" | LC_ALL=C sort)"
if [ "$(cat "$TMP/on.diff")" != "$WANT" ]; then
  echo "(b) BOOKING_HOURS=on: unexpected payload diff (expected vs got):" >&2
  diff -u <(printf '%s\n' "$WANT") "$TMP/on.diff" >&2 || true
  exit 1
fi
echo "(b) BOOKING_HOURS=on: $(grep -c . "$TMP/on.diff") changed leaves, all 'calendarPlaces' added on account a's inbound cases; b, c, campaigns, outbound tests, previews unchanged"
node -e '
  const fs = require("fs");
  const off = JSON.parse(fs.readFileSync(process.argv[1], "utf8"));
  const on = JSON.parse(fs.readFileSync(process.argv[2], "utf8"));
  const k = "session phone a";
  const before = JSON.parse(off[k].text), after = JSON.parse(on[k].text);
  if ("calendarPlaces" in before) { console.error("calendarPlaces present when off"); process.exit(1); }
  // The stored hours (jsonb orders keys its own way), served mon..sun, 3 fields each.
  const h = after.business.centres[0].hours, days = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"];
  const want = [{ id: "c1", name: "Centre A", hours: Object.fromEntries(days.map((d) => [d, { open: h[d].open, openTime: h[d].openTime, closeTime: h[d].closeTime }])) }];
  if (JSON.stringify(after.calendarPlaces) !== JSON.stringify(want)) { console.error("unexpected calendarPlaces", JSON.stringify(after.calendarPlaces)); process.exit(1); }
  if (/address|rue Mock|example\.test/.test(JSON.stringify(after.calendarPlaces))) { console.error("address / e-mail leaked"); process.exit(1); }
  const keys = Object.keys(after);
  console.log("G1c diff (" + k + "): calendarPlaces before = " + JSON.stringify(before.calendarPlaces) + " ; after = " + JSON.stringify(after.calendarPlaces));
  console.log("  served after key: " + keys[keys.indexOf("calendarPlaces") - 1] + ", before key: " + keys[keys.indexOf("calendarPlaces") + 1]);
' "$TMP/off.json" "$TMP/on.json"

sq -c "update users set role = 'admin' where id = '00000000-0000-0000-0000-00000000000a'"
sq -c "DELETE FROM app_settings WHERE key = 'admin_alert_ledger'"
snapshot admin-a.json admin
if ! cmp -s "$TMP/on.json" "$TMP/admin-a.json"; then
  echo "(c) account a admin + BOOKING_HOURS=admin differs from (b):" >&2
  node "$DIFF" "$TMP/on.json" "$TMP/admin-a.json" >&2
  exit 1
fi
echo "(c) account a admin + BOOKING_HOURS=admin: byte-identical to (b) (md5 $(md5of "$TMP/admin-a.json"))"

# (d) accounts with NO place (b: no centres key; c: an EMPTY centres list):
# the raw payload text never holds "calendarPlaces" (absent, never []),
# under every BOOKING_HOURS value; also b and c made admin under "admin".
sq -c "update users set role = 'admin' where id in ('00000000-0000-0000-0000-00000000000b', '00000000-0000-0000-0000-00000000000c')"
sq -c "DELETE FROM app_settings WHERE key = 'admin_alert_ledger'"
snapshot admin-bc.json admin
node -e '
  const fs = require("fs");
  let n = 0;
  for (const f of process.argv.slice(1)) {
    const s = JSON.parse(fs.readFileSync(f, "utf8"));
    for (const [k, v] of Object.entries(s)) {
      if (!/ (b|c)$/.test(k)) continue;
      n++;
      if (v.text.includes("calendarPlaces")) { console.error(f, k, "holds calendarPlaces"); process.exit(1); }
    }
  }
  if (n < 16) { console.error("too few b / c cases checked:", n); process.exit(1); }
  console.log("(d) accounts b (no centres key) and c (empty centres list): " + n + " raw payloads without \"calendarPlaces\" across unset / admin / on / admin with b,c admin");
' "$TMP/off.json" "$TMP/admin-noadmin.json" "$TMP/on.json" "$TMP/admin-bc.json"
