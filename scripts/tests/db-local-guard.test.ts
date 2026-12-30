// The human-run DB scripts (db:push, db:migrate, db:studio, db:seed) refuse a
// non-local DATABASE_URL (scripts/db-local-guard.mjs) without printing it;
// a local URL runs the command (spawn STUBBED: drizzle-kit never runs here).
// And the guard is NEVER on the start / build path: production starts with
// `node scripts/migrate.mjs && next start` against its own (remote) database,
// so migrate.mjs's import graph must never reach the guard, and the "start" /
// "build" strings stay exactly as on main. Mock URLs only.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";

import { isLocalDatabaseUrl, runGuarded } from "../db-local-guard.mjs";

const ROOT = new URL("../../", import.meta.url).pathname;
const pkg = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")) as { scripts: Record<string, string> };
const REMOTE = "postgres://mockuser:mock-secret-pw@db.example.com:5432/mockdb";

// 1. The URL classifier.
{
  for (const u of [
    "postgres://u:p@localhost:5432/x",
    "postgresql://u:p@127.0.0.1/x",
    "postgres://u:p@[::1]:5432/x",
    "postgres:///x?host=/var/run/postgresql",
    "postgres://u@localhost/x?host=/tmp",
  ]) assert.equal(isLocalDatabaseUrl(u), true, `local: ${u}`);
  for (const u of [
    REMOTE,
    "postgres://u:p@localhost.example.com/x",
    "postgres://u:p@127.0.0.1.nip.io/x",
    "postgres://u:p@localhost/x?host=db.example.com",
    "postgres://u:p@localhost,db.example.com/x",
    "postgres://u@/x",
    "mysql://u:p@localhost/x",
    "not a url",
    "",
    undefined,
  ]) assert.equal(isLocalDatabaseUrl(u), false, `refused: ${u}`);
  console.log("ok: only localhost / 127.0.0.1 / ::1 / socket paths are local");
}

// 2. runGuarded with a stubbed spawn: refused → 1, never spawns, never prints
//    the URL; local → spawns the exact command, returns its status.
{
  const calls: string[][] = [];
  const spawn = ((cmd: string, args: string[]) => {
    calls.push([cmd, ...args]);
    return { status: 7 };
  }) as unknown as typeof spawnSync;
  const logs: string[] = [];
  const log = (m: string) => logs.push(m);
  assert.equal(runGuarded(["drizzle-kit", "push"], { env: { DATABASE_URL: REMOTE }, spawn, log }), 1);
  assert.equal(runGuarded(["drizzle-kit", "push"], { env: {}, spawn, log }), 1, "unset → refused");
  assert.deepEqual(calls, [], "never spawned");
  assert.ok(logs.every((l) => !l.includes("mock-secret-pw") && !l.includes("db.example.com") && !l.includes("mockuser")));
  assert.match(logs[0], /refused/);
  assert.equal(
    runGuarded(["drizzle-kit", "push"], { env: { DATABASE_URL: "postgres://u:p@127.0.0.1:5432/x" }, spawn, log }),
    7,
    "local → the command's own exit code",
  );
  assert.deepEqual(calls, [["drizzle-kit", "push"]]);
  console.log("ok: refused without spawning or printing the URL; local runs the command");
}

// 3. The REAL npm scripts with a remote URL: exit 1 BEFORE drizzle-kit / tsx
//    start (the guard refuses first), the URL / password never printed.
{
  const guarded = ["db:push", "db:migrate", "db:studio", "db:seed"];
  for (const s of guarded) assert.match(pkg.scripts[s], /^node scripts\/db-local-guard\.mjs /, `${s} is guarded`);
  assert.equal(pkg.scripts["db:generate"], "drizzle-kit generate", "db:generate writes files only: unguarded");
  for (const s of guarded) {
    const r = spawnSync("npm", ["run", "--silent", s], {
      cwd: ROOT,
      env: { PATH: process.env.PATH ?? "", HOME: process.env.HOME ?? "", DATABASE_URL: REMOTE } as unknown as NodeJS.ProcessEnv,
      encoding: "utf8",
      timeout: 60_000,
    });
    const out = `${r.stdout}${r.stderr}`;
    assert.equal(r.status, 1, `${s}: exit 1 (${out})`);
    assert.match(out, /\[db-local-guard\] refused/, s);
    assert.ok(!out.includes("mock-secret-pw") && !out.includes("db.example.com"), `${s}: URL never printed`);
  }
  console.log(`ok: ${guarded.join(", ")} refuse a remote URL (exit 1, URL never printed)`);
}

// 4. The start / build path never reaches the guard.
{
  // On main (fix/migration-equivalence is from 5936429c): exact strings.
  assert.equal(pkg.scripts.start, "node scripts/migrate.mjs && next start");
  assert.equal(pkg.scripts.build, "node scripts/check-dev-only.mjs && node scripts/patch-postgres.mjs && next build && node scripts/patch-postgres.mjs --built");
  // No Railway / Docker / nixpacks override of the start command in the repo.
  for (const f of ["railway.json", "railway.toml", "nixpacks.toml", "Dockerfile", "Procfile"]) {
    assert.ok(!existsSync(join(ROOT, f)), `${f} absent: package.json "start" is the start command`);
  }
  // migrate.mjs's relative import graph (static and dynamic imports).
  const seen = new Set<string>();
  const walk = (file: string) => {
    if (seen.has(file)) return;
    seen.add(file);
    const src = readFileSync(file, "utf8");
    for (const m of src.matchAll(/(?:from\s+|import\s*\(\s*)["'](\.{1,2}\/[^"']+)["']/g)) walk(resolve(dirname(file), m[1]));
  };
  walk(join(ROOT, "scripts/migrate.mjs"));
  walk(join(ROOT, "scripts/check-dev-only.mjs"));
  const graph = [...seen].map((f) => relative(ROOT, f));
  assert.ok(graph.includes("scripts/lib/migrate-log.mjs") && graph.includes("lib/migration-equivalence.mjs"), graph.join(","));
  assert.ok(!graph.some((f) => f.includes("db-local-guard")), `start/build graph: ${graph.join(", ")}`);
  // Nothing in the app or scripts imports the guard (only package.json runs it).
  const offenders: string[] = [];
  const scan = (dir: string) => {
    for (const n of readdirSync(dir)) {
      if (n === "node_modules" || n.startsWith(".")) continue;
      const p = join(dir, n);
      if (statSync(p).isDirectory()) scan(p);
      else if (/\.(m?[jt]sx?|sh)$/.test(n) && !p.endsWith("db-local-guard.mjs") && !p.endsWith("db-local-guard.test.ts")) {
        if (readFileSync(p, "utf8").includes("db-local-guard")) offenders.push(relative(ROOT, p));
      }
    }
  };
  for (const d of ["app", "lib", "scripts", "components"]) if (existsSync(join(ROOT, d))) scan(join(ROOT, d));
  assert.deepEqual(offenders, [], "no file imports or runs the guard");
  console.log(`ok: start/build unchanged, their import graph (${graph.length} files) never reaches the guard`);
}

console.log("ALL DB-LOCAL-GUARD TESTS PASSED");
