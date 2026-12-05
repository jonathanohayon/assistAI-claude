#!/usr/bin/env bash
# Ops stage 2 (unset AUTH_URL / NEXTAUTH_URL in prod): the PER-HOST AUTH
# PROOF on a PRODUCTION build. `next build` (skipped with
# PER_HOST_AUTH_REUSE_BUILD=1 when .next was built from this tree), then
# `next start` with AUTH_URL and NEXTAUTH_URL UNSET and SITE_HOSTS in the
# production shape (reception = apex + www, vox; no leads host), against a
# THROWAWAY Postgres (127.0.0.1:<free port>, data in the git-ignored .tmp/
# folder). The server runs with scripts/tests/fixtures/per-host-auth/outbound.mjs
# preloaded: Resend is RECORDED (never contacted), Google's discovery document
# is canned (never contacted), every other outbound request is BLOCKED.
# scripts/tests/per-host-auth-prod-db.test.ts then drives the server with Host
# headers only (sign-in, sign-out, password reset, Google start, vox sign-up
# e-mails, calendar start) and prints every measured value; the results are
# recorded in docs/ops/per-host-auth.md.
# Never uses DATABASE_URL from your shell; clean env; every secret and host is
# a mock value (example.com). One production build at a time on a shared
# machine: this suite builds into the checkout's .next.
set -euo pipefail
cd "$(dirname "$0")/.."
source scripts/lib/pg-free-port.sh
pick_free_port
pg_layout() {
  TMP=".tmp/per-host-auth-${PORT}"
  DIR="$TMP/pg"
  URL="postgres://postgres@127.0.0.1:${PORT}/postgres"
  rm -rf "$TMP" && mkdir -p "$TMP"
}
pg_layout
pg_on_exit '[ -n "${APP_PID:-}" ] && kill "$APP_PID" 2>/dev/null; pg_ctl -D "$DIR" -m fast stop >/dev/null 2>&1 || true; rm -rf "$TMP"'
pg_start_throwaway per-host-auth-prod
[ "$(psql -At "$URL" -c 'select inet_server_port()')" = "$PORT" ]
CLEAN=(env -i "${DB_CLOCK_ENV[@]}" PATH="$PATH" HOME="$HOME" LANG=en_US.UTF-8 NEXT_TELEMETRY_DISABLED=1)
"${CLEAN[@]}" DATABASE_URL="$URL" node scripts/migrate.mjs >/dev/null

if [ "${PER_HOST_AUTH_REUSE_BUILD:-}" = "1" ] && [ -f .next/BUILD_ID ]; then
  echo "per-host-auth: reusing the existing production build (.next/BUILD_ID $(cat .next/BUILD_ID))"
else
  "${CLEAN[@]}" npm run build >"$TMP/build.log" 2>&1 || { tail -40 "$TMP/build.log" >&2; exit 1; }
fi

# The app server's port: any free one (never a fixed number).
APP_PORT="$(node -e 'const s = require("node:net").createServer(); s.listen(0, "127.0.0.1", () => { console.log(s.address().port); s.close(); })')"
RECORD="$TMP/outbound.jsonl"
: >"$RECORD"
# The PRODUCTION env shape (values: mocks). AUTH_URL and NEXTAUTH_URL are
# deliberately absent (env -i): that is the state under test.
"${CLEAN[@]}" \
  NODE_ENV=production \
  DATABASE_URL="$URL" \
  AUTH_SECRET="per-host-auth-mock-auth-secret" \
  AUTH_TRUST_HOST=true \
  APP_URL="https://aitamara.example.com" \
  SITE_HOSTS="reception=aitamara.example.com,www.aitamara.example.com;vox=vox.aitamara.example.com" \
  SITE_PROXY_SECRET="per-host-auth-mock-proxy-secret" \
  INTERNAL_SECRET="per-host-auth-mock-internal-secret" \
  GOOGLE_CLIENT_ID="mock-client-id.apps.example.com" \
  GOOGLE_CLIENT_SECRET="mock-google-client-secret" \
  RESEND_API_KEY="re_mock_per_host_auth" \
  EMAIL_FROM="Tamara <noreply@aitamara.example.com>" \
  EMAIL_FROM_VOX="Tamara Vox <noreply@vox.aitamara.example.com>" \
  PER_HOST_AUTH_RECORD="$RECORD" \
  node --import ./scripts/tests/fixtures/per-host-auth/outbound.mjs node_modules/next/dist/bin/next start -H localhost -p "$APP_PORT" >"$TMP/app.log" 2>&1 &
APP_PID=$!
for _ in $(seq 1 120); do
  curl -s -o /dev/null "http://localhost:${APP_PORT}/api/health" && break
  kill -0 "$APP_PID" 2>/dev/null || { cat "$TMP/app.log" >&2; exit 1; }
  sleep 0.5
done

"${CLEAN[@]}" PER_HOST_AUTH_DB_URL="$URL" PER_HOST_AUTH_BASE="http://localhost:${APP_PORT}" PER_HOST_AUTH_RECORD="$RECORD" \
  npx tsx scripts/tests/per-host-auth-prod-db.test.ts || { echo "--- app log (tail) ---" >&2; tail -60 "$TMP/app.log" >&2; exit 1; }
