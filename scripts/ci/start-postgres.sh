#!/usr/bin/env bash
# Starts the job's throwaway Postgres on 127.0.0.1:${PGPORT:-5432} (user
# postgres, trust) from the server binaries the runner image already has, as
# the DB suites do. Nothing is downloaded: a container service made the job
# fail before its first step whenever the image registry refused (22/12, twice).
#
#   bash scripts/ci/start-postgres.sh
#
# Version: the runner's own (16 on ubuntu-24.04), printed below. The DB suites
# run on 18 instead (PG_EXPECT_MAJOR in ci.yml's db job). The server lives until
# the job ends.
set -euo pipefail
PORT="${PGPORT:-5432}"
# Newest installed version; a dev machine has them on PATH instead.
bin="$(ls -d /usr/lib/postgresql/*/bin 2>/dev/null | sort -V | tail -1 || true)"
[ -n "$bin" ] && PATH="$bin:$PATH"
WORK="$(mktemp -d "${RUNNER_TEMP:-/tmp}/ci-pg.XXXXXX")"
DIR="$WORK/data"
postgres --version
# Same encoding and locale as the postgres:17 image this replaces.
initdb -D "$DIR" -U postgres --auth=trust --encoding=UTF8 --locale=en_US.UTF-8 >"$WORK/initdb.log" 2>&1 ||
  { echo "start-postgres: FAIL, initdb"; tail -20 "$WORK/initdb.log"; exit 1; }
# -l also detaches the server from this step's output pipe (it would never close).
pg_ctl -D "$DIR" -l "$WORK/server.log" -w -t 60 \
  -o "-p $PORT -c listen_addresses=127.0.0.1 -c unix_socket_directories=''" start >/dev/null ||
  { echo "start-postgres: FAIL, the server did not start"; tail -20 "$WORK/server.log"; exit 1; }
# The server that answers must be this one, not another already on the port.
pid="$(head -1 "$DIR/postmaster.pid")"
got="$(psql -At -h 127.0.0.1 -p "$PORT" -U postgres -c "select split_part(pg_read_file('postmaster.pid'), E'\n', 1)")"
[ "$got" = "$pid" ] || { echo "start-postgres: FAIL, another server answers on port $PORT"; exit 1; }
echo "start-postgres: PASS, 127.0.0.1:$PORT"
