#!/usr/bin/env bash
# A2b, `callerIsAccountStaff` on the inbound session payload, against a
# THROWAWAY Postgres (127.0.0.1:<free port>, data in the git-ignored .tmp/
# folder), then stops it. scripts/config-bytes-snapshot.ts on ONE seeded
# database (every migration, scripts/fixtures/mission-m2a-seed.sql; the
# phone cases call with caller=+33600000000):
#   (0) optional, MAIN_TREE=<a checkout of main> set: main's snapshot vs this
#       branch's differs by EXACTLY one leaf per inbound case,
#       `callerIsAccountStaff` (false); campaigns, outbound tests and previews
#       byte-identical;
#   (a) the seed (no owner number, no admin env): every inbound 200 serves
#       callerIsAccountStaff=false; campaign / outbound test / preview cases
#       never carry the key;
#   (b) account a's owner number = another number, then = the caller's (in
#       another format): the ONLY changed leaves are account a's PHONE cases'
#       callerIsAccountStaff (→ true); the web / call_me cases (no caller)
#       stay false;
#   (c) owner number cleared, ADMIN_PHONE_NUMBERS="junk,<caller>": the same
#       two leaves vs the seed, true; the junk entry → one console error,
#       without the entry's value;
#   (d) ADMIN_PHONE_NUMBERS = a stranger's number: byte-identical to the seed.
# Never uses DATABASE_URL from your shell; clean env (no provider key).
set -euo pipefail
cd "$(dirname "$0")/.."
source scripts/lib/pg-free-port.sh
pick_free_port
pg_layout() {
  TMP=".tmp/caller-staff-${PORT}"
  DIR="$TMP/pg"
  PGLOG="$TMP/pg.log"
  BASE="postgres://postgres@127.0.0.1:${PORT}"
  URL="$BASE/postgres"
  DIFF="scripts/tests/fixtures/engine-override/payload-diff.mjs"
  rm -rf "$TMP" && mkdir -p "$TMP/work"
}
pg_layout
pg_on_exit 'pg_ctl -D "$DIR" -m fast stop >/dev/null 2>&1 || true; rm -rf "$TMP"'
pg_start_throwaway caller-staff
[ "$(psql -At "$URL" -c 'select inet_server_port()')" = "$PORT" ]
CLEAN=(env -i "${DB_CLOCK_ENV[@]}" PATH="$PATH" HOME="$HOME" LANG=en_US.UTF-8)

q() { psql -X -q -At -v ON_ERROR_STOP=1 "$1" "${@:2}"; }

SNAP="$BASE/snap"
psql -X -q -At "$URL" -c "CREATE DATABASE snap"
"${CLEAN[@]}" DATABASE_URL="$SNAP" node scripts/migrate.mjs >/dev/null
psql -X -q -v ON_ERROR_STOP=1 "$SNAP" -f scripts/fixtures/mission-m2a-seed.sql
A="00000000-0000-0000-0000-00000000000a"
ROOT="$PWD"
snapshot() { # <out file> [env assignments…]
  local out="$1"
  shift
  "${CLEAN[@]}" "$@" SNAP_OUT="$ROOT/$TMP/$out" DATABASE_URL="$SNAP" INTERNAL_SECRET=mock \
    npx tsx scripts/config-bytes-snapshot.ts >/dev/null 2>"$ROOT/$TMP/$out.stderr"
}
INBOUND=("config phone a" "config phone c" "config web a" "config web b" "session phone a" "session phone c" "session web a" "session web b" "session call_me a")
PHONE_A=("config phone a" "session phone a")
T=$'\t'
want() { # <case>… → the sorted "<case>\tcallerIsAccountStaff" lines
  local w=""
  for c in "$@"; do w+="${c}${T}callerIsAccountStaff"$'\n'; done
  printf '%s' "$w" | LC_ALL=C sort
}
expect_diff() { # <label> <before> <after> <case>…
  local label="$1" before="$2" after="$3"
  shift 3
  local expected
  expected="$(want "$@")"
  node "$DIFF" "$TMP/$before" "$TMP/$after" > "$TMP/$after.diff"
  if [ "$(cat "$TMP/$after.diff")" != "$expected" ]; then
    echo "($label) unexpected payload diff (expected vs got):" >&2
    diff -u <(printf '%s\n' "$expected") "$TMP/$after.diff" >&2 || true
    exit 1
  fi
}
values() { # <file> <expected json value> <case>… : each case serves that value
  local file="$1" v="$2"
  shift 2
  node -e '
    const s = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"));
    const want = JSON.parse(process.argv[2]);
    for (const k of process.argv.slice(3)) {
      if (!s[k] || s[k].status !== 200) { console.error(k, "not a 200"); process.exit(1); }
      const body = JSON.parse(s[k].text);
      if (body.callerIsAccountStaff !== want) { console.error(k, "served", body.callerIsAccountStaff); process.exit(1); }
    }
  ' "$TMP/$file" "$v" "$@"
}

# ── (a) The seed ────────────────────────────────────────────────────────
[ "$(q "$SNAP" -c "SELECT count(*) FROM agent_configs WHERE owner_whatsapp <> ''")" = "0" ]
snapshot seed.json
N="$(node -e 'console.log(Object.keys(JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"))).length)' "$TMP/seed.json")"
[ "$N" -gt 0 ] || { echo "empty payload snapshot" >&2; exit 1; }
values seed.json false "${INBOUND[@]}"
node -e '
  const s = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"));
  const inbound = new Set(process.argv.slice(2));
  let n = 0;
  for (const [k, v] of Object.entries(s)) {
    if (inbound.has(k)) continue;
    n++;
    if (v.text.includes("callerIsAccountStaff")) { console.error(k, "carries callerIsAccountStaff"); process.exit(1); }
  }
  if (n < 10) { console.error("too few non-inbound cases", n); process.exit(1); }
' "$TMP/seed.json" "${INBOUND[@]}"
echo "(a) seed: ${#INBOUND[@]} inbound cases serve callerIsAccountStaff=false; the $((N - ${#INBOUND[@]})) campaign / outbound test / preview cases never carry it"

# ── (0) main vs this branch ─────────────────────────────────────────────
if [ -n "${MAIN_TREE:-}" ]; then
  ( cd "$MAIN_TREE" && "${CLEAN[@]}" SNAP_OUT="$ROOT/$TMP/main.json" DATABASE_URL="$SNAP" INTERNAL_SECRET=mock \
      npx tsx scripts/config-bytes-snapshot.ts >/dev/null )
  expect_diff 0 main.json seed.json "${INBOUND[@]}"
  echo "(0) main ($(git -C "$MAIN_TREE" rev-parse --short HEAD)) vs this branch: exactly ${#INBOUND[@]} changed leaves, all 'callerIsAccountStaff' added on the inbound cases; every other case byte-identical (${N} responses)"
else
  echo "(0) skipped: MAIN_TREE not set"
fi

# ── (b) The owner's number ──────────────────────────────────────────────
q "$SNAP" -c "UPDATE agent_configs SET owner_whatsapp = '+15550000001' WHERE user_id = '$A'"
snapshot owner-other.json
values owner-other.json false "${INBOUND[@]}"
q "$SNAP" -c "UPDATE agent_configs SET owner_whatsapp = '+33 6 00 00 00 00' WHERE user_id = '$A'"
snapshot owner-caller.json
# The stored number itself is served (ownerWhatsapp on account a's inbound
# payloads, session.account.ownerWhatsapp on every session-config payload of
# account a: unchanged behaviour): those leaves are set aside, every other
# changed leaf must be a callerIsAccountStaff of a phone a case.
node "$DIFF" "$TMP/owner-other.json" "$TMP/owner-caller.json" > "$TMP/owner-caller.json.all"
OWNER_LEAF_RE='	(.*\.)?ownerWhatsapp$'
grep -Ev "$OWNER_LEAF_RE" "$TMP/owner-caller.json.all" > "$TMP/owner-caller.json.diff" || true
if [ "$(cat "$TMP/owner-caller.json.diff")" != "$(want "${PHONE_A[@]}")" ]; then
  echo "(b) unexpected payload diff (expected vs got):" >&2
  diff -u <(want "${PHONE_A[@]}") "$TMP/owner-caller.json.diff" >&2 || true
  exit 1
fi
values owner-caller.json true "${PHONE_A[@]}"
values owner-caller.json false "config phone c" "config web a" "session web a" "session call_me a" "session phone c"
echo "(b) owner number = the caller's (other format): besides the served ownerWhatsapp ($(grep -cE "$OWNER_LEAF_RE" "$TMP/owner-caller.json.all") leaves), only ${PHONE_A[*]} change, callerIsAccountStaff → true; web / call_me (no caller) stay false"

# ── (c) An admin number from ADMIN_PHONE_NUMBERS ────────────────────────
q "$SNAP" -c "UPDATE agent_configs SET owner_whatsapp = '' WHERE user_id = '$A'"
snapshot admin.json "ADMIN_PHONE_NUMBERS=junk-entry,+33600000000"
expect_diff c seed.json admin.json "${PHONE_A[@]}"
values admin.json true "${PHONE_A[@]}"
[ "$(grep -c 'ADMIN_PHONE_NUMBERS: 1 invalid entry ignored' "$TMP/admin.json.stderr")" = "1" ] || { echo "(c) expected ONE invalid-entry error:" >&2; cat "$TMP/admin.json.stderr" >&2; exit 1; }
if grep -q 'junk-entry' "$TMP/admin.json.stderr"; then echo "(c) the invalid entry's value reached the log" >&2; exit 1; fi
echo "(c) ADMIN_PHONE_NUMBERS=<junk>,<caller>: the same two leaves → true; the junk entry ignored with one console error (no value)"

# ── (d) A stranger in ADMIN_PHONE_NUMBERS ───────────────────────────────
snapshot stranger.json "ADMIN_PHONE_NUMBERS=+15550000002"
cmp -s "$TMP/seed.json" "$TMP/stranger.json" || { echo "(d) a stranger's admin number changed a payload:" >&2; node "$DIFF" "$TMP/seed.json" "$TMP/stranger.json" >&2; exit 1; }
echo "(d) ADMIN_PHONE_NUMBERS=<stranger>: ${N} responses byte-identical to the seed"
