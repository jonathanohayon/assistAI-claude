#!/usr/bin/env bash
# M5: the receptionist serves its STORED voice behind RECEPTION_STORED_VOICE
# (lib/voice/reception-stored-voice.ts), against a THROWAWAY Postgres
# (127.0.0.1:<free port>, data in the git-ignored .tmp/ folder), then stops it:
#   1. scripts/tests/reception-stored-voice-db.test.ts: throw-injection through
#      the real buildInboundConfig (today's payload + ONE admin event); the
#      picker, the dry run and the OPENER serve the call's voice; VOX_ENGINE_CHOICE
#      cannot beat the product override for the receptionist;
#   2. payload SNAPSHOTS (scripts/reception-stored-voice-snapshot.ts on fresh
#      databases seeded with scripts/fixtures/reception-stored-voice-seed.sql;
#      "main" = a throwaway `git worktree` of the PINNED pre-change commit
#      BASE_SHA, removed on exit; never a moving ref), compared STRUCTURALLY
#      (scripts/tests/fixtures/reception-stored-voice/compare.mjs), the
#      comparison first shown to detect a planted one-leaf change:
#      (a) switch OFF: byte-identical to main, every case;
#      (b) switch ON: per case, the changed leaves EQUAL
#          scripts/tests/fixtures/reception-stored-voice/expected-on.json
#          (a non-warm style: its words + its pace stop (voice v2); a drifted
#          voice id; a connector WITHOUT its own voice = the account's; the
#          OPENER: a non-warm account's styled audio, the drifted voice);
#          NULL / warm in sync / unreadable / the language fallback: unchanged,
#          their opener included (the SAME neutral key and cached audio as main).
# Never uses DATABASE_URL from your shell; clean env (no provider key); TZ=UTC.
set -euo pipefail
cd "$(dirname "$0")/.."
source scripts/lib/pg-free-port.sh
pick_free_port
pg_layout() {
  TMP=".tmp/reception-stored-voice-${PORT}"
  DIR="$TMP/pg"
  BASE="postgres://postgres@127.0.0.1:${PORT}"
  URL="$BASE/postgres"
  CMP="scripts/tests/fixtures/reception-stored-voice/compare.mjs"
  EXPECTED="scripts/tests/fixtures/reception-stored-voice/expected-on.json"
  MAIN_WT="$TMP/main"
  rm -rf "$TMP" && mkdir -p "$TMP"
}
pg_layout
pg_on_exit 'pg_ctl -D "$DIR" -m fast stop >/dev/null 2>&1 || true; git worktree remove --force "$MAIN_WT" >/dev/null 2>&1 || true; git worktree prune >/dev/null 2>&1 || true; rm -rf "$TMP"'
pg_start_throwaway reception-stored-voice
[ "$(psql -At "$URL" -c 'select inet_server_port()')" = "$PORT" ]
# CLIENT_AGENT=all: the connector case routes (accounts without a connector row stay on the legacy route).
CLEAN=(env -i "${DB_CLOCK_ENV[@]}" PATH="$PATH" HOME="$HOME" LANG=en_US.UTF-8 TZ=UTC CLIENT_AGENT=all)

fresh_db() {
  psql -X -q -At "$URL" -c "CREATE DATABASE $1"
  "${CLEAN[@]}" DATABASE_URL="$BASE/$1" node scripts/migrate.mjs >/dev/null
  psql -X -q -v ON_ERROR_STOP=1 "$BASE/$1" -f scripts/fixtures/reception-stored-voice-seed.sql
}
# The opener cache rows every snapshot opener case hits (branch tree; never a render).
seed_openers() { "${CLEAN[@]}" DATABASE_URL="$BASE/$1" npx tsx scripts/reception-stored-voice-opener-seed.ts; }

# ── 1. The DB test ─────────────────────────────────────────────────────────
fresh_db dbtest
"${CLEAN[@]}" INTERNAL_SECRET=mock RECEPTION_STORED_VOICE_DB_TEST_URL="$BASE/dbtest" npx tsx scripts/tests/reception-stored-voice-db.test.ts

# ── 2. Payload snapshots, pinned main vs branch off / on ───────────────────
# The main M5 merged onto (68e2250: #618 the OpenAI-only opener, #614, #616, #615, #610 live)
BASE_SHA="68e2250df307f5b635732b3c2445cefc1f953f21"
MAIN_SHA="$(git rev-parse --verify "${BASE_SHA}^{commit}")"
git worktree add --detach "$MAIN_WT" "$MAIN_SHA" >/dev/null 2>&1
ln -s "$PWD/node_modules" "$MAIN_WT/node_modules"
cp scripts/reception-stored-voice-snapshot.ts "$MAIN_WT/scripts/"
snap() { # <db> <out> <tree> [switch value]
  fresh_db "$1"
  seed_openers "$1"
  (cd "$3" && "${CLEAN[@]}" SNAP_OUT="$OLDPWD/$TMP/$2" DATABASE_URL="$BASE/$1" INTERNAL_SECRET=mock ${4:+RECEPTION_STORED_VOICE=$4} npx tsx scripts/reception-stored-voice-snapshot.ts >/dev/null)
}
snap snapmain main.json "$MAIN_WT"
snap snapoff off.json "$PWD"
snap snapon on.json "$PWD" on
echo "main ${MAIN_SHA:0:8} vs the branch working tree"
node "$CMP" selfcheck "$TMP/main.json"
node "$CMP" identical "$TMP/main.json" "$TMP/off.json"
node "$CMP" leaves "$TMP/main.json" "$TMP/on.json" "$EXPECTED"
echo "RECEPTION-STORED-VOICE DB SUITE PASSED"
