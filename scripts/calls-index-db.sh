#!/usr/bin/env bash
# Runs scripts/tests/calls-index-db.test.ts against a THROWAWAY Postgres
# (127.0.0.1:<free port>, data in the git-ignored .tmp/ folder), then stops it.
# EXPLAIN proof for calls_user_id_created_at_idx: a DB migrated up to the migration
# BEFORE *_calls_user_id_created_at (scripts/lib/migrate-upto.sh), seeded with 10 000
# mock calls over 50 mock users, plans four per-tenant reads (Seq Scan), then
# the REAL scripts/migrate.mjs applies the index and the same reads plan on
# it. Never uses DATABASE_URL from your shell; clean env.
set -euo pipefail
cd "$(dirname "$0")/.."
source scripts/lib/pg-free-port.sh
source scripts/lib/migrate-upto.sh
pick_free_port
pg_layout() {
  DIR=".tmp/pg-calls-index-${PORT}"
  URL="postgres://postgres@127.0.0.1:${PORT}/postgres"
  rm -rf "$DIR" "$DIR.work" && mkdir -p "$DIR"
}
pg_layout
pg_on_exit 'pg_ctl -D "$DIR" -m fast stop >/dev/null; rm -rf "$DIR" "$DIR.log" "$DIR.work"'
pg_start_throwaway calls-index
[ "$(psql -At "$URL" -c 'select inet_server_port()')" = "$PORT" ]
# The index migration's tag (its number may move when another migration
# lands first) and the one before it.
read -r TAG PREV < <(node -e '
  const j = require("./drizzle/meta/_journal.json");
  const i = j.entries.findIndex((e) => e.tag.endsWith("_calls_user_id_created_at"));
  if (i < 1) { console.error("no *_calls_user_id_created_at migration"); process.exit(1); }
  console.log(j.entries[i].tag, j.entries[i - 1].tag);
')
migration_sorts_after_all_before "$TAG"
migrate_upto "$PREV" "$URL" "$DIR.work/m"
env -i "${DB_CLOCK_ENV[@]}" PATH="$PATH" HOME="$HOME" CALLS_INDEX_DB_URL="$URL" CALLS_INDEX_TAG="$TAG" \
  npx tsx scripts/tests/calls-index-db.test.ts
