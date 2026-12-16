#!/usr/bin/env bash
# OpenAI's default model = the supplier's LATEST offered model
# (lib/openai-latest-model.ts) against a THROWAWAY Postgres (127.0.0.1:<free
# port>, data in the git-ignored .tmp/ folder), then stops it:
#   1. scripts/tests/openai-latest-model-db.test.ts: every admin picker option
#      saved through the real admin route sends exactly its model (real
#      buildInboundConfig); fail-open (an unusable catalogue → today's payload,
#      one alert); the view names the call's model; (2026-12-16) an account
#      stored on the retiring 'gpt-realtime' (declared, inserted by the test,
#      not in the seed: the snapshots below stay as they were) → its call and
#      greeting render on the latest, still counted by the admin count;
#   2. payload SNAPSHOTS main vs branch (scripts/openai-latest-model-snapshot.ts
#      on fresh databases seeded with scripts/fixtures/openai-latest-model-seed.sql;
#      "main" = a throwaway `git worktree` of the PINNED pre-change commit
#      BASE_SHA (the main just before this change landed), removed on exit;
#      never origin/main: a DB suite must not depend on what main holds today),
#      signed tokens normalised (scripts/tests/fixtures/openai-latest-model/compare.mjs):
#      (a) the branch on the REAL catalogue: identical to main when the latest
#          IS the column default; else only `model` leaves differ, column
#          default → the latest, on the default-model cases only;
#      (b) the branch on a MOCK latest: only `model` leaves differ, on exactly
#          the cases SERVED on OpenAI with the default model (OpenAI default,
#          empty column, the Grok + he fallback); served on Grok (Grok + fr),
#          explicit models: byte-identical (VP); sales (campaign, outbound
#          test): only `model` leaves, main's literal env default → the latest
#          (E0, no retired model as a default).
# Never uses DATABASE_URL from your shell; clean env (no provider key).
set -euo pipefail
cd "$(dirname "$0")/.."
source scripts/lib/pg-free-port.sh
pick_free_port
pg_layout() {
  TMP=".tmp/openai-latest-model-${PORT}"
  DIR="$TMP/pg"
  BASE="postgres://postgres@127.0.0.1:${PORT}"
  URL="$BASE/postgres"
  HOOKS="scripts/tests/fixtures/campaigns-plan-gate/hooks.mjs"
  CMP="scripts/tests/fixtures/openai-latest-model/compare.mjs"
  MAIN_WT="$TMP/main"
  rm -rf "$TMP" && mkdir -p "$TMP"
}
pg_layout
pg_on_exit 'pg_ctl -D "$DIR" -m fast stop >/dev/null 2>&1 || true; git worktree remove --force "$MAIN_WT" >/dev/null 2>&1 || true; git worktree prune >/dev/null 2>&1 || true; rm -rf "$TMP"'
pg_start_throwaway openai-latest-model
[ "$(psql -At "$URL" -c 'select inet_server_port()')" = "$PORT" ]
CLEAN=(env -i "${DB_CLOCK_ENV[@]}" PATH="$PATH" HOME="$HOME" LANG=en_US.UTF-8)

fresh_db() {
  psql -X -q -At "$URL" -c "CREATE DATABASE $1"
  "${CLEAN[@]}" DATABASE_URL="$BASE/$1" node scripts/migrate.mjs >/dev/null
  psql -X -q -v ON_ERROR_STOP=1 "$BASE/$1" -f scripts/fixtures/openai-latest-model-seed.sql
}

# ── 1. The DB test ─────────────────────────────────────────────────────────
fresh_db dbtest
"${CLEAN[@]}" OPENAI_LATEST_MODEL_DB_TEST_URL="$BASE/dbtest" npx tsx --import "./$HOOKS" scripts/tests/openai-latest-model-db.test.ts

# ── 2. Payload snapshots, main vs branch ───────────────────────────────────
# #606's branch base (4f59e38, the #604 merge); main had also taken #605 (087dd12, vox UI only) by the time #606 merged
BASE_SHA="4f59e3871e7629840529bc66ed24f864fcde6101"
MAIN_SHA="$(git rev-parse --verify "${BASE_SHA}^{commit}")"
git worktree add --detach "$MAIN_WT" "$MAIN_SHA" >/dev/null 2>&1
ln -s "$PWD/node_modules" "$MAIN_WT/node_modules"
cp scripts/openai-latest-model-snapshot.ts "$MAIN_WT/scripts/"
snap() { # <db> <out> <tree> [mock]
  fresh_db "$1"
  (cd "$3" && "${CLEAN[@]}" SNAP_OUT="$OLDPWD/$TMP/$2" DATABASE_URL="$BASE/$1" INTERNAL_SECRET=mock ${4:+OPENAI21_MOCK_LATEST=$4} npx tsx scripts/openai-latest-model-snapshot.ts >/dev/null)
}
snap snapmain main.json "$MAIN_WT"
snap snapreal real.json "$PWD"
snap snapmock mock.json "$PWD" gpt-mock-latest
# Today's value (tamara-voice LEGACY_DEFAULT_OPENAI_MODEL, the column default) and the latest
# offered model, read through the web's resolver, never typed.
MODELS="$("${CLEAN[@]}" npx tsx scripts/tests/fixtures/openai-latest-model/models.ts)"
TODAY="$(printf '%s\n' "$MODELS" | sed -n 1p)"
LATEST="$(printf '%s\n' "$MODELS" | sed -n 2p)"
[ -n "$TODAY" ] && [ -n "$LATEST" ] || { echo "could not read the models: $MODELS" >&2; exit 1; }
# Served on OpenAI with the default model (the Grok + he cases fall back to OpenAI); Grok + fr is served on Grok: byte-identical.
DEFAULT_CASES="web default,phone default,call_me default,web empty-model,web grok-he,phone grok-he"
# E0: the sales model (lib/voice/serve.ts outboundModel) was main's literal env
# default; it is now the latest offered (envOrDefaultOpenaiModel). Main's value
# is the pinned tree's literal, typed here as history (never runtime code).
SALES_TODAY="gpt-realtime"
SALES_CASES="campaign default,session campaign default,otest default,otest grok-he account"
echo "main ${MAIN_SHA:0:8} vs branch $(git rev-parse --short HEAD) (+ working tree); catalogue latest = ${LATEST}"
if [ "$LATEST" = "$TODAY" ]; then
  node "$CMP" model-only "$TMP/main.json" "$TMP/real.json" "$TODAY" "$LATEST" "" "$SALES_TODAY" "$SALES_CASES"
else
  node "$CMP" model-only "$TMP/main.json" "$TMP/real.json" "$TODAY" "$LATEST" "$DEFAULT_CASES" "$SALES_TODAY" "$SALES_CASES"
fi
node "$CMP" model-only "$TMP/main.json" "$TMP/mock.json" "$TODAY" gpt-mock-latest "$DEFAULT_CASES" "$SALES_TODAY" "$SALES_CASES"
echo "OPENAI-LATEST-MODEL DB SUITE PASSED"
