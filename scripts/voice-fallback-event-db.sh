#!/usr/bin/env bash
# Runs scripts/tests/voice-fallback-event-db.test.ts against a THROWAWAY
# Postgres (127.0.0.1:<free port>, data in the git-ignored .tmp/ folder), then
# stops it: the live store of the voice_contract_fallback event (advisory lock
# + query + insert, lib/voice/fallback-event.ts) writes one row per (row,
# reason) per UTC day, also under concurrent calls; and the real GET
# /api/dashboard/events never shows it to a tenant while the admin's view of
# the same account does ("@/auth" mapped to the test session stub by a test
# tsconfig in .tmp/, as scripts/events-route-mask-db.sh does).
# Never uses DATABASE_URL from your shell; clean env (no provider key).
set -euo pipefail
cd "$(dirname "$0")/.."
source scripts/lib/pg-free-port.sh
pick_free_port
pg_layout() {
  DIR=".tmp/pg-voice-fallback-event-${PORT}"
  TSCONFIG="$PWD/.tmp/tsconfig.voice-fallback-event-${PORT}.json"
  URL="postgres://postgres@127.0.0.1:${PORT}/postgres"
  rm -rf "$DIR" && mkdir -p "$DIR"
}
pg_layout
pg_on_exit 'pg_ctl -D "$DIR" -m fast stop >/dev/null; rm -rf "$DIR" "$DIR.log" "$TSCONFIG"'
pg_start_throwaway voice-fallback-event
[ "$(psql -At "$URL" -c 'select inet_server_port()')" = "$PORT" ]
env -i "${DB_CLOCK_ENV[@]}" PATH="$PATH" HOME="$HOME" DATABASE_URL="$URL" node scripts/migrate.mjs >/dev/null
cat > "$TSCONFIG" <<'JSON'
{
  "extends": "../tsconfig.json",
  "compilerOptions": {
    "paths": { "@/auth": ["../scripts/tests/helpers/auth-session-stub.ts"], "@/*": ["../*"] }
  }
}
JSON
env -i "${DB_CLOCK_ENV[@]}" PATH="$PATH" HOME="$HOME" TSX_TSCONFIG_PATH="$TSCONFIG" VOICE_FALLBACK_EVENT_TEST_DATABASE_URL="$URL" \
  npx tsx scripts/tests/voice-fallback-event-db.test.ts
