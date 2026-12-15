#!/usr/bin/env bash
# The PM's verify-pr.sh tree guards, in CI: `bash scripts/ci/guards.sh <diff-dir>`.
# <diff-dir> holds what the workflow wrote with git between two PINNED SHAs
# (base = the merge's first parent, i.e. main; head = the checked-out commit),
# so this script reads no git ref itself (scripts/tests/pinned-baselines.test.ts):
#   added       git diff --name-only --diff-filter=A <base> <head>
#   changed     git diff --name-only <base> <head>
#   scripts.diff  git diff <base> <head> -- 'scripts/*'
#   symlinks    the head tree's symlinks (mode 120000)
#   FAIL (exit 1):
#     - node_modules or a symlink ADDED to the tree (worker #48 committed one);
#     - drizzle/meta/_journal.json out of order (an idx gap, or a `when` not
#       above the previous one: drizzle then skips the migration silently).
#   WARN (a ::warning:: annotation; a human decides, as in verify-pr.sh):
#     - BACKFILL: a changed drizzle/*.sql writes existing rows (needs the
#       owner's yes + a backup);
#     - MAIN-ASSUMPTION: a changed scripts/* file adds a line naming origin/main
#       or git archive (its assertions may not hold after the merge).
set -uo pipefail
cd "$(dirname "$0")/../.."
D="${1:?usage: guards.sh <diff-dir>}"
for f in added changed scripts.diff symlinks; do [ -f "$D/$f" ] || { echo "guards: FAIL, $D/$f missing"; exit 1; }; done
fail=0
warn() { echo "::warning title=$1::$2"; echo "WARN $1: $2"; }
echo "guards: $(wc -l <"$D/changed" | tr -d ' ') changed file(s), $(wc -l <"$D/added" | tr -d ' ') added"

while IFS= read -r f; do
  [ -n "$f" ] || continue
  if [ "$f" = node_modules ] || [[ "$f" == node_modules/* ]]; then echo "FAIL node_modules ADDED to the tree: $f"; fail=1; fi
  if grep -qxF -- "$f" "$D/symlinks"; then echo "FAIL SYMLINK added: $f"; fail=1; fi
done <"$D/added"

while IFS= read -r f; do
  case "$f" in drizzle/*.sql) ;; *) continue ;; esac
  [ -f "$f" ] || continue
  grep -niE '^\s*(UPDATE|INSERT|DELETE)\b' "$f" >/dev/null && warn BACKFILL "$f writes existing rows: needs the owner's yes + a backup"
done <"$D/changed"

# An added line naming the moving main ref or an archive of it (the pattern is
# written with [/] and [t] so this search is not itself read as a ref).
MAIN_RE='^[+][^#/]*(origin[/]main|gi[t] archive)'
awk -v re="$MAIN_RE" '
  /^diff --git a\// { f = $3; sub(/^a\//, "", f); next }
  /^\+\+\+ / { next }
  $0 ~ re { hit[f] = 1 }
  END { for (k in hit) print k }
' "$D/scripts.diff" | sort | while IFS= read -r f; do
  [ -f "$f" ] && warn MAIN-ASSUMPTION "$f: check its assertions still hold after merge"
done

if [ -f drizzle/meta/_journal.json ]; then
  python3 - <<'PY' || fail=1
import json, sys
e = json.load(open("drizzle/meta/_journal.json"))["entries"]
known = {"0014_add_personality_column", "0016_flashy_jamie_braddock"}
bad = []; mx = 0
for i, x in enumerate(e):
    if x["idx"] != i: bad.append(("idx", x["tag"]))
    if x["when"] <= mx and x["tag"] not in known: bad.append(("when", x["tag"]))
    mx = max(mx, x["when"])
if bad:
    print("FAIL JOURNAL ORDER:", bad); sys.exit(1)
print(f"journal order: ok ({len(e)} entries)")
PY
else
  echo "FAIL: drizzle/meta/_journal.json missing"; fail=1
fi

[ "$fail" -eq 0 ] && echo "guards: PASS" || { echo "guards: FAIL"; exit 1; }
