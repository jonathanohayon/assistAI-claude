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
#          OpenAI, the model leaves: today's value → the latest offered); every other
#          case, every campaign / outbound test and the previews don't move.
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
if ! cmp -s "$TMP/absent.json" "$TMP/all-speak.json"; then
  echo "(b) payloads differ between the default table and a table where every engine speaks every language:" >&2
  node "$DIFF" "$TMP/absent.json" "$TMP/all-speak.json" >&2
  exit 1
fi
echo "(b) worker payloads: ${N} responses byte-identical, default table vs every engine speaking fr/en/he (md5 $(md5of "$TMP/absent.json") / $(md5of "$TMP/all-speak.json"))"

T=$'\t'
reset
set_table '{"openai":{"*":["fr","en","he"]},"gemini":{"*":["fr","en"]},"xai":{"*":["en"]}}'
snapshot c-xai-no-fr.json
node "$DIFF" "$TMP/absent.json" "$TMP/c-xai-no-fr.json" > "$TMP/c.diff"
WANT=""
# The fallback is SERVED ON OpenAI with the default model: its model leaves move too, from today's
# value (the legacy column default) to the latest offered (VP 2026-12-08); checked below by value.
for c in "config phone a" "config web a" "session call_me a" "session phone a" "session web a"; do
  WANT+="${c}${T}realtimeProvider"$'\n'"${c}${T}voiceConfig.engine"$'\n'"${c}${T}model"$'\n'"${c}${T}voiceConfig.advanced.model"$'\n'
done
WANT="$(printf '%s' "$WANT" | LC_ALL=C sort)"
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
echo "(c) Grok without French: $(grep -c . "$TMP/c.diff") changed leaves, as pinned (account a: Grok → OpenAI, the voice by the equivalence table); every other case unchanged (md5 $(md5of "$TMP/c-xai-no-fr.json"))"
reset
