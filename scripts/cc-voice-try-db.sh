#!/usr/bin/env bash
# The call-center demo's voice try (lib/cc-voice-try) against a THROWAWAY
# Postgres (127.0.0.1:<free port>, data in the git-ignored .tmp/ folder), then
# stops it: scripts/tests/cc-voice-try-db.test.ts. The caps and the one start
# per room on the REAL limiter, the real config / events / usage / calls-end
# routes, the finance line, the cleanup. No migration of its own. Never uses
# DATABASE_URL from your shell; clean env (no provider key; the LiveKit signer
# gets DUMMY keys and signs locally; the network is blocked). Mock data only.
set -euo pipefail
cd "$(dirname "$0")/.."
source scripts/lib/pg-free-port.sh
pick_free_port
pg_layout() {
  DIR=".tmp/pg-cc-voice-try-${PORT}"
  URL="postgres://postgres@127.0.0.1:${PORT}/postgres"
  rm -rf "$DIR" && mkdir -p "$DIR"
}
pg_layout
pg_on_exit 'pg_ctl -D "$DIR" -m fast stop >/dev/null; rm -rf "$DIR" "$DIR.log"'
pg_start_throwaway cc-voice-try
[ "$(psql -At "$URL" -c 'select inet_server_port()')" = "$PORT" ]
CLEAN=(env -i "${DB_CLOCK_ENV[@]}" PATH="$PATH" HOME="$HOME" LANG=en_US.UTF-8 TZ=UTC)
"${CLEAN[@]}" DATABASE_URL="$URL" node scripts/migrate.mjs >/dev/null
# The routes import next-intl's getTranslations: the shared stub tsconfig.
source scripts/lib/next-intl-stub-tsconfig.sh
write_next_intl_stub_tsconfig
"${CLEAN[@]}" TSX_TSCONFIG_PATH="$NEXT_INTL_STUB_TSCONFIG" CC_VOICE_TRY_DB_TEST_URL="$URL" \
  npx tsx --import "./scripts/tests/fixtures/voice-try/hooks.mjs" scripts/tests/cc-voice-try-db.test.ts
