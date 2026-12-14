#!/usr/bin/env bash
# The vox real-voice try (#669) against a THROWAWAY Postgres (127.0.0.1:<free
# port>, data in the git-ignored .tmp/ folder), then stops it:
# scripts/tests/voice-try-db.test.ts. The try account's ensure (idempotent,
# drift never overwritten), the caps on the REAL limiter (fail closed), every
# inert place as a behavioural case with a presence control (a normal seeded
# account IS counted / listed / processed, the try account is not), and the
# cleanup at fixed instants. No migration of its own. Never uses DATABASE_URL
# from your shell; clean env (no provider key; the LiveKit signer gets DUMMY
# keys and signs locally). Mock data only (example.com, +1555).
set -euo pipefail
cd "$(dirname "$0")/.."
source scripts/lib/pg-free-port.sh
pick_free_port
pg_layout() {
  DIR=".tmp/pg-voice-try-${PORT}"
  URL="postgres://postgres@127.0.0.1:${PORT}/postgres"
  rm -rf "$DIR" && mkdir -p "$DIR"
}
pg_layout
pg_on_exit 'pg_ctl -D "$DIR" -m fast stop >/dev/null; rm -rf "$DIR" "$DIR.log"'
pg_start_throwaway voice-try
[ "$(psql -At "$URL" -c 'select inet_server_port()')" = "$PORT" ]
CLEAN=(env -i "${DB_CLOCK_ENV[@]}" PATH="$PATH" HOME="$HOME" LANG=en_US.UTF-8 TZ=UTC)
"${CLEAN[@]}" DATABASE_URL="$URL" node scripts/migrate.mjs >/dev/null
# The crons import lib/email.ts (next-intl's getTranslations): the shared
# test tsconfig maps "next-intl/server" to a stand-in.
source scripts/lib/next-intl-stub-tsconfig.sh
write_next_intl_stub_tsconfig
"${CLEAN[@]}" TSX_TSCONFIG_PATH="$NEXT_INTL_STUB_TSCONFIG" VOICE_TRY_DB_TEST_URL="$URL" \
  npx tsx --import "./scripts/tests/fixtures/voice-try/hooks.mjs" scripts/tests/voice-try-db.test.ts
