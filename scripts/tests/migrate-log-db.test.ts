// scripts/migrate.mjs logs WHICH migrations a startup applied: one
// "[migrate] applied <tag> (when <ISO>)" line per newly applied migration, in
// journal order, or "[migrate] up to date (last: <tag>)", then "[migrate] ok".
// The log is fail-open: an error in it prints one "[migrate] log unavailable"
// line and the migration still succeeds with exit 0. A journal entry drizzle
// did not apply (its silent skip) prints "[migrate] WARNING not applied".
//
// The pure checks always run. The DB checks need a THROWAWAY Postgres, so in
// a plain `npm test` they skip. Run them with:
//   bash scripts/migrate-log-db.sh
// which sets MIGRATE_LOG_TEST_DATABASE_URL (127.0.0.1 only) and
// MIGRATE_LOG_TEST_WORK. DATABASE_URL is never read. Mock data only.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { clockEnv } from "../lib/test-clock-env.mjs";
import { migrationLogLines, notAppliedLines } from "../lib/migrate-log.mjs";

const ROOT = new URL("../../", import.meta.url).pathname;
type Entry = { tag: string; when: number };
const JOURNAL_RAW = JSON.parse(readFileSync(join(ROOT, "drizzle/meta/_journal.json"), "utf8"));
const JOURNAL: Entry[] = JOURNAL_RAW.entries;
const LAST = JOURNAL[JOURNAL.length - 1];
const appliedLine = (e: Entry) => `[migrate] applied ${e.tag} (when ${new Date(e.when).toISOString()})`;

// ── Pure checks ─────────────────────────────────────────────────────────
{
  const j = [
    { tag: "0000_a", when: 1000 },
    { tag: "0001_b", when: 2000 },
    { tag: "0002_c", when: 3000 },
  ];
  assert.deepEqual(migrationLogLines(j, new Set(), new Set(["3000", "1000", "2000"])), [
    "[migrate] applied 0000_a (when 1970-01-01T00:00:01.000Z)",
    "[migrate] applied 0001_b (when 1970-01-01T00:00:02.000Z)",
    "[migrate] applied 0002_c (when 1970-01-01T00:00:03.000Z)",
  ], "journal order, whatever the set order");
  assert.deepEqual(migrationLogLines(j, new Set(["1000", "2000"]), new Set(["1000", "2000", "3000"])), [
    "[migrate] applied 0002_c (when 1970-01-01T00:00:03.000Z)",
  ]);
  const all = new Set(["1000", "2000", "3000"]);
  assert.deepEqual(migrationLogLines(j, all, all), ["[migrate] up to date (last: 0002_c)"]);
  assert.deepEqual(migrationLogLines(j, new Set(), new Set(["9999"])), [
    "[migrate] log unavailable: 1 new bookkeeping row(s) match no journal entry",
  ]);
  assert.deepEqual(notAppliedLines(j, new Set(["1000", "3000"])), [
    "[migrate] WARNING not applied: 0001_b (when 1970-01-01T00:00:02.000Z)",
  ]);
  assert.deepEqual(notAppliedLines(j, all), []);
  const script = readFileSync(join(ROOT, "scripts/migrate.mjs"), "utf8");
  assert.match(script, /console\.log\("\[migrate\] ok"\)/, "the « [migrate] ok » line is kept");
  console.log("migrate-log: pure checks passed");
}

const serverUrl = process.env.MIGRATE_LOG_TEST_DATABASE_URL;
const WORK_ENV = process.env.MIGRATE_LOG_TEST_WORK;
if (!serverUrl || !WORK_ENV) {
  console.log("skip: migrate-log DB checks (no MIGRATE_LOG_TEST_DATABASE_URL — see scripts/migrate-log-db.sh)");
  process.exit(0);
}
const host = new URL(serverUrl).hostname;
if (host !== "127.0.0.1" && host !== "localhost") {
  throw new Error(`refusing to run against non-local database host ${host}`);
}

const WORK: string = WORK_ENV;
/** The journal `when`s, sorted (the journal itself is not strictly monotonic). */
const whens = (entries: Entry[]) => entries.map((e) => e.when).sort((a, b) => a - b);

const dbUrl = (name: string) => {
  const u = new URL(serverUrl);
  u.pathname = `/${name}`;
  return u.toString();
};

/** Runs the REAL migrate.mjs with a clean env (no ADMIN_*, no credential of the shell). */
function runMigrate(name: string, extra: Record<string, string> = {}, cwd = ROOT) {
  const env = { PATH: process.env.PATH ?? "", HOME: process.env.HOME ?? "", DATABASE_URL: dbUrl(name), ...clockEnv(), ...extra };
  assert.ok(!("ADMIN_EMAIL" in env) && !("ADMIN_PASSWORD" in env), "the admin sync must not run");
  const r = spawnSync("node", [join(ROOT, "scripts/migrate.mjs")], { cwd, env: env as unknown as NodeJS.ProcessEnv, encoding: "utf8" });
  const out = `${r.stdout}${r.stderr}`;
  assert.ok(!out.includes(dbUrl(name)) && !out.includes("postgres://"), "the log never prints the database URL");
  assert.doesNotMatch(out, /\[seed\]/, "no admin sync");
  return { status: r.status, lines: r.stdout.split("\n").filter(Boolean), stderr: r.stderr };
}
const migrateLines = (lines: string[]) => lines.filter((l) => l.startsWith("[migrate]"));
const print = (label: string, lines: string[]) => {
  const shown = lines.length > 6 ? [...lines.slice(0, 2), `  … ${lines.length - 4} more …`, ...lines.slice(-2)] : lines;
  console.log(`  ${label}:\n${shown.map((l) => `    ${l}`).join("\n")}`);
};

async function main() {
  const { default: postgres } = await import("postgres");
  const server = postgres(serverUrl!, { max: 1, onnotice: () => {} });
  for (const n of ["fresh", "upto", "fault_before", "fault_after"]) {
    await server.unsafe(`drop database if exists ${n}`);
    await server.unsafe(`create database ${n}`);
  }
  const bookkeeping = async (name: string) => {
    const sql = postgres(dbUrl(name), { max: 1 });
    const rows = await sql<{ created_at: string }[]>`select created_at from drizzle.__drizzle_migrations order by created_at`;
    await sql.end();
    return rows.map((r) => Number(r.created_at));
  };

  // 1. Fresh DB: one "applied" line per journal entry, in journal order, then « ok ».
  {
    const r = runMigrate("fresh");
    assert.equal(r.status, 0, r.stderr);
    const lines = migrateLines(r.lines);
    assert.deepEqual(lines, [...JOURNAL.map(appliedLine), "[migrate] ok"]);
    assert.equal(lines.filter((l) => l.startsWith("[migrate] applied ")).length, JOURNAL.length);
    assert.deepEqual(await bookkeeping("fresh"), whens(JOURNAL), "created_at = journal when (the mapping)");
    print(`1 fresh (${JOURNAL.length} journal entries)`, lines);
  }

  // 2. Re-run: « up to date (last: <last tag>) », no "applied" line.
  {
    const r = runMigrate("fresh");
    assert.equal(r.status, 0, r.stderr);
    const lines = migrateLines(r.lines);
    assert.deepEqual(lines, [`[migrate] up to date (last: ${LAST.tag})`, "[migrate] ok"]);
    print("2 re-run", lines);
  }

  // 3. A DB at N-1 (built from a truncated copy of drizzle/, as
  //    scripts/lib/migrate-upto.sh does): exactly ONE "applied" line, the last tag.
  {
    const m = join(WORK, "upto");
    rmSync(m, { recursive: true, force: true });
    mkdirSync(join(m, "drizzle/meta"), { recursive: true });
    const head = JOURNAL.slice(0, -1);
    for (const e of head) copyFileSync(join(ROOT, `drizzle/${e.tag}.sql`), join(m, `drizzle/${e.tag}.sql`));
    writeFileSync(join(m, "drizzle/meta/_journal.json"), JSON.stringify({ ...JOURNAL_RAW, entries: head }, null, 2));
    const pre = runMigrate("upto", {}, m);
    assert.equal(pre.status, 0, pre.stderr);
    assert.deepEqual(migrateLines(pre.lines), [...head.map(appliedLine), "[migrate] ok"]);
    assert.deepEqual(await bookkeeping("upto"), whens(head));

    const r = runMigrate("upto");
    assert.equal(r.status, 0, r.stderr);
    const lines = migrateLines(r.lines);
    assert.deepEqual(lines, [appliedLine(LAST), "[migrate] ok"]);
    assert.deepEqual(await bookkeeping("upto"), whens(JOURNAL));
    print("3 at N-1", lines);
  }

  // 4. The log failing (test seam, before or after migrate()): the migration
  //    still applies everything, exit 0, one « log unavailable » line, « ok ».
  for (const phase of ["before", "after"] as const) {
    const name = `fault_${phase}`;
    const r = runMigrate(name, { MIGRATE_LOG_TEST_FAULT: phase });
    assert.equal(r.status, 0, r.stderr);
    const lines = migrateLines(r.lines);
    assert.deepEqual(lines, [`[migrate] log unavailable: injected test fault (${phase})`, "[migrate] ok"]);
    assert.deepEqual(await bookkeeping(name), whens(JOURNAL), `${phase}: every migration applied`);
    print(`4 log failing (${phase})`, lines);
  }
  // The seam is inert in production.
  {
    const r = runMigrate("fault_before", { MIGRATE_LOG_TEST_FAULT: "before", NODE_ENV: "production" });
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(migrateLines(r.lines), [`[migrate] up to date (last: ${LAST.tag})`, "[migrate] ok"]);
    console.log("  4b the seam is ignored under NODE_ENV=production");
  }

  // 6. drizzle's silent skip: a temp copy of drizzle/ with one more entry whose
  //    `when` is OLDER than the last applied. drizzle skips it without an
  //    error; the log names it in a WARNING line, exit 0.
  {
    const stale: Entry = { tag: "9999_mock_stale_probe", when: JOURNAL[0].when - 1000 };
    const m = join(WORK, "stale");
    rmSync(m, { recursive: true, force: true });
    mkdirSync(join(m, "drizzle/meta"), { recursive: true });
    for (const e of JOURNAL) copyFileSync(join(ROOT, `drizzle/${e.tag}.sql`), join(m, `drizzle/${e.tag}.sql`));
    writeFileSync(join(m, `drizzle/${stale.tag}.sql`), "CREATE TABLE mock_stale_probe (x int);");
    writeFileSync(join(m, "drizzle/meta/_journal.json"), JSON.stringify({ ...JOURNAL_RAW, entries: [...JOURNAL, stale] }, null, 2));
    const r = runMigrate("fresh", {}, m);
    assert.equal(r.status, 0, r.stderr);
    const lines = migrateLines(r.lines);
    assert.deepEqual(lines, [
      `[migrate] up to date (last: ${stale.tag})`,
      `[migrate] WARNING not applied: ${stale.tag} (when ${new Date(stale.when).toISOString()})`,
      "[migrate] ok",
    ]);
    const sql = postgres(dbUrl("fresh"), { max: 1 });
    const [{ t }] = await sql<{ t: string | null }[]>`select to_regclass('public.mock_stale_probe')::text as t`;
    await sql.end();
    assert.equal(t, null, "drizzle really skipped it");
    assert.deepEqual(await bookkeeping("fresh"), whens(JOURNAL));
    print("6 stale-when entry", lines);
  }

  // The migration's own failure path is unchanged: exit 1, « failed », no « ok ».
  {
    const sql = postgres(dbUrl("fault_after"), { max: 1 });
    await sql`delete from drizzle.__drizzle_migrations where created_at = ${LAST.when}`;
    await sql.end();
    const m = join(WORK, "broken");
    rmSync(m, { recursive: true, force: true });
    mkdirSync(join(m, "drizzle/meta"), { recursive: true });
    for (const e of JOURNAL) copyFileSync(join(ROOT, `drizzle/${e.tag}.sql`), join(m, `drizzle/${e.tag}.sql`));
    writeFileSync(join(m, `drizzle/${LAST.tag}.sql`), "select 1/0;");
    writeFileSync(join(m, "drizzle/meta/_journal.json"), JSON.stringify(JOURNAL_RAW, null, 2));
    const r = runMigrate("fault_after", {}, m);
    assert.equal(r.status, 1);
    assert.deepEqual(migrateLines(r.lines), [], "no applied / ok line on a failed migration");
    assert.match(r.stderr, /\[migrate\] failed:/);
    console.log("  5 a failing migration still exits 1 with « [migrate] failed »");
  }

  await server.end();
  console.log("ALL MIGRATE-LOG TESTS PASSED");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
