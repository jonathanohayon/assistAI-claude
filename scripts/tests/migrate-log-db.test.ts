// scripts/migrate.mjs logs WHICH migrations a startup applied: one
// "[migrate] applied <tag> (when <ISO>)" line per newly applied migration, in
// journal order, then ONE "[migrate] applied N migration(s) in <n> ms" line
// for the batch (drizzle has no per-migration hook, so no per-migration
// number), or "[migrate] up to date (last: <tag>)", then "[migrate] ok".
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
import { MIGRATION_EQUIVALENCES, equivalenceVerdict } from "../../lib/migration-equivalence.mjs";

const ROOT = new URL("../../", import.meta.url).pathname;
type Entry = { tag: string; when: number };
const JOURNAL_RAW = JSON.parse(readFileSync(join(ROOT, "drizzle/meta/_journal.json"), "utf8"));
const JOURNAL: Entry[] = JOURNAL_RAW.entries;
const LAST = JOURNAL[JOURNAL.length - 1];
const appliedLine = (e: Entry) => `[migrate] applied ${e.tag} (when ${new Date(e.when).toISOString()})`;
/** The batch-duration line with its (variable) ms replaced by "<ms>". */
const TOTAL_RE = /^\[migrate\] applied (\d+) migration\(s\) in (\d+) ms$/;
const totalLine = (n: number) => `[migrate] applied ${n} migration(s) in <ms> ms`;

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
  // The batch duration: ONE total line after the applied ones, rounded ms,
  // only when something was applied and a duration was measured.
  assert.deepEqual(migrationLogLines(j, new Set(["1000"]), new Set(["1000", "2000", "3000"]), 12.6), [
    "[migrate] applied 0001_b (when 1970-01-01T00:00:02.000Z)",
    "[migrate] applied 0002_c (when 1970-01-01T00:00:03.000Z)",
    "[migrate] applied 2 migration(s) in 13 ms",
  ]);
  assert.deepEqual(migrationLogLines(j, all, all, 40), ["[migrate] up to date (last: 0002_c)"], "no duration line when nothing applied");
  assert.deepEqual(migrationLogLines(j, new Set(), new Set(["1000"]), Number.NaN), [
    "[migrate] applied 0000_a (when 1970-01-01T00:00:01.000Z)",
  ], "no duration line without a finite duration");
  assert.deepEqual(migrationLogLines(j, new Set(), new Set(["9999"])), [
    "[migrate] log unavailable: 1 new bookkeeping row(s) match no journal entry",
  ]);
  assert.deepEqual(notAppliedLines(j, new Set(["1000", "3000"])), [
    "[migrate] WARNING not applied: 0001_b (when 1970-01-01T00:00:02.000Z)",
  ]);
  assert.deepEqual(notAppliedLines(j, all), []);
  // Equivalence (lib/migration-equivalence.mjs): strictly per tag, never on
  // a failed read (null columns).
  assert.deepEqual(Object.keys(MIGRATION_EQUIVALENCES).sort(), [
    "0014_add_personality_column",
    "0016_flashy_jamie_braddock",
    "0017_add_knowledge_box",
  ], "EXACTLY these three tags");
  const eq = [
    { tag: "0016_flashy_jamie_braddock", when: 1000 },
    { tag: "0001_b", when: 2000 },
  ];
  const cols = [
    { table_name: "agent_configs", column_name: "agent_name", data_type: "text" },
    { table_name: "agent_configs", column_name: "noise_reduction_level", data_type: "integer" },
  ];
  assert.deepEqual(notAppliedLines(eq, new Set(), cols), [
    "[migrate] equivalent: 0016_flashy_jamie_braddock (columns present)",
    "[migrate] WARNING not applied: 0001_b (when 1970-01-01T00:00:02.000Z)",
  ], "an entry silences only its own tag");
  assert.deepEqual(notAppliedLines(eq, new Set(), null), [
    "[migrate] WARNING not applied: 0016_flashy_jamie_braddock (when 1970-01-01T00:00:01.000Z); equivalence not verified: columns not verified (information_schema read failed)",
    "[migrate] WARNING not applied: 0001_b (when 1970-01-01T00:00:02.000Z)",
  ], "null columns (read failed) never silence");
  assert.deepEqual(equivalenceVerdict("0016_flashy_jamie_braddock", cols.slice(0, 1))?.problems, ["agent_configs.noise_reduction_level missing"]);
  assert.deepEqual(
    equivalenceVerdict("0016_flashy_jamie_braddock", [cols[0], { ...cols[1], data_type: "text" }])?.problems,
    ["agent_configs.noise_reduction_level has type text, expected integer"],
  );
  assert.equal(equivalenceVerdict("0001_b", cols), null, "no entry → null (as before)");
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
/** The [migrate] lines, the batch-duration line's ms normalised to "<ms>" (format asserted). */
const migrateLines = (lines: string[]) =>
  lines.filter((l) => l.startsWith("[migrate]")).map((l) => {
    const m = TOTAL_RE.exec(l);
    return m ? totalLine(Number(m[1])) : l;
  });
const print = (label: string, lines: string[]) => {
  const shown = lines.length > 6 ? [...lines.slice(0, 2), `  … ${lines.length - 4} more …`, ...lines.slice(-2)] : lines;
  console.log(`  ${label}:\n${shown.map((l) => `    ${l}`).join("\n")}`);
};

async function main() {
  const { default: postgres } = await import("postgres");
  const server = postgres(serverUrl!, { max: 1, onnotice: () => {} });
  for (const n of ["fresh", "upto", "fault_before", "fault_after", "prodshape"]) {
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
    assert.deepEqual(lines, [...JOURNAL.map(appliedLine), totalLine(JOURNAL.length), "[migrate] ok"]);
    assert.equal(lines.filter((l) => l.startsWith("[migrate] applied 0")).length, JOURNAL.length);
    assert.equal(r.lines.filter((l) => TOTAL_RE.test(l)).length, 1, "exactly one duration line, ms an integer");
    assert.deepEqual(await bookkeeping("fresh"), whens(JOURNAL), "created_at = journal when (the mapping)");
    print(`1 fresh (${JOURNAL.length} journal entries)`, lines);
  }

  // 1b. TYPES FROM THE REAL MIGRATIONS: on the fresh DB, information_schema
  //     shows every equivalence column with EXACTLY the expected data_type
  //     (so the table can never drift from what the SQL creates).
  {
    const sql = postgres(dbUrl("fresh"), { max: 1 });
    for (const [tag, e] of Object.entries(MIGRATION_EQUIVALENCES)) {
      for (const c of e.columns) {
        const rows = await sql<{ data_type: string; is_nullable: string; column_default: string | null }[]>`
          select data_type, is_nullable, column_default from information_schema.columns
          where table_schema = 'public' and table_name = ${c.table} and column_name = ${c.column}`;
        assert.equal(rows.length, 1, `${tag}: ${c.table}.${c.column} exists after a fresh migrate`);
        assert.equal(rows[0].data_type, c.dataType, `${tag}: ${c.table}.${c.column} type`);
        assert.equal(rows[0].is_nullable, "NO", `${tag}: ${c.table}.${c.column} NOT NULL`);
        console.log(`  1b ${tag}: ${c.table}.${c.column} ${rows[0].data_type} not null default ${rows[0].column_default}`);
      }
    }
    await sql.end();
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
    assert.deepEqual(migrateLines(pre.lines), [...head.map(appliedLine), totalLine(head.length), "[migrate] ok"]);
    assert.deepEqual(await bookkeeping("upto"), whens(head));

    const r = runMigrate("upto");
    assert.equal(r.status, 0, r.stderr);
    const lines = migrateLines(r.lines);
    assert.deepEqual(lines, [appliedLine(LAST), totalLine(1), "[migrate] ok"]);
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

  // 7. PROD SHAPE: fresh migrate, then the three tags' ledger rows deleted
  //    (their columns present) → three « equivalent » lines, no WARNING.
  {
    const pre = runMigrate("prodshape");
    assert.equal(pre.status, 0, pre.stderr);
    const tagOf = (t: string) => JOURNAL.find((e) => e.tag === t)!;
    const special = Object.keys(MIGRATION_EQUIVALENCES).map(tagOf);
    const unrelated = JOURNAL.find((e) => e.tag.startsWith("0030_"))!;
    const sql = postgres(dbUrl("prodshape"), { max: 1, onnotice: () => {} });
    for (const e of special) await sql`delete from drizzle.__drizzle_migrations where created_at = ${e.when}`;
    const upToDate = `[migrate] up to date (last: ${LAST.tag})`;
    const warn = (e: Entry) => `[migrate] WARNING not applied: ${e.tag} (when ${new Date(e.when).toISOString()})`;
    const equiv = (e: Entry) => `[migrate] equivalent: ${e.tag} (columns present)`;
    const [e14, e16, e17] = special;

    let r = runMigrate("prodshape");
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(migrateLines(r.lines), [upToDate, equiv(e14), equiv(e16), equiv(e17), "[migrate] ok"]);
    print("7 prod shape", migrateLines(r.lines));

    // 7b. One expected column dropped: 0016 warns naming it; 0014 / 0017 still equivalent.
    await sql`alter table agent_configs drop column noise_reduction_level`;
    r = runMigrate("prodshape");
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(migrateLines(r.lines), [
      upToDate,
      equiv(e14),
      `${warn(e16)}; equivalence not verified: agent_configs.noise_reduction_level missing`,
      equiv(e17),
      "[migrate] ok",
    ]);
    print("7b noise_reduction_level dropped", migrateLines(r.lines));
    await sql`alter table agent_configs add column noise_reduction_level integer default 8 not null`;

    // 7c. A wrong type: warns.
    await sql`alter table agent_configs alter column knowledge drop default`;
    await sql`alter table agent_configs alter column knowledge type text using knowledge::text`;
    r = runMigrate("prodshape");
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(migrateLines(r.lines), [
      upToDate,
      equiv(e14),
      equiv(e16),
      `${warn(e17)}; equivalence not verified: agent_configs.knowledge has type text, expected jsonb`,
      "[migrate] ok",
    ]);
    print("7c knowledge as text", migrateLines(r.lines));
    await sql`alter table agent_configs alter column knowledge type jsonb using knowledge::jsonb`;
    await sql`alter table agent_configs alter column knowledge set default '[]'::jsonb`;

    // 7d. A FOURTH, unrelated tag (no entry) missing from the ledger: still warns.
    const [row30] = await sql<{ hash: string }[]>`select hash from drizzle.__drizzle_migrations where created_at = ${unrelated.when}`;
    await sql`delete from drizzle.__drizzle_migrations where created_at = ${unrelated.when}`;
    r = runMigrate("prodshape");
    assert.equal(r.status, 0, r.stderr);
    const expected = [equiv(e14), equiv(e16), equiv(e17), warn(unrelated)].sort(
      (a, b) => JOURNAL.findIndex((e) => a.includes(e.tag)) - JOURNAL.findIndex((e) => b.includes(e.tag)),
    );
    assert.deepEqual(migrateLines(r.lines), [upToDate, ...expected, "[migrate] ok"]);
    print(`7d ${unrelated.tag} row removed`, migrateLines(r.lines));
    await sql`insert into drizzle.__drizzle_migrations (hash, created_at) values (${row30.hash}, ${unrelated.when})`;

    // 7e. The information_schema read failing (test seam): the 3 tags WARN.
    r = runMigrate("prodshape", { MIGRATE_LOG_TEST_FAULT: "equivalence" });
    assert.equal(r.status, 0, r.stderr);
    const nv = "; equivalence not verified: columns not verified (information_schema read failed)";
    assert.deepEqual(migrateLines(r.lines), [
      upToDate,
      "[migrate] equivalence check unavailable: injected test fault (equivalence)",
      `${warn(e14)}${nv}`,
      `${warn(e16)}${nv}`,
      `${warn(e17)}${nv}`,
      "[migrate] ok",
    ]);
    print("7e information_schema read failing", migrateLines(r.lines));

    // 7f. Prod-like env (NODE_ENV=production): the seam is inert, it migrates, exit 0.
    r = runMigrate("prodshape", { MIGRATE_LOG_TEST_FAULT: "equivalence", NODE_ENV: "production" });
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(migrateLines(r.lines), [upToDate, equiv(e14), equiv(e16), equiv(e17), "[migrate] ok"]);
    console.log("  7f NODE_ENV=production: seam inert, exit 0, three equivalent lines");

    // Read-only: the ledger still lacks the three rows (nothing was written).
    const left = await sql<{ n: number }[]>`select count(*)::int as n from drizzle.__drizzle_migrations where created_at in ${sql(special.map((e) => e.when))}`;
    assert.equal(left[0].n, 0, "no ledger write");
    await sql.end();
  }

  await server.end();
  console.log("ALL MIGRATE-LOG TESTS PASSED");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
