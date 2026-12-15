#!/usr/bin/env bash
# One CI shard of the DB suites: `bash scripts/ci/db-shard.sh <index> <count>`.
# The suites come from the repo's own runner (`scripts/run-db-suites.sh --list`,
# sorted); suite i belongs to shard i % count, so the shards cover every suite
# exactly once. Each suite runs ALONE through the repo's runner
# (`--only <name>`): it starts its OWN throwaway Postgres on 127.0.0.1 (the
# runner's preinstalled server binaries, scripts/lib/pg-free-port.sh), mock
# data only. Every suite runs even after a red one (a suite behind a red one
# must never go dark); no retry. Exit 1 unless every suite of the shard passed
# and the shard ran at least one.
set -uo pipefail
cd "$(dirname "$0")/../.."
idx="${1:?usage: db-shard.sh <index> <count>}"
count="${2:?usage: db-shard.sh <index> <count>}"

all=()
while IFS= read -r s; do [ -n "$s" ] && all+=("$s"); done < <(bash scripts/run-db-suites.sh --list)
mine=()
for i in "${!all[@]}"; do
  [ $((i % count)) -eq "$idx" ] && mine+=("${all[$i]}")
done
echo "DB shard $idx/$count: ${#mine[@]} of ${#all[@]} suites: ${mine[*]}"
[ "${#mine[@]}" -gt 0 ] || { echo "DB shard $idx/$count: FAIL, no suite assigned"; exit 1; }

passed=0
failed=()
t_all=$SECONDS
for s in "${mine[@]}"; do
  t0=$SECONDS
  if bash scripts/run-db-suites.sh --only "$s"; then
    passed=$((passed + 1))
    echo "SUITE passed $s ($((SECONDS - t0))s)"
  else
    failed+=("$s")
    echo "SUITE FAILED $s ($((SECONDS - t0))s)"
  fi
done
echo
echo "DB shard $idx/$count: ${passed}/${#mine[@]} suites passed, ${#failed[@]} failed${failed[*]:+: ${failed[*]}}, $((SECONDS - t_all))s"
[ "${#failed[@]}" -eq 0 ] && [ "$passed" -eq "${#mine[@]}" ]
