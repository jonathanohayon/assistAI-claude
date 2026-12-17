#!/usr/bin/env bash
# The style switch (lib/voice/style-opened.ts, PUT /api/admin/voice-style-opened)
# against a THROWAWAY Postgres (127.0.0.1:<free port>, data in the git-ignored
# .tmp/ folder), then stops it: scripts/tests/voice-style-opened-db.test.ts
# through the REAL route, the REAL read and the REAL alert ledger (senders
# mocked, nothing is ever sent): the gate cases (signed out 401, a tenant 403,
# invalid 400, nothing written), one admin-only event per flip, the next
# request sees a flip without a restart, the last flip per box, closing never
# touches a stored voice, the unreadable state stored in app_settings and
# surviving a restart, and a TENANT's events route never returns the flip
# events nor the admin's e-mail; the vox agent page's first render (the REAL
# defaultVoxAccountDeps().loadVoiceView) follows the switch. No migration (the setting and the state are
# app_settings rows). Never uses DATABASE_URL from your shell; clean env (no
# provider key). Mock data only.
set -euo pipefail
cd "$(dirname "$0")/.."
source scripts/lib/pg-free-port.sh
pick_free_port
pg_layout() {
  DIR=".tmp/pg-voice-style-opened-${PORT}"
  URL="postgres://postgres@127.0.0.1:${PORT}/postgres"
  rm -rf "$DIR" && mkdir -p "$DIR"
}
pg_layout
pg_on_exit 'pg_ctl -D "$DIR" -m fast stop >/dev/null; rm -rf "$DIR" "$DIR.log"'
pg_start_throwaway voice-style-opened
[ "$(psql -At "$URL" -c 'select inet_server_port()')" = "$PORT" ]
CLEAN=(env -i "${DB_CLOCK_ENV[@]}" PATH="$PATH" HOME="$HOME" LANG=en_US.UTF-8)
"${CLEAN[@]}" DATABASE_URL="$URL" node scripts/migrate.mjs >/dev/null
# The tenant events route imports next-intl's getTranslations: the shared
# test tsconfig maps "next-intl/server" to a stand-in.
source scripts/lib/next-intl-stub-tsconfig.sh
write_next_intl_stub_tsconfig
"${CLEAN[@]}" TSX_TSCONFIG_PATH="$NEXT_INTL_STUB_TSCONFIG" VOICE_STYLE_OPENED_DB_TEST_URL="$URL" \
  npx tsx --import "./scripts/tests/fixtures/voice-style-opened/hooks.mjs" scripts/tests/voice-style-opened-db.test.ts
