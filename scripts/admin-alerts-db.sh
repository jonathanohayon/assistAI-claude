#!/usr/bin/env bash
# Runs scripts/tests/admin-alerts-db.test.ts against a THROWAWAY Postgres
# (127.0.0.1:<free port>, data in the git-ignored .tmp/ folder), then stops it.
# Calls the real GET /api/admin/alerts handler signed out, as a tenant and as
# an admin, after real alertAdmins sends with mock recipients, plus the
# internal-recent-events handler. "@/auth" is mapped to a test session stub
# (scripts/tests/helpers/auth-session-stub.ts) by a test tsconfig in .tmp/.
# Never uses DATABASE_URL from your shell; clean env.
set -euo pipefail
cd "$(dirname "$0")/.."
source scripts/lib/pg-free-port.sh
pick_free_port
pg_layout() {
  DIR=".tmp/pg-admin-alerts-${PORT}"
  TSCONFIG="$PWD/.tmp/tsconfig.admin-alerts-${PORT}.json"
  URL="postgres://postgres@127.0.0.1:${PORT}/postgres"
  rm -rf "$DIR" && mkdir -p "$DIR"
}
pg_layout
pg_on_exit 'pg_ctl -D "$DIR" -m fast stop >/dev/null; rm -rf "$DIR" "$DIR.log" "$TSCONFIG"'
pg_start_throwaway admin-alerts
[ "$(psql -At "$URL" -c 'select inet_server_port()')" = "$PORT" ]
env -i "${DB_CLOCK_ENV[@]}" PATH="$PATH" HOME="$HOME" DATABASE_URL="$URL" node scripts/migrate.mjs
cat > "$TSCONFIG" <<'JSON'
{
  "extends": "../tsconfig.json",
  "compilerOptions": {
    "paths": { "@/auth": ["../scripts/tests/helpers/auth-session-stub.ts"], "@/*": ["../*"] }
  }
}
JSON
env -i "${DB_CLOCK_ENV[@]}" PATH="$PATH" HOME="$HOME" TSX_TSCONFIG_PATH="$TSCONFIG" ADMIN_ALERTS_DB_URL="$URL" \
  npx tsx scripts/tests/admin-alerts-db.test.ts
