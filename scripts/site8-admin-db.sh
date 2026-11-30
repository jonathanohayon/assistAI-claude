#!/usr/bin/env bash
# SITE8: the admin console acts on an account with THAT account's site
# (scripts/tests/site8-admin-db.test.ts): the users list's site filter and
# its cross-site search, an admin on reception acting with asUserId on a vox
# or a leads account (every sender and link is that site's, never
# reception's; the vox sender unset → refused), the site rules of the admin
# number / demo actions, and the site on the admin payloads. Through the real
# code against a THROWAWAY Postgres (127.0.0.1:<free port>, data in the
# git-ignored .tmp/ folder), then stops it. The session and the e-mail SDK
# are module doubles (nothing is sent). Never uses DATABASE_URL from your
# shell; clean env; every secret and sender is a mock value.
# Mock data only (example.com, +1555).
set -euo pipefail
cd "$(dirname "$0")/.."
source scripts/lib/pg-free-port.sh
pick_free_port
pg_layout() {
  DIR=".tmp/pg-site8-admin-${PORT}"
  URL="postgres://postgres@127.0.0.1:${PORT}/postgres"
  rm -rf "$DIR" && mkdir -p "$DIR"
}
pg_layout
pg_on_exit 'pg_ctl -D "$DIR" -m fast stop >/dev/null; rm -rf "$DIR" "$DIR.log"'
PG_START_ENV=(env -i "${DB_CLOCK_ENV[@]}" PATH="$PATH" HOME="$HOME" LANG=en_US.UTF-8)
pg_start_throwaway site8-admin
[ "$(psql -At "$URL" -c 'select inet_server_port()')" = "$PORT" ]
CLEAN=(env -i "${DB_CLOCK_ENV[@]}" PATH="$PATH" HOME="$HOME" LANG=en_US.UTF-8)
"${CLEAN[@]}" DATABASE_URL="$URL" node scripts/migrate.mjs >/dev/null
"${CLEAN[@]}" SITE8_DB_TEST_URL="$URL" \
  INTERNAL_SECRET="site8-mock-internal-secret" \
  SITE_HOSTS="reception=reception.example.com;leads=leads.example.com;vox=vox.example.com" \
  RESEND_API_KEY="re_site8_mock_key" \
  EMAIL_FROM="Reception <reception@reception.example.com>" \
  EMAIL_FROM_VOX="Vox <vox@vox.example.com>" \
  EMAIL_FROM_LEADS="Leads <leads@leads.example.com>" \
  npx tsx --import "./scripts/tests/fixtures/site8-admin/hooks.mjs" scripts/tests/site8-admin-db.test.ts
