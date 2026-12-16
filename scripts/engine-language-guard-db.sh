#!/usr/bin/env bash
# ENGINE × LANGUAGE guard (VP rule) against a THROWAWAY Postgres
# (127.0.0.1:<free port>, data in the git-ignored .tmp/ folder), then stops it:
#   1. scripts/tests/engine-language-guard-db.test.ts: the call path (the
#      fallback engine + its voice through the real handler, the worker
#      oracle, ONE deduplicated alert; sales: an OpenAI fallback model or
#      today's bytes; fail-open), the save-time codes through the real routes
#      (tenant + admin, the 4 gate cases each), wouldFallBack on the
#      catalogue route (computed, nothing written), the admin banner;
#   2. worker payloads, scripts/config-bytes-snapshot.ts on ONE seeded
#      database (scripts/fixtures/mission-m2a-seed.sql, every migration):
#      (b) the language table ABSENT vs a stored table where every engine
#          speaks fr / en / he → every case byte-identical (the guard never
#          moves a call whose engine speaks the language: a permanent
#          invariant);
#      (c) a stored table where Grok speaks no French → ONLY account a's
#          inbound cases (a = Grok + fr) change, on the pinned leaves (the
#          engine; the voice follows by the equivalence table; served on
#          OpenAI, the model leaves: today's value → the latest offered); a's
#          prompt PREVIEW follows its calls (the rule's list only: the preview
#          names the SERVED engine's languages, lib/agent/inbound-served-engine.ts),
#          and its admin text then EQUALS its calls' instructions; every other
#          case, every campaign / outbound test and b's preview don't move.
# Never uses DATABASE_URL from your shell; clean env (no provider key).
set -euo pipefail
cd "$(dirname "$0")/.."
source scripts/lib/pg-free-port.sh
pick_free_port
pg_layout() {
  TMP=".tmp/engine-language-guard-${PORT}"
  DIR="$TMP/pg"
  PGLOG="$TMP/pg.log"
  BASE="postgres://postgres@127.0.0.1:${PORT}"
  URL="$BASE/postgres"
  HOOKS="scripts/tests/fixtures/campaigns-plan-gate/hooks.mjs"
  DIFF="scripts/tests/fixtures/engine-override/payload-diff.mjs"
  rm -rf "$TMP" && mkdir -p "$TMP/work"
}
pg_layout
pg_on_exit 'pg_ctl -D "$DIR" -m fast stop >/dev/null 2>&1 || true; rm -rf "$TMP"'
pg_start_throwaway engine-language-guard
[ "$(psql -At "$URL" -c 'select inet_server_port()')" = "$PORT" ]
CLEAN=(env -i "${DB_CLOCK_ENV[@]}" PATH="$PATH" HOME="$HOME" LANG=en_US.UTF-8)

# ── 1. The DB test ─────────────────────────────────────────────────────────
"${CLEAN[@]}" DATABASE_URL="$URL" node scripts/migrate.mjs >/dev/null
psql -X -q -v ON_ERROR_STOP=1 "$URL" -f scripts/fixtures/mission-m2a-seed.sql
"${CLEAN[@]}" ENGINE_LANGUAGE_DB_TEST_URL="$URL" npx tsx --import "./$HOOKS" scripts/tests/engine-language-guard-db.test.ts

# ── 2. Worker payloads ─────────────────────────────────────────────────────
SNAP="$BASE/snap"
psql -X -q -At "$URL" -c "CREATE DATABASE snap"
"${CLEAN[@]}" DATABASE_URL="$SNAP" node scripts/migrate.mjs >/dev/null
psql -X -q -v ON_ERROR_STOP=1 "$SNAP" -f scripts/fixtures/mission-m2a-seed.sql
sq() { psql -X -q -At -v ON_ERROR_STOP=1 "$SNAP" "$@"; }
snapshot() { "${CLEAN[@]}" SNAP_OUT="$PWD/$TMP/$1" DATABASE_URL="$SNAP" INTERNAL_SECRET=mock npx tsx scripts/config-bytes-snapshot.ts >/dev/null; }
md5of() { md5 -q "$1" 2>/dev/null || md5sum "$1" | cut -d' ' -f1; }
set_table() {
  sq -v v="$1" <<< "INSERT INTO app_settings (key, value) VALUES ('engine_languages_v1', :'v') ON CONFLICT (key) DO UPDATE SET value = excluded.value"
}
reset() { sq -c "DELETE FROM app_settings WHERE key IN ('engine_languages_v1', 'admin_alert_ledger')"; }

reset
snapshot absent.json
N="$(node -e 'console.log(Object.keys(JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"))).length)' "$TMP/absent.json")"
[ "$N" -gt 0 ] || { echo "empty payload snapshot" >&2; exit 1; }
set_table '{"openai":{"*":["fr","en","he"]},"gemini":{"*":["fr","en","he"]},"xai":{"*":["fr","en","he"]}}'
snapshot all-speak.json
# Voice v2: the prompt's language rule names the SERVED engine's languages from the table, so the
# Grok-served account a (fr) now lists hébreu too: its `instructions` leaves, the rule's list only
# (checked by rule-lists.mjs), and a's prompt preview the same; every other byte identical.
T=$'\t'
A_CASES=("config phone a" "config web a" "session call_me a" "session phone a" "session web a")
RULE_LIST="scripts/tests/fixtures/engine-override/rule-lists.mjs"
CALL_LISTS=""
for c in "${A_CASES[@]}"; do CALL_LISTS+="${c}${T}français, anglais → français, anglais, hébreu"$'\n'; done
CALL_LISTS="$(printf '%s' "$CALL_LISTS" | LC_ALL=C sort)"
# (b) also moves the admin prompt PREVIEW of a (it computes the rule on the engine a's call is
# served, the same resolver, with the same table): its admin.instructions, the same list change.
BWANT=""
for c in "${A_CASES[@]}"; do BWANT+="${c}${T}instructions"$'\n'; done
BWANT+="preview inbound a${T}admin.instructions"$'\n'
BWANT="$(printf '%s' "$BWANT" | LC_ALL=C sort)"
BLISTS="$(printf '%s\n%s' "$CALL_LISTS" "preview inbound a${T}admin.instructions: français, anglais → français, anglais, hébreu" | LC_ALL=C sort)"
if [ "$(node "$DIFF" "$TMP/absent.json" "$TMP/all-speak.json")" != "$BWANT" ] || [ "$(node "$RULE_LIST" "$TMP/absent.json" "$TMP/all-speak.json")" != "$BLISTS" ]; then
  echo "(b) payloads, default table vs every engine speaking every language: unexpected diff:" >&2
  node "$DIFF" "$TMP/absent.json" "$TMP/all-speak.json" >&2
  node "$RULE_LIST" "$TMP/absent.json" "$TMP/all-speak.json" >&2 || true
  exit 1
fi
echo "(b) worker payloads: ${N} responses, default table vs every engine speaking fr/en/he: identical but the Grok-served account's rule list (+ hébreu), as pinned"

reset
set_table '{"openai":{"*":["fr","en","he"]},"gemini":{"*":["fr","en"]},"xai":{"*":["en"]}}'
snapshot c-xai-no-fr.json
node "$DIFF" "$TMP/absent.json" "$TMP/c-xai-no-fr.json" > "$TMP/c.diff"
WANT=""
# The fallback is SERVED ON OpenAI with the default model: its model leaves move too, from today's
# value (the legacy column default) to the latest offered (VP 2026-12-08); checked below by value.
# Voice v2: + the `instructions` leaf, the rule's list only: Grok's languages → OpenAI's (checked below).
for c in "config phone a" "config web a" "session call_me a" "session phone a" "session web a"; do
  WANT+="${c}${T}realtimeProvider"$'\n'"${c}${T}voiceConfig.engine"$'\n'"${c}${T}model"$'\n'"${c}${T}voiceConfig.advanced.model"$'\n'"${c}${T}instructions"$'\n'
done
# The preview follows the call (VP: a preview naming other languages than the call is a lie): a's
# admin.instructions, the rule's list only (checked below). Before: it stayed on the stored engine.
WANT+="preview inbound a${T}admin.instructions"$'\n'
WANT="$(printf '%s' "$WANT" | LC_ALL=C sort)"
# The calls of a AND a's prompt preview move to OpenAI's list (the served engine's).
CLISTS="$(printf '%s\n%s' "$CALL_LISTS" "preview inbound a${T}admin.instructions: français, anglais → français, anglais, hébreu" | LC_ALL=C sort)"
if [ "$(node "$RULE_LIST" "$TMP/absent.json" "$TMP/c-xai-no-fr.json")" != "$CLISTS" ]; then
  echo "(c) Grok without French: the rule's list must move Grok's → OpenAI's on account a's calls and a's preview only:" >&2
  node "$RULE_LIST" "$TMP/absent.json" "$TMP/c-xai-no-fr.json" >&2 || true
  exit 1
fi
if [ "$(cat "$TMP/c.diff")" != "$WANT" ]; then
  echo "(c) Grok without French: unexpected payload diff (expected vs got):" >&2
  diff -u <(printf '%s\n' "$WANT") "$TMP/c.diff" >&2 || true
  exit 1
fi
MODELS="$("${CLEAN[@]}" npx tsx scripts/tests/fixtures/openai-latest-model/models.ts)"
node -e '
  const [today, latest] = process.argv[3].split("\n");
  const s = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8"));
  const before = JSON.parse(require("fs").readFileSync(process.argv[2], "utf8"));
  for (const k of ["config phone a", "config web a", "session call_me a", "session phone a", "session web a"]) {
    const p = JSON.parse(s[k].text);
    const b = JSON.parse(before[k].text);
    if (p.realtimeProvider !== "openai") { console.error(k, "not on the fallback engine"); process.exit(1); }
    if (b.model !== today || b.voiceConfig.advanced.model !== today) { console.error(k, "Grok-served today: not today\u0027s model", b.model); process.exit(1); }
    if (p.model !== latest || p.voiceConfig.advanced.model !== latest) { console.error(k, "OpenAI-served fallback: not the latest", p.model); process.exit(1); }
  }' "$TMP/c-xai-no-fr.json" "$TMP/absent.json" "$MODELS"
# preview text == call text for account a, on both tables (default: Grok speaks French; Grok
# without French: the guard's fallback). The language rule's list (« seulement vers : … ») of a's
# preview admin text IS its calls' on both; the WHOLE texts are equal on the fallback table exactly
# when they are on the default one (anything else in the preview is out of this change's scope).
# Presence control: on main's code the fallback table splits the lists (Grok's vs OpenAI's).
node -e '
  const fs = require("fs");
  const LIST_RE = /seulement vers : ([^.]+)\./;
  const [base, fb] = process.argv.slice(1).map((f) => JSON.parse(fs.readFileSync(f, "utf8")));
  const preview = (s) => JSON.parse(s["preview inbound a"].text).admin.instructions;
  for (const k of ["config phone a", "config web a", "session call_me a", "session phone a", "session web a"]) {
    const eq = [base, fb].map((s) => {
      const call = JSON.parse(s[k].text).instructions;
      const lp = LIST_RE.exec(preview(s))?.[1], lc = LIST_RE.exec(call)?.[1];
      if (!lp || lp !== lc) { console.error(k, "preview list", lp, "!= call list", lc); process.exit(1); }
      return call === preview(s);
    });
    if (eq[0] !== eq[1]) { console.error(k, "whole text: preview == call", eq[0], "on the default table but", eq[1], "on the fallback"); process.exit(1); }
    console.log(`${k}: preview list == call list on both tables; whole text equal: ${eq[1]}`);
  }' "$TMP/absent.json" "$TMP/c-xai-no-fr.json"
echo "(c) Grok without French: $(grep -c . "$TMP/c.diff") changed leaves, as pinned (account a: Grok → OpenAI, the voice by the equivalence table); every other case unchanged (md5 $(md5of "$TMP/c-xai-no-fr.json"))"
reset
