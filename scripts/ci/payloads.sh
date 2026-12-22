#!/usr/bin/env bash
# Route payload comparison in CI (port of the PM's verify-payloads.sh):
# the BASE tree vs the CHECKED-OUT tree, through the repo's own snapshot
# scripts (scripts/config-bytes-snapshot.ts, scripts/voice-route-snapshot.ts),
# each against its own fresh database on the job's throwaway Postgres
# (127.0.0.1, scripts/ci/start-postgres.sh; mock seed scripts/fixtures/mission-m2a-seed.sql).
#
#   bash scripts/ci/payloads.sh <base-tree-dir>
#
# <base-tree-dir> is a checkout of the base commit the workflow made at a
# PINNED SHA (on a pull_request the checkout is GitHub's merge of the PR onto
# main, the base = its first parent, main; on a push, the previous main), so
# this script reads no git ref itself (scripts/tests/pinned-baselines.test.ts).
# Verdicts (the snapshots' bodies are never printed, only the keys that differ):
#   IDENTICAL                -> exit 0
#   DIFFER                   -> exit 0 + a ::warning:: annotation: a payload
#                               change can be intended; the PM reads it (the
#                               local script reports it the same way)
#   MISSING / snapshot error -> exit 1 (silence is not a pass)
set -uo pipefail
cd "$(dirname "$0")/../.."
BASE_WT="${1:?usage: payloads.sh <base-tree-dir>}"
[ -f "$BASE_WT/package.json" ] || { echo "payloads: FAIL, no base tree at $BASE_WT"; exit 1; }
PGH=127.0.0.1
PGP="${PGPORT:-5432}"
OUT="${RUNNER_TEMP:-/tmp}/payloads"
rm -rf "$OUT" && mkdir -p "$OUT"
case "$PGH" in 127.0.0.1) ;; *) echo "refusing: Postgres host is not local"; exit 2 ;; esac

# Same node_modules for both trees, as the local script (one install).
[ -e "$BASE_WT/node_modules" ] || ln -s "$PWD/node_modules" "$BASE_WT/node_modules"

failed=0
snap() { # $1 = label, $2 = tree
  local db="snap_$1" url
  psql -q -h $PGH -p "$PGP" -U postgres -c "DROP DATABASE IF EXISTS $db" -c "CREATE DATABASE $db" >/dev/null || { failed=1; return; }
  url="postgres://postgres@$PGH:$PGP/$db"
  (
    cd "$2" || exit 1
    env -i PATH="$PATH" HOME="$HOME" DATABASE_URL="$url" node scripts/migrate.mjs >"$OUT/$1-migrate.log" 2>&1 &&
      psql -q -v ON_ERROR_STOP=1 -h $PGH -p "$PGP" -U postgres -d "$db" -f scripts/fixtures/mission-m2a-seed.sql >>"$OUT/$1-migrate.log" 2>&1
  ) || { echo "  $1: migrate or seed FAILED (last lines below)"; tail -15 "$OUT/$1-migrate.log"; failed=1; return; }
  for s in config-bytes-snapshot voice-route-snapshot; do
    [ -f "$2/scripts/$s.ts" ] || { echo "  $1: no scripts/$s.ts in this tree"; continue; }
    (cd "$2" && env -i PATH="$PATH" HOME="$HOME" DATABASE_URL="$url" INTERNAL_SECRET=mock SNAP_OUT="$OUT/$1-$s.json" \
      npx tsx "scripts/$s.ts" >"$OUT/$1-$s.log" 2>&1) || { echo "  $1 $s FAILED (last lines below)"; tail -15 "$OUT/$1-$s.log"; failed=1; }
  done
}
snap main "$BASE_WT"
snap branch "$PWD"

python3 - "$OUT" <<'PY'
import json, sys, os
o = sys.argv[1]; bad = 0; missing = 0
for s in ["config-bytes-snapshot", "voice-route-snapshot"]:
    fa, fb = f"{o}/main-{s}.json", f"{o}/branch-{s}.json"
    if not (os.path.exists(fa) and os.path.exists(fb)):
        print(s, ": MISSING (see the lines above)"); missing = 1; continue
    if open(fa, "rb").read() == open(fb, "rb").read(): print(s, ": IDENTICAL"); continue
    a = json.load(open(fa)); b = json.load(open(fb))
    a = dict(a.items() if isinstance(a, dict) else enumerate(a)); b = dict(b.items() if isinstance(b, dict) else enumerate(b))
    sbad = 0
    for k in a:
        if a[k] == b.get(k): continue
        try:
            ja = json.loads(a[k]["text"]); jb = json.loads(b[k]["text"])
            for j in (ja, jb):  # agent ids are generated per throwaway DB: mask them
                if isinstance(j.get("session"), dict) and isinstance(j["session"].get("agent"), dict): j["session"]["agent"]["id"] = "<id>"
            if ja == jb: continue
            bad = 1; sbad = 1
            print(s, k, "added:", sorted(set(jb) - set(ja)), "removed:", sorted(set(ja) - set(jb)), "changed:", [x for x in ja if x in jb and ja[x] != jb[x]])
        except Exception:
            bad = 1; sbad = 1; print(s, k, "DIFFERS")
    for k in b:
        if k not in a: bad = 1; sbad = 1; print(s, k, "ADDED case")
    if not sbad: print(s, ": IDENTICAL after masking per-DB agent ids")
print("PAYLOADS", "MISSING" if missing else ("DIFFER" if bad else "IDENTICAL"))
open(f"{o}/verdict", "w").write("MISSING" if missing else ("DIFFER" if bad else "IDENTICAL"))
PY
verdict="$(cat "$OUT/verdict" 2>/dev/null || echo MISSING)"
[ "$failed" -eq 0 ] || { echo "payloads: FAIL, a snapshot step failed"; exit 1; }
case "$verdict" in
  IDENTICAL) echo "payloads: PASS (IDENTICAL)" ;;
  DIFFER) echo "::warning title=payloads differ::route payloads differ from the base tree; the PM reads the keys listed in this job"; echo "payloads: DIFFER (reported, not a failure)" ;;
  *) echo "payloads: FAIL ($verdict)"; exit 1 ;;
esac
