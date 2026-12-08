#!/usr/bin/env bash
# The five reception-only routes (config PUT, scan-website, whatsapp-test,
# call-me, client-agent/test) refuse a vox / leads account with 404 and do
# nothing; reception and admin sessions keep today's behaviour; the website
# scan's DB rate limit; every sign-up path writes users.site
# (scripts/tests/vox-reception-routes-db.test.ts) against a THROWAWAY Postgres
# (127.0.0.1:<free port>, data in the git-ignored .tmp/ folder), then stops it.
# The session and every side effect (greeting render, crawl + OpenAI,
# WhatsApp, the call-me dial, the client-agent POST) are module doubles
# (fixtures/vox-reception-routes). Never uses DATABASE_URL from your shell;
# clean env; mock values only. TZ is carried from the caller (DB_CLOCK_ENV):
#   TZ=Asia/Jerusalem bash scripts/vox-reception-routes-db.sh
#   TZ=UTC bash scripts/vox-reception-routes-db.sh
set -euo pipefail
cd "$(dirname "$0")/.."
source scripts/lib/pg-free-port.sh
pick_free_port
pg_layout() {
  TMP=".tmp/vox-reception-routes-${PORT}"
  DIR="$TMP/pg"
  PGLOG="$TMP/pg.log"
  URL="postgres://postgres@127.0.0.1:${PORT}/postgres"
  HOOKS="scripts/tests/fixtures/vox-reception-routes/hooks.mjs"
  TEST="scripts/tests/vox-reception-routes-db.test.ts"
  rm -rf "$TMP" && mkdir -p "$TMP"
}
pg_layout
pg_on_exit 'pg_ctl -D "$DIR" -m fast stop >/dev/null 2>&1 || true; rm -rf "$TMP"'
pg_start_throwaway vox-reception-routes
[ "$(psql -At "$URL" -c 'select inet_server_port()')" = "$PORT" ]
env -i "${DB_CLOCK_ENV[@]}" PATH="$PATH" HOME="$HOME" DATABASE_URL="$URL" node scripts/migrate.mjs >/dev/null
env -i "${DB_CLOCK_ENV[@]}" PATH="$PATH" HOME="$HOME" LANG=en_US.UTF-8 VOX_ROUTES_DB_TEST_URL="$URL" INTERNAL_SECRET="vox-routes-mock-internal-secret" AUTH_SECRET="vox-routes-mock-auth-secret" npx tsx --import "./$HOOKS" "$TEST"
