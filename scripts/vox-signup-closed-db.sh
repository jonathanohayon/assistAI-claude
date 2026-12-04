#!/usr/bin/env bash
# Vox sign-up closed, end to end: the REAL vox sign-up server action
# (app/vox-site/[locale]/auth-actions.ts voxSignUpAction) with the real
# handler and deps (lib/verification-limits/deps.ts signupDeps) against a
# THROWAWAY Postgres (127.0.0.1:<free port>, data in the git-ignored .tmp/
# folder), then stops it. EMAIL_FROM_VOX unset: a new and an existing
# address get the same state, the calm sentence, no cookie, no row, no
# e-mail; then set (mock) → check-inbox. next/headers is swapped by the
# site3-auth fixture (the request being driven, cookie sets recorded).
# Never uses DATABASE_URL from your shell; clean env (no provider key); every
# secret is a mock value. Mock data only (example.com).
set -euo pipefail
cd "$(dirname "$0")/.."
source scripts/lib/pg-free-port.sh
pick_free_port
pg_layout() {
  DIR=".tmp/pg-vox-signup-closed-${PORT}"
  URL="postgres://postgres@127.0.0.1:${PORT}/postgres"
  rm -rf "$DIR" && mkdir -p "$DIR"
}
pg_layout
pg_on_exit 'pg_ctl -D "$DIR" -m fast stop >/dev/null; rm -rf "$DIR" "$DIR.log"'
pg_start_throwaway vox-signup-closed
[ "$(psql -At "$URL" -c 'select inet_server_port()')" = "$PORT" ]
CLEAN=(env -i "${DB_CLOCK_ENV[@]}" PATH="$PATH" HOME="$HOME" LANG=en_US.UTF-8)
"${CLEAN[@]}" DATABASE_URL="$URL" node scripts/migrate.mjs >/dev/null
"${CLEAN[@]}" VOX_SIGNUP_CLOSED_DB_URL="$URL" AUTH_SECRET="vox-closed-mock-auth-secret" \
  npx tsx --import "./scripts/tests/fixtures/site3-auth/hooks.mjs" scripts/tests/vox-signup-closed-db.test.ts
