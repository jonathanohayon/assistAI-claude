#!/usr/bin/env bash
# Tenant bundle check in CI: a port of the PM's verify-bundle.sh wrapper +
# the VP's tenant-bundle-check.sh harness, on the checked-out tree (on a
# pull_request: GitHub's merge of the PR onto main).
#
#   bash scripts/ci/bundle-check.sh
#
#   1. a fresh database `t` on the job's throwaway Postgres (127.0.0.1, scripts/ci/start-postgres.sh),
#      migrated with scripts/migrate.mjs; ONE mock tenant (tenant@example.test,
#      a random password kept in a mode-600 file, never printed);
#   2. rm -rf .next, `next build` with NO provider key (env -i) and a probe
#      support address; the probe must not reach .next/static (with its
#      presence control: a planted file carrying it must be SEEN first);
#   3. the built-CSS test (VOX_BUILT_CSS_REQUIRED=1) when the tree has it;
#   4. `next start` (no provider key), the matcher canary, then
#      scripts/check-tenant-bundle.mjs, scripts/ci/public-pages-check.mjs and
#      scripts/check-tenant-words.mjs against it;
#   5. the wrapper: FAIL unless every canary line is SEEN and every check
#      printed PASS, incl. the RSC canary line with non-zero page / payload
#      counts (silence is not a pass). No retry.
set -euo pipefail
cd "$(dirname "$0")/../.."
WT="$PWD"
PORT="${BUNDLE_PORT:-3981}"
PGH=127.0.0.1
PGP="${PGPORT:-5432}"
WORK="${RUNNER_TEMP:-/tmp}/bundle-check"
rm -rf "$WORK" && mkdir -p "$WORK"
DB_URL="postgres://postgres@${PGH}:${PGP}/t"
case "$DB_URL" in postgres://postgres@127.0.0.1:*) ;; *) echo "refusing: DATABASE_URL is not local" >&2; exit 2 ;; esac

log() { printf '[bundle-check] %s\n' "$*" | tee -a "$WORK/summary.log"; }
SERVER_PID=""
cleanup() {
  [ -n "$SERVER_PID" ] && kill "$SERVER_PID" 2>/dev/null || true
  rm -f "$WORK/tenant-pw"
}
trap cleanup EXIT

log "tree ${GITHUB_SHA:0:8}; web :$PORT, pg :$PGP"

# 1. database + mock tenant (password never printed)
psql -q -h "$PGH" -p "$PGP" -U postgres -c "DROP DATABASE IF EXISTS t" -c "CREATE DATABASE t" >/dev/null
env -i PATH="$PATH" HOME="$HOME" DATABASE_URL="$DB_URL" node scripts/migrate.mjs >"$WORK/migrate.log" 2>&1
log "$(tail -1 "$WORK/migrate.log")"
umask 077
openssl rand -hex 16 >"$WORK/tenant-pw"
umask 022
HASH="$(node -e 'process.stdout.write(require("bcryptjs").hashSync(require("fs").readFileSync(process.argv[1],"utf8").trim(),10))' "$WORK/tenant-pw")"
psql -h "$PGH" -p "$PGP" -U postgres t -v ON_ERROR_STOP=1 -q -v h="$HASH" >/dev/null <<'SQL'
insert into users (email, password_hash, display_name, role, subscription_plan, subscription_status, email_verified)
values ('tenant@example.test', :'h', 'Salon Mock', 'user', 'premium', 'active', true);
insert into agent_configs (user_id, instructions, greeting_instructions)
select id, '', '' from users where email = 'tenant@example.test';
SQL

# 2. build, no provider keys
rm -rf .next
env -i PATH="$PATH" HOME="$HOME" NEXT_TELEMETRY_DISABLED=1 VOX_SUPPORT_EMAIL="support@bundle-probe.example" npx next build >"$WORK/build.log" 2>&1 || { log "BUILD FAILED, last lines:"; tail -40 "$WORK/build.log"; exit 1; }
log "build ok"
CANARY_FILE=".next/static/__ci_canary_$$.txt"; echo "canary support@bundle-probe.example" >"$CANARY_FILE"
if grep -rq "bundle-probe.example" .next/static 2>/dev/null; then CANARY_MAIL="SEEN"; else CANARY_MAIL="MISSED"; fi
rm -f "$CANARY_FILE"
log "canary support mail: $CANARY_MAIL"
if [ "$CANARY_MAIL" != SEEN ]; then SUPPORTMAIL="FAIL: the support-mail grep did not see its own planted probe"
elif grep -rq "bundle-probe.example" .next/static 2>/dev/null; then SUPPORTMAIL="FAIL: support address in a client chunk"; else SUPPORTMAIL="PASS: no support address in .next/static"; fi
log "support mail: $SUPPORTMAIL"

# 3. built CSS (worktrees without the test: skipped, not a failure)
if [ -f scripts/tests/vox-built-css.test.ts ]; then
  if VOX_BUILT_CSS_REQUIRED=1 npx tsx scripts/tests/vox-built-css.test.ts >"$WORK/built-css.log" 2>&1; then BUILTCSS="PASS: $(tail -1 "$WORK/built-css.log")"; else BUILTCSS="FAIL: last lines below"; tail -20 "$WORK/built-css.log"; fi
else
  BUILTCSS="PASS: skipped (no scripts/tests/vox-built-css.test.ts in this tree)"
fi
log "built css: $BUILTCSS"

# 4. start, no provider keys (the AUTH_SECRET is generated here and never printed)
env -i PATH="$PATH" HOME="$HOME" NODE_ENV=production NEXT_TELEMETRY_DISABLED=1 \
  AUTH_SECRET="$(openssl rand -hex 32)" AUTH_TRUST_HOST=true AUTH_URL="http://localhost:$PORT" \
  DATABASE_URL="$DB_URL" npx next start -p "$PORT" >"$WORK/server.log" 2>&1 &
SERVER_PID=$!
up=0
for _ in $(seq 1 60); do curl -s -o /dev/null "http://localhost:$PORT" && { up=1; break; }; sleep 1; done
[ "$up" = 1 ] || { log "FAIL: next start did not answer within 60 s"; tail -30 "$WORK/server.log"; exit 1; }

CANARY_MATCH="$(node --input-type=module -e 'const m=await import(process.argv[1]); const bb=m.buildBound(process.argv[2]); if (bb.rail) { process.stdout.write("RAIL: "+bb.rail); process.exit(0); } const h=bb.hits("<p>canary OpenAI gpt-realtime-2 xai</p>"); process.stdout.write(h.size>0?"SEEN":"MISSED")' "file://$WT/scripts/tenant-bundle-match.mjs" "$WT/.next" 2>/dev/null || echo ERROR)"
log "canary matcher: $CANARY_MATCH"

set +e
node scripts/check-tenant-bundle.mjs "http://localhost:$PORT" tenant@example.test "$(cat "$WORK/tenant-pw")" >"$WORK/check.log" 2>&1
grep -E "✗|skipped" "$WORK/check.log" | head -20
RESULT="$(tail -1 "$WORK/check.log")"
TENANT_PAGES="$(grep -c "/dashboard" "$WORK/check.log" 2>/dev/null)"
case "$RESULT" in PASS:*) [ "${TENANT_PAGES:-0}" -gt 0 ] || RESULT="FAIL: tenant check passed without naming any dashboard page" ;; esac
log "tenant: $RESULT (dashboard lines in its log: ${TENANT_PAGES:-0})"

node scripts/ci/public-pages-check.mjs "$WT" "http://localhost:$PORT" >"$WORK/public.log" 2>&1
grep -E "✗" "$WORK/public.log" | head -20
PUBLIC="$(tail -1 "$WORK/public.log")"
log "$(grep -m1 "^canary public" "$WORK/public.log" || echo "canary public: NO LINE")"
log "public: $PUBLIC"

if [ -f scripts/check-tenant-words.mjs ]; then
  node scripts/check-tenant-words.mjs "http://localhost:$PORT" tenant@example.test "$(cat "$WORK/tenant-pw")" >"$WORK/words.log" 2>&1
  grep -E "✗" "$WORK/words.log" | head -20
  WORDS="$(tail -1 "$WORK/words.log")"
else
  WORDS="PASS: skipped (no scripts/check-tenant-words.mjs in this tree)"
fi
log "words: $WORDS"
set -e

# 5. the wrapper (verify-bundle.sh): every canary SEEN, every check PASS.
ok=1
for want in '\[bundle-check\] canary support mail: SEEN' '\[bundle-check\] canary matcher: SEEN' '\[bundle-check\] canary public: SEEN' \
            '\[bundle-check\] support mail: PASS' '\[bundle-check\] tenant: PASS.*dashboard lines in its log: [1-9]' \
            '\[bundle-check\] tenant: PASS.*RSC canary SEEN; [1-9][0-9]* pages, [1-9][0-9]* RSC payloads' \
            '\[bundle-check\] public: PASS' '\[bundle-check\] words: PASS' '\[bundle-check\] built css: PASS'; do
  grep -qE "$want" "$WORK/summary.log" || { echo "WRAPPER FAIL: missing line /$want/"; ok=0; }
done
[ "$ok" -eq 1 ] || exit 1
echo "WRAPPER: ALL CANARIES SEEN, ALL CHECKS PASS"
