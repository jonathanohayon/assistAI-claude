#!/usr/bin/env bash
# F4, the account's display time zone (vox; users.time_zone, NO migration),
# against a THROWAWAY Postgres (127.0.0.1:<free port>, data in the git-ignored
# .tmp/ folder), then stops it:
#   1. scripts/tests/display-timezone-db.test.ts: the sign-up's password step
#      stores the zone on a vox account only (invalid → NULL, never a
#      refusal); GET / PATCH /api/account/time-zone (vox only; reception /
#      leads → 403 time_zone_not_editable, nothing written; only that column
#      moves; another account untouched); the fourth case (a save omitting it
#      keeps it);
#   2. worker payloads, scripts/config-bytes-snapshot.ts on ONE seeded
#      database:
#      (vox) account a made a VOX account: NULL vs Asia/Jerusalem → every
#            response byte-identical, no timeZone key; America/New_York →
#            ONLY its inbound cases change, on ONE leaf: timeZone;
#      (reception) the same account on reception with America/New_York →
#            ONLY its inbound cases change, on ONE leaf: timeZone (G2, as on
#            main); back to NULL → byte-identical.
# Never uses DATABASE_URL from your shell; clean env (no provider key).
set -euo pipefail
cd "$(dirname "$0")/.."
source scripts/lib/pg-free-port.sh
pick_free_port
pg_layout() {
  TMP=".tmp/display-timezone-${PORT}"
  DIR="$TMP/pg"
  PGLOG="$TMP/pg.log"
  BASE="postgres://postgres@127.0.0.1:${PORT}"
  URL="$BASE/postgres"
  DIFF="scripts/tests/fixtures/engine-override/payload-diff.mjs"
  rm -rf "$TMP" && mkdir -p "$TMP/work"
}
pg_layout
pg_on_exit 'pg_ctl -D "$DIR" -m fast stop >/dev/null 2>&1 || true; rm -rf "$TMP"'
pg_start_throwaway display-timezone
[ "$(psql -At "$URL" -c 'select inet_server_port()')" = "$PORT" ]
CLEAN=(env -i "${DB_CLOCK_ENV[@]}" PATH="$PATH" HOME="$HOME" LANG=en_US.UTF-8)

q() { psql -X -q -At -v ON_ERROR_STOP=1 "$1" "${@:2}"; }

# ── 1. Sign-up, GET / PATCH, the fourth case ────────────────────────────
"${CLEAN[@]}" DATABASE_URL="$URL" node scripts/migrate.mjs >/dev/null
"${CLEAN[@]}" DISPLAY_TZ_DB_TEST_URL="$URL" \
  npx tsx --import "./scripts/tests/fixtures/display-timezone/hooks.mjs" scripts/tests/display-timezone-db.test.ts

# ── 2. Worker payloads: a stored zone moves the timeZone leaf only ──────
SNAP="$BASE/snap"
psql -X -q -At "$URL" -c "CREATE DATABASE snap"
"${CLEAN[@]}" DATABASE_URL="$SNAP" node scripts/migrate.mjs >/dev/null
psql -X -q -v ON_ERROR_STOP=1 "$SNAP" -f scripts/fixtures/mission-m2a-seed.sql
A="00000000-0000-0000-0000-00000000000a"
snapshot() {
  "${CLEAN[@]}" SNAP_OUT="$PWD/$TMP/$1" DATABASE_URL="$SNAP" INTERNAL_SECRET=mock npx tsx scripts/config-bytes-snapshot.ts >/dev/null
}
[ "$(q "$SNAP" -c 'SELECT count(*) FROM users WHERE time_zone IS NOT NULL')" = "0" ]
[ "$(q "$SNAP" -c "SELECT site FROM users WHERE id = '$A'")" = "reception" ]
snapshot rec-null.json
N="$(node -e 'console.log(Object.keys(JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"))).length)' "$TMP/rec-null.json")"
[ "$N" -gt 0 ] || { echo "empty payload snapshot" >&2; exit 1; }
grep -q '"timeZone' "$TMP/rec-null.json" && { echo "timeZone served while every account is NULL" >&2; exit 1; }

# Account a's inbound cases, each on ONE leaf: timeZone.
T=$'\t'
WANT=""
for c in "config phone a" "config web a" "session call_me a" "session phone a" "session web a"; do
  WANT+="${c}${T}timeZone"$'\n'
done
WANT="$(printf '%s' "$WANT" | LC_ALL=C sort)"

# (vox) account a made a VOX account: Israel = NULL to the byte; New York served.
q "$SNAP" -c "UPDATE users SET site = 'vox', time_zone = NULL WHERE id = '$A'"
snapshot vox-null.json
q "$SNAP" -c "UPDATE users SET time_zone = 'Asia/Jerusalem' WHERE id = '$A'"
snapshot vox-il.json
cmp -s "$TMP/vox-null.json" "$TMP/vox-il.json" || { echo "(vox) an account in Israel changed payload:" >&2; node "$DIFF" "$TMP/vox-null.json" "$TMP/vox-il.json" >&2; exit 1; }
grep -q '"timeZone' "$TMP/vox-il.json" && { echo "(vox) timeZone served for an account in Israel" >&2; exit 1; }
echo "(vox) NULL vs Asia/Jerusalem: ${N} responses byte-identical, no 'timeZone' key"
q "$SNAP" -c "UPDATE users SET time_zone = 'America/New_York' WHERE id = '$A'"
snapshot vox-ny.json
node "$DIFF" "$TMP/vox-null.json" "$TMP/vox-ny.json" > "$TMP/vox-ny.diff"
if [ "$(cat "$TMP/vox-ny.diff")" != "$WANT" ]; then
  echo "(vox) unexpected payload diff (expected vs got):" >&2
  diff -u <(printf '%s\n' "$WANT") "$TMP/vox-ny.diff" >&2 || true
  exit 1
fi
echo "(vox) America/New_York: only 'timeZone' changes, on account a's inbound cases"

# (reception) G2 unchanged: account a back on reception, the same zone → ONLY
# account a's inbound cases change, on ONE leaf: timeZone ("America/New_York").
q "$SNAP" -c "UPDATE users SET site = 'reception', time_zone = 'America/New_York' WHERE id = '$A'"
snapshot rec-ny.json
node "$DIFF" "$TMP/rec-null.json" "$TMP/rec-ny.json" > "$TMP/rec-ny.diff"
if [ "$(cat "$TMP/rec-ny.diff")" != "$WANT" ]; then
  echo "(reception) unexpected payload diff (expected vs got):" >&2
  diff -u <(printf '%s\n' "$WANT") "$TMP/rec-ny.diff" >&2 || true
  exit 1
fi
node -e '
  const s = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"));
  for (const k of ["config phone a", "config web a", "session call_me a", "session phone a", "session web a"]) {
    const v = JSON.parse(s[k].text).timeZone;
    if (v !== "America/New_York") { console.error(k, "served", v); process.exit(1); }
  }
' "$TMP/rec-ny.json"
echo "(reception) account a (site reception) = America/New_York: $(grep -c . "$TMP/rec-ny.diff") changed leaves, all 'timeZone' (\"America/New_York\") on account a's inbound cases, as on main (G2)"

q "$SNAP" -c "UPDATE users SET time_zone = NULL WHERE id = '$A'"
snapshot rec-null-again.json
cmp -s "$TMP/rec-null.json" "$TMP/rec-null-again.json" || { echo "NULL again differs:" >&2; node "$DIFF" "$TMP/rec-null.json" "$TMP/rec-null-again.json" >&2; exit 1; }
echo "(reception) back to NULL: ${N} responses byte-identical to before"
