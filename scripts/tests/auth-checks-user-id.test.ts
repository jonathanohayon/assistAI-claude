// Every server-side session check tests the user id, never the mere
// existence of a session (GHSA-8fpg-xm3f-6cx3: an Auth.js configuration error
// could make existence-based checks fail open).
//   - in every file of app/, lib/, components/ and proxy.ts that calls
//     auth(), no check reads `session` / `session?.user` alone: a truthy
//     session object without a user id must never count as signed in;
//   - the scan really sees the known call sites (a guard that finds nothing
//     would pass for the wrong reason).
// lib/live-test/handler.ts tests a `deps.session()` that already returns null
// without a user id (lib/live-test/deps.ts): that file never calls auth().
// Run with:  npx tsx scripts/tests/auth-checks-user-id.test.ts

import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

const ROOT = path.resolve(__dirname, "..", "..");
let passed = 0;
function test(name: string, fn: () => void) {
  fn();
  passed++;
  console.log(`  ✓ ${name}`);
}

function sources(dir: string): string[] {
  return readdirSync(path.join(ROOT, dir), { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile() && /\.(ts|tsx)$/.test(e.name))
    .map((e) => path.join(e.parentPath ?? e.path, e.name));
}

const files = [...["app", "lib", "components"].flatMap(sources), path.join(ROOT, "proxy.ts")];
const CALLS_AUTH = /(^|[^\w.])auth\(\)/m;
const callers = files.filter((f) => CALLS_AUTH.test(readFileSync(f, "utf8")));

// Existence-only checks: `if (session)`, `if (!session)`, `!!session`,
// `Boolean(session)`, `session ?`, `session &&`, `session?.user)` / `?` / `&&`.
const EXISTENCE_ONLY = [
  /if\s*\(\s*!?\s*session\s*\)/,
  /!!\s*session\b(?!\?\.user\?\.id)/,
  /Boolean\(\s*session\s*\)/,
  /\bsession\s+\?\s|\bsession\s*&&/,
  /\bsession\?\.user\s*(\)|\?(?!\.)|&&|\|\|)/,
];

test("the scan sees the auth() call sites", () => {
  const rel = callers.map((f) => path.relative(ROOT, f).split(path.sep).join("/"));
  for (const known of ["app/[locale]/dashboard/layout.tsx", "app/[locale]/login/page.tsx", "app/[locale]/signup/page.tsx", "lib/api/auth-guards.ts"]) {
    assert.ok(rel.includes(known), `${known} is scanned`);
  }
  assert.ok(callers.length >= 25, `found ${callers.length} files calling auth()`);
});

test("no file calling auth() checks a session by existence alone", () => {
  const offenders: string[] = [];
  for (const f of callers) {
    readFileSync(f, "utf8").split("\n").forEach((line, i) => {
      if (/^\s*(\/\/|\*)/.test(line)) return;
      if (EXISTENCE_ONLY.some((re) => re.test(line))) offenders.push(`${path.relative(ROOT, f)}:${i + 1}: ${line.trim()}`);
    });
  }
  assert.deepEqual(offenders, []);
});

test("the patterns catch the unsafe forms and pass the safe ones", () => {
  const flagged = (line: string) => EXISTENCE_ONLY.some((re) => re.test(line));
  for (const bad of ["if (session) {", "if (!session) return;", "const ok = !!session;", "if (session?.user) redirect('/dashboard');", "Boolean(session)", "session ? a : b", "session && go()"]) {
    assert.equal(flagged(bad), true, `flagged: ${bad}`);
  }
  for (const good of ["if (!session?.user?.id) redirect('/login');", "if (session?.user?.id) {", "const own = session?.user?.id === r.userId;", "session?.user?.name ?? null", "session?: unknown;"]) {
    assert.equal(flagged(good), false, `allowed: ${good}`);
  }
});

console.log(`\n${passed} passed`);
