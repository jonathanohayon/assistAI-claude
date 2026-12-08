// Guard for the DB suites' injected clock (scripts/lib/test-clock.sh +
// scripts/lib/test-clock.mjs): `npm run test:db -- --at <ISO>` must run every
// suite at that wall time, for its Node processes AND its Postgres.
// 1. Every suite (and the helpers they source) carries the clock through
//    every `env -i` (`env -i "${DB_CLOCK_ENV[@]}" ...`), never sets the clock
//    variables itself, and starts Postgres through pg_start_throwaway, which
//    installs the clock (checked statically here and in pg-free-port.sh).
// 2. No app or test code uses a SQL clock the Postgres shim cannot reach
//    (CURRENT_TIMESTAMP, CURRENT_DATE, LOCALTIMESTAMP, 'now' literals).
// 3. The Node hook: shifted Date.now / new Date() / Date(), untouched
//    new Date(x) / Date.UTC / instanceof; a no-op without an offset.
// 4. test-clock.sh: the offset is computed from DB_TEST_AT, an invalid value
//    stops the suite, unset = real time; the runner rejects a bad --at.
// 5. With a real Postgres on PATH: pg_start_throwaway under DB_TEST_AT gives
//    now(), clock_timestamp(), a DEFAULT now() column and a database created
//    afterwards the pinned time, unqualified CREATEs still land in public,
//    and a Node process started with `env -i "${DB_CLOCK_ENV[@]}"` agrees.
//    A start that fails once is kept in its own keep dir and reported, not red.
// 6. pick_free_port, no Postgres, no timing: while run A holds a port's lock,
//    run B gets another; forced onto A's port, B fails "no free port".
// 7. A forced start failure (stub initdb/pg_ctl): the log is kept in
//    PG_START_KEEP_DIR, the failed DIR is removed, the retry takes a new port.
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { discoverDbSuites } from "../lib/test-discovery.mjs";

const ROOT = path.resolve(__dirname, "..", "..");
const HOOK = path.join(ROOT, "scripts/lib/test-clock.mjs");
const CLOCK_SH = path.join(ROOT, "scripts/lib/test-clock.sh");
const HELPER = path.join(ROOT, "scripts/lib/pg-free-port.sh");
const codeOf = (file: string) =>
  readFileSync(path.join(ROOT, file), "utf8")
    .split("\n")
    .filter((l) => !l.trimStart().startsWith("#"))
    .join("\n");

// ── 1. Every suite carries the clock ───────────────────────────────────
const suites = discoverDbSuites(ROOT);
assert.ok(suites.length > 0, "no scripts/*-db.sh found");
const shellFiles = [...suites.map((s) => s.file), "scripts/lib/migrate-upto.sh", "scripts/run-db-suites.sh"];
let envI = 0;
for (const file of shellFiles) {
  const code = codeOf(file);
  for (const m of code.matchAll(/\benv -i\b(.{0,40})/g)) {
    envI++;
    assert.ok(m[1].startsWith(' "${DB_CLOCK_ENV[@]}" '), `${file}: \`env -i${m[1]}\` drops the injected clock: write env -i "\${DB_CLOCK_ENV[@]}" ...`);
  }
  assert.doesNotMatch(code, /\bDB_TEST_CLOCK_OFFSET_MS=/, `${file} sets the clock offset itself (only test-clock.sh does)`);
  assert.doesNotMatch(code, /\bNODE_OPTIONS=/, `${file} sets NODE_OPTIONS (it would drop the clock hook)`);
  assert.doesNotMatch(code, /faketime|DYLD_INSERT_LIBRARIES/i, `${file}: one clock mechanism only (test-clock.sh)`);
}
for (const { file } of suites) assert.match(codeOf(file), /^source scripts\/lib\/pg-free-port\.sh$/m, `${file} must source the helper (it brings the clock)`);
const helper = codeOf("scripts/lib/pg-free-port.sh");
assert.match(helper, /^source "\$\(dirname "\$\{BASH_SOURCE\[0\]\}"\)\/test-clock\.sh"$/m, "pg-free-port.sh must source test-clock.sh");
assert.match(helper, /pg_test_clock_install \|\| return 1/, "pg_start_throwaway must install the clock after a start");
console.log(`ok: ${suites.length} DB suites get the clock from the helper; ${envI} \`env -i\` carry DB_CLOCK_ENV`);

// ── 2. No SQL clock outside the shim's reach ───────────────────────────
const UNSHIMMABLE = /\b(current_timestamp|current_date|current_time|localtimestamp|localtime)\b|'now'\s*::|\b(timestamptz|timestamp|date)\s+'now'/i;
const SELF = new Set(["scripts/lib/test-clock.sh", "scripts/tests/db-suites-clock.test.ts"]);
const scanned: string[] = [];
const walk = (dir: string) => {
  for (const e of readdirSync(path.join(ROOT, dir), { withFileTypes: true })) {
    const rel = `${dir}/${e.name}`;
    if (e.isDirectory()) {
      if (e.name !== "node_modules" && !e.name.startsWith(".")) walk(rel);
    } else if (/\.(ts|tsx|mjs|js|sql|sh)$/.test(e.name) && !SELF.has(rel)) {
      scanned.push(rel);
    }
  }
};
for (const d of ["app", "lib", "scripts", "drizzle"]) if (statSync(path.join(ROOT, d), { throwIfNoEntry: false })?.isDirectory()) walk(d);
for (const f of scanned) {
  const m = readFileSync(path.join(ROOT, f), "utf8").match(UNSHIMMABLE);
  assert.equal(m, null, `${f} uses \`${m?.[0]}\`: the injected DB clock cannot shift it; use now() / clock_timestamp()`);
}
console.log(`ok: ${scanned.length} files, no CURRENT_TIMESTAMP / CURRENT_DATE / LOCALTIMESTAMP / 'now' literal`);

// ── 3. The Node hook ───────────────────────────────────────────────────
const probe = `const a = Date.now(); console.log(JSON.stringify({
  now: a, newDate: new Date().getTime(), str: Date(), fixed: new Date(0).getTime(), parsed: new Date("2020-01-01T00:00:00Z").getTime(),
  utc: Date.UTC(2020, 0, 1), inst: new Date() instanceof Date, real: a }))`;
const node = (env: Record<string, string>) => {
  const r = spawnSync("node", ["-e", probe], { encoding: "utf8", env: { PATH: process.env.PATH ?? "", ...env } as unknown as NodeJS.ProcessEnv });
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(r.stdout) as Record<string, unknown> & { now: number; newDate: number; str: string };
};
{
  const DAY = 86_400_000;
  const before = Date.now();
  const shifted = node({ DB_TEST_CLOCK_OFFSET_MS: String(3 * DAY), NODE_OPTIONS: `--import=${HOOK}` });
  const after = Date.now();
  assert.ok(shifted.now >= before + 3 * DAY && shifted.now <= after + 3 * DAY, "Date.now() shifted by the offset");
  assert.ok(Math.abs(shifted.newDate - shifted.now) < 1000, "new Date() shifted like Date.now()");
  assert.ok(Math.abs(Date.parse(shifted.str) - shifted.now) < 2000, "Date() as a function is shifted too");
  assert.deepEqual([shifted.fixed, shifted.parsed, shifted.utc, shifted.inst], [0, 1577836800000, 1577836800000, true], "explicit dates untouched");
  const off = node({ DB_TEST_CLOCK_OFFSET_MS: "", NODE_OPTIONS: `--import=${HOOK}` });
  assert.ok(Math.abs(off.now - Date.now()) < 5000, "empty offset: real time");
  const bad = spawnSync("node", ["-e", "1"], { encoding: "utf8", env: { PATH: process.env.PATH ?? "", DB_TEST_CLOCK_OFFSET_MS: "soon", NODE_OPTIONS: `--import=${HOOK}` } as unknown as NodeJS.ProcessEnv });
  assert.notEqual(bad.status, 0, "a non-numeric offset fails loudly");
}
console.log("ok: Node hook shifts Date.now / new Date() / Date(), leaves explicit dates alone, no-op without an offset");

// ── 4. test-clock.sh and the runner ────────────────────────────────────
const bash = (body: string, env: Record<string, string> = {}) =>
  spawnSync("bash", ["-c", `set -euo pipefail\nsource "${CLOCK_SH}"\n${body}`], {
    encoding: "utf8",
    env: { PATH: process.env.PATH ?? "", HOME: process.env.HOME ?? "", ...env } as unknown as NodeJS.ProcessEnv,
  });
{
  const AT = "2026-11-28T03:00:00+02:00";
  const t0 = Date.now();
  const r = bash('echo "$DB_TEST_CLOCK_OFFSET_MS|$NODE_OPTIONS|${DB_CLOCK_ENV[*]}"', { DB_TEST_AT: AT });
  assert.equal(r.status, 0, r.stderr);
  const [offset, nodeOptions, carried] = r.stdout.trim().split("|");
  assert.ok(Math.abs(Number(offset) - (Date.parse(AT) - t0)) < 5000, `offset ${offset} = DB_TEST_AT - now`);
  assert.equal(nodeOptions, `--import=${HOOK}`);
  assert.equal(carried, `DB_TEST_CLOCK_OFFSET_MS=${offset} NODE_OPTIONS=--import=${HOOK}`);
  const twice = bash('source "$CLOCK_SH"; echo "$NODE_OPTIONS"', { DB_TEST_AT: AT, CLOCK_SH, NODE_OPTIONS: "--max-old-space-size=512" });
  assert.equal(twice.stdout.trim(), `--max-old-space-size=512 --import=${HOOK}`, "existing NODE_OPTIONS kept, hook added once");
  for (const badAt of ["2026-11-28T03:00:00", "tomorrow"]) {
    const b = bash("echo unreachable", { DB_TEST_AT: badAt });
    assert.notEqual(b.status, 0, `DB_TEST_AT=${badAt} must stop the suite`);
    assert.doesNotMatch(b.stdout, /unreachable/);
  }
  const real = bash('echo "[$DB_TEST_CLOCK_OFFSET_MS|${NODE_OPTIONS:-}|${DB_CLOCK_ENV[*]}]"; pg_test_clock_install && echo noop');
  assert.equal(real.stdout.trim(), "[||DB_TEST_CLOCK_OFFSET_MS=]\nnoop", "unset = real time, no hook, install is a no-op");
  // The zone travels through `env -i` too: a `TZ=UTC npm run test:db` must
  // really run the suites' Node processes in UTC (period math once differed
  // by zone, and the machine's own zone is Asia/Jerusalem).
  const probeTz = `env -i "\${DB_CLOCK_ENV[@]}" PATH="$PATH" node -e 'console.log(new Date(Date.UTC(2026, 6, 1)).getTimezoneOffset())'`;
  for (const [tz, offset] of [["UTC", "0"], ["Asia/Jerusalem", "-180"]] as const) {
    for (const at of [{}, { DB_TEST_AT: AT }] as Array<Record<string, string>>) {
      const z = bash(probeTz, { TZ: tz, ...at });
      assert.equal(z.status, 0, z.stderr);
      assert.equal(z.stdout.trim(), offset, `TZ=${tz}${"DB_TEST_AT" in at ? " + DB_TEST_AT" : ""}: an env -i process runs in ${tz}`);
    }
  }
  const runner = spawnSync("bash", [path.join(ROOT, "scripts/run-db-suites.sh"), "--at", "2026-11-28T03:00:00"], { encoding: "utf8" });
  assert.notEqual(runner.status, 0, "the runner rejects an --at without an offset");
}
console.log("ok: test-clock.sh computes the offset once, rejects a bad DB_TEST_AT, real time when unset, carries TZ through env -i; runner rejects a bad --at");

// ── 5. A real throwaway Postgres under the clock ───────────────────────
const has = (b: string) => spawnSync("bash", ["-c", `command -v ${b}`]).status === 0;
const parse = (stdout: string) =>
  Object.fromEntries(stdout.trim().split("\n").map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)])) as Record<string, string>;
// A throwaway data DIR is exactly "pg-<port>". A kept start-failure log
// ("pg-start-failed-...") is not one, and lives in its own keep dir anyway.
const throwawayDirs = (dir: string) => readdirSync(dir).filter((f) => /^pg-\d+$/.test(f));
if (has("initdb") && has("pg_ctl") && has("psql")) {
  const work = mkdtempSync(path.join(os.tmpdir(), "db-clock-test-"));
  // Separate from `work`: a start that fails once under load keeps its log
  // here (by design, then retries on a new port); it must never look like a
  // leftover DIR.
  const keep = mkdtempSync(path.join(os.tmpdir(), "db-clock-keep-"));
  try {
    const AT = "2026-11-25T11:00:00+02:00";
    const body = [
      "set -euo pipefail",
      `source "${HELPER}"`,
      "pick_free_port",
      'pg_layout() { DIR="$WORK/pg-${PORT}"; URL="postgres://postgres@127.0.0.1:${PORT}/postgres"; rm -rf "$DIR" && mkdir -p "$DIR"; }',
      "pg_layout",
      `pg_on_exit 'pg_ctl -D "$DIR" -m fast stop >/dev/null 2>&1 || true; rm -rf "$DIR" "$DIR.log"'`,
      "pg_start_throwaway clock-guard",
      `[ "$(psql -At "$URL" -c 'select inet_server_port()')" = "$PORT" ]`,
      'q() { psql -X -q -At -v ON_ERROR_STOP=1 "$@"; }',
      `q "$URL" -c "CREATE TABLE t (id int, at timestamptz NOT NULL DEFAULT now()); INSERT INTO t (id) VALUES (1)"`,
      `echo "now=$(q "$URL" -c "SELECT extract(epoch FROM now()) * 1000")"`,
      `echo "clock=$(q "$URL" -c "SELECT extract(epoch FROM clock_timestamp()) * 1000")"`,
      `echo "default=$(q "$URL" -c "SELECT extract(epoch FROM at) * 1000 FROM t")"`,
      `echo "schema=$(q "$URL" -c "SELECT table_schema FROM information_schema.tables WHERE table_name = 't'")"`,
      `echo "coldefault=$(q "$URL" -c "SELECT column_default FROM information_schema.columns WHERE table_name = 't' AND column_name = 'at'")"`,
      `q "$URL" -c "CREATE DATABASE later"`,
      `echo "later=$(q "\${URL%/postgres}/later" -c "SELECT extract(epoch FROM now()) * 1000")"`,
      `echo "node=$(env -i "\${DB_CLOCK_ENV[@]}" PATH="$PATH" HOME="$HOME" node -e 'console.log(Date.now())')"`,
    ].join("\n");
    const t0 = Date.now();
    const r = spawnSync("bash", ["-c", body], {
      encoding: "utf8",
      env: { PATH: process.env.PATH ?? "", HOME: process.env.HOME ?? "", LANG: "en_US.UTF-8", WORK: work, DB_TEST_AT: AT, PG_START_KEEP_DIR: keep } as unknown as NodeJS.ProcessEnv,
    });
    assert.equal(r.status, 0, r.stderr);
    const out = parse(r.stdout);
    // The clock starts at AT when the suite starts and advances in real time.
    const span = Date.now() - t0 + 2000;
    for (const k of ["now", "clock", "default", "later", "node"]) {
      const v = Number(out[k]) - Date.parse(AT);
      assert.ok(v > -2000 && v < span, `${k}: ${out[k]} is not ~${AT} (delta ${v} ms)`);
    }
    assert.equal(out.schema, "public", "unqualified CREATE lands in public");
    assert.equal(out.coldefault, "now()", "column default reads now()");
    assert.deepEqual(throwawayDirs(work), [], "throwaway DIR removed");
    console.log(`ok: real Postgres under DB_TEST_AT=${AT}: now(), clock_timestamp(), DEFAULT now(), a later database and an env -i Node process agree`);
  } finally {
    // A start that failed once and was retried stays visible, never red.
    const kept = readdirSync(keep);
    if (kept.length) console.log(`note: a Postgres start failed once and was retried; kept log(s) removed: ${kept.join(", ")}`);
    rmSync(work, { recursive: true, force: true });
    rmSync(keep, { recursive: true, force: true });
  }
} else {
  console.log("skip: no initdb/pg_ctl/psql on PATH, real-Postgres clock case not run");
}

// ── 6. Two pickers at once never share a port (no Postgres, no timing) ──
// Run A picks a port and HOLDS its lock: it blocks reading a fifo that the
// test writes only after B has returned. B, started after A printed its
// port, must get another one; forced into a 1-port range made of A's port,
// B fails "no free port". Private lock root: the real /tmp locks are never
// touched.
const lockRoot = mkdtempSync(path.join(os.tmpdir(), "db-clock-locks-"));
const pickerEnv = (extra: Record<string, string> = {}) =>
  ({ PATH: process.env.PATH ?? "", HOME: process.env.HOME ?? "", PG_FREE_PORT_LOCK_ROOT: lockRoot, ...extra }) as unknown as NodeJS.ProcessEnv;
const pickOnce = (extra: Record<string, string> = {}) =>
  spawnSync("bash", ["-c", `set -euo pipefail\nsource "${HELPER}"\npick_free_port\necho "port=$PORT"`], { encoding: "utf8", env: pickerEnv(extra) });
const lockOf = (p: string) => path.join(lockRoot, `aitamara-pg-port-${p}.lock`);

async function main() {
  try {
    const fifo = path.join(lockRoot, "release-a");
    assert.equal(spawnSync("mkfifo", [fifo]).status, 0, "mkfifo");
    const a = spawn("bash", ["-c", `set -euo pipefail\nsource "${HELPER}"\npick_free_port\necho "port=$PORT"\nread -r _ < "$FIFO"`], {
      env: pickerEnv({ FIFO: fifo }),
    });
    let aErr = "";
    a.stderr.on("data", (d) => (aErr += d));
    const aClosed = new Promise<number | null>((resolve) => a.on("close", resolve));
    const aPort = await new Promise<string>((resolve, reject) => {
      let buf = "";
      a.stdout.on("data", (d) => {
        buf += d;
        const m = buf.match(/^port=(\d+)$/m);
        if (m) resolve(m[1]);
      });
      a.on("close", (code) => reject(new Error(`run A exited (${code}) before picking: ${aErr}`)));
    });
    assert.ok(existsSync(lockOf(aPort)), `run A holds the lock of ${aPort}`);

    const b = pickOnce();
    assert.equal(b.status, 0, b.stderr);
    const bPort = parse(b.stdout).port;
    assert.match(bPort, /^\d+$/);
    assert.notEqual(bPort, aPort, `run B got run A's held port ${aPort}`);
    assert.equal(existsSync(lockOf(bPort)), false, `run B released ${bPort} on exit`);

    const forced = pickOnce({ PG_FREE_PORT_MIN: aPort, PG_FREE_PORT_MAX: aPort });
    assert.notEqual(forced.status, 0, "run B in a 1-port range made of A's held port must fail");
    assert.match(forced.stderr, /no free port/);
    assert.ok(existsSync(lockOf(aPort)), "the failed B left A's lock alone");

    writeFileSync(fifo, "go\n");
    assert.equal(await aClosed, 0, `run A: ${aErr}`);
    assert.equal(existsSync(lockOf(aPort)), false, `run A released ${aPort} on exit`);
    console.log(`ok: while run A holds ${aPort}, run B gets ${bPort}; forced onto ${aPort}, B fails "no free port"; both locks released`);
  } finally {
    rmSync(lockRoot, { recursive: true, force: true });
  }

  // ── 7. A forced start failure: log kept outside, DIR removed, new port ──
  // Stub initdb / pg_ctl on PATH (no Postgres): the first `pg_ctl start`
  // fails after writing a server log, every later one succeeds.
  const box = mkdtempSync(path.join(os.tmpdir(), "db-clock-stub-"));
  try {
    const bin = path.join(box, "bin");
    const work = path.join(box, "work");
    const keep = path.join(box, "keep");
    const locks = path.join(box, "locks");
    for (const d of [bin, work, keep, locks]) mkdirSync(d);
    const stub = (name: string, src: string) => {
      writeFileSync(path.join(bin, name), `#!/usr/bin/env bash\n${src}\n`);
      chmodSync(path.join(bin, name), 0o755);
    };
    stub("initdb", 'while [ $# -gt 0 ]; do [ "$1" = -D ] && { mkdir -p "$2/base"; shift; }; shift; done');
    stub(
      "pg_ctl",
      [
        'log=""; dir=""; cmd=""',
        'while [ $# -gt 0 ]; do case "$1" in -l) log="$2"; shift ;; -D) dir="$2"; shift ;; -o|-t|-m) shift ;; start|stop) cmd="$1" ;; esac; shift; done',
        '[ "$cmd" = start ] || exit 0',
        'n=$(cat "$STUB_STATE" 2>/dev/null || echo 0); echo $((n + 1)) > "$STUB_STATE"',
        'if [ "$n" = 0 ]; then echo "stub: FATAL could not bind (forced first-start failure, $dir)" > "$log"; exit 1; fi',
        "exit 0",
      ].join("\n"),
    );
    const body = [
      "set -euo pipefail",
      `source "${HELPER}"`,
      "pick_free_port",
      'FIRST=$PORT; echo "first=$PORT"',
      'pg_layout() { DIR="$WORK/pg-${PORT}"; rm -rf "$DIR" && mkdir -p "$DIR"; }',
      "pg_layout",
      `pg_on_exit 'rm -rf "$DIR" "$DIR.log"'`,
      "pg_start_throwaway clock-stub",
      'echo "second=$PORT"',
      'echo "firstdir=$([ -e "$WORK/pg-$FIRST" ] && echo present || echo absent)"',
    ].join("\n");
    const r = spawnSync("bash", ["-c", body], {
      encoding: "utf8",
      env: {
        PATH: `${bin}:${process.env.PATH ?? ""}`,
        HOME: process.env.HOME ?? "",
        WORK: work,
        PG_START_KEEP_DIR: keep,
        PG_FREE_PORT_LOCK_ROOT: locks,
        STUB_STATE: path.join(box, "starts"),
      } as unknown as NodeJS.ProcessEnv,
    });
    assert.equal(r.status, 0, r.stderr);
    const out = parse(r.stdout);
    assert.match(out.first, /^\d+$/);
    assert.notEqual(out.second, out.first, "the retry picks a NEW port");
    assert.equal(out.firstdir, "absent", "the failed attempt's DIR is removed before the retry");
    assert.match(r.stderr, /retrying once on 127\.0\.0\.1:/);
    const kept = readdirSync(keep);
    assert.equal(kept.length, 1, `one kept log in PG_START_KEEP_DIR (got ${kept.join(", ")})`);
    assert.match(kept[0], new RegExp(`^pg-start-failed-clock-stub-${out.first}-.*\\.log$`));
    assert.match(readFileSync(path.join(keep, kept[0]), "utf8"), /forced first-start failure/, "the kept log holds the server log");
    assert.deepEqual(readdirSync(work), [], "nothing left under the run's dirs (no log, no DIR)");
    assert.deepEqual(readdirSync(locks), [], "every port lock released");
    console.log(`ok: forced start failure on ${out.first}: log kept in PG_START_KEEP_DIR, DIR removed, retried on ${out.second}`);
  } finally {
    rmSync(box, { recursive: true, force: true });
  }
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});
