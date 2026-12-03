// Source guard: the first customer's weekday-to-centre rule (lib/schedule.ts:
// Monday one town, Wednesday another, every other day a third) is gone and
// stays gone. Opening hours are per place now (the tenant's company sheet);
// the calendar routes resolve the place through lib/booking-place.ts only.
//
//   1. lib/schedule.ts does not exist.
//   2. No file under app/, lib/ or components/ imports "@/lib/schedule" (any
//      spelling: alias, relative, dynamic import, require, re-export).
//   3. No file there names the rule's functions or that customer's towns.
//
// Run with:  npx tsx scripts/tests/calendar-no-schedule-import.test.ts

import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

const ROOT = path.join(__dirname, "..", "..");
const DIRS = ["app", "lib", "components"].map((d) => path.join(ROOT, d));
const SCHEDULE = path.join(ROOT, "lib", "schedule");

// 1. The file is deleted (every extension a module could have).
for (const ext of [".ts", ".tsx", ".js", ".mjs", ".cjs"]) {
  assert.ok(!existsSync(SCHEDULE + ext), `lib/schedule${ext} exists again`);
}
assert.ok(!existsSync(path.join(SCHEDULE, "index.ts")), "lib/schedule/index.ts exists");

function walk(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const p = path.join(dir, name);
    if (statSync(p).isDirectory()) out.push(...walk(p));
    else if (/\.(ts|tsx|js|jsx|mjs|cjs|json)$/.test(name)) out.push(p);
  }
  return out;
}

// Every module specifier: import/export ... from "x", import("x"), require("x").
const SPECIFIER = /(?:from\s*|import\s*\(\s*|require\s*\(\s*|import\s+)["']([^"']+)["']/g;

function importsSchedule(file: string, src: string): boolean {
  for (const m of src.matchAll(SPECIFIER)) {
    const spec = m[1];
    let target: string | null = null;
    if (spec.startsWith("@/")) target = path.join(ROOT, spec.slice(2));
    else if (spec.startsWith(".")) target = path.resolve(path.dirname(file), spec);
    if (target && target.replace(/\.(ts|tsx|js)$/, "").replace(/\/index$/, "") === SCHEDULE) return true;
  }
  return false;
}

// The rule's function names and the first customer's centres (fr/en/he).
const NAMES = /centerForDate|nextDatesForCenter|ashdod|natan[iy]a|netan[iy]a|אשדוד|נתניה/i;

// The matchers themselves: every way of writing the import is caught.
const fake = path.join(ROOT, "app", "api", "calendar", "x", "route.ts");
for (const src of [
  'import { centerForDate } from "@/lib/schedule";',
  "import type { Center } from '@/lib/schedule';",
  'export { labelFor } from "@/lib/schedule.ts";',
  'const s = await import("@/lib/schedule");',
  'import { x } from "../../../../lib/schedule";',
  'const s = require("../../../../lib/schedule");',
]) assert.ok(importsSchedule(fake, src), src);
for (const src of ['import { x } from "@/lib/schedule-change";', 'import { x } from "@/lib/booking-place";'])
  assert.ok(!importsSchedule(fake, src), src);
for (const s of ["centerForDate(d)", "nextDatesForCenter(c)", "Ashdod", "NATANYA", "Netanya", "netania", "אשדוד", "נתניה"])
  assert.match(s, NAMES, s);
for (const s of ["schedule", "lib/schedule-change", "Mock Studio", "todayJerusalem"]) assert.doesNotMatch(s, NAMES, s);

const files = DIRS.flatMap(walk);
assert.ok(files.some((f) => f.endsWith(path.join("calendar", "book", "route.ts"))), "walk reached the calendar routes");
assert.ok(files.some((f) => f.endsWith(path.join("lib", "booking-place.ts"))), "walk reached lib/");
assert.ok(files.some((f) => f.includes(`${path.sep}components${path.sep}`)), "walk reached components/");

// 2. No import.
const importers = files.filter((f) => importsSchedule(f, readFileSync(f, "utf8"))).map((f) => path.relative(ROOT, f));
assert.deepEqual(importers, [], `files importing lib/schedule: ${importers.join(", ")}`);

// 3. No name.
const naming = files
  .filter((f) => NAMES.test(readFileSync(f, "utf8")))
  .map((f) => `${path.relative(ROOT, f)} (${readFileSync(f, "utf8").match(NAMES)![0]})`);
assert.deepEqual(naming, [], `files naming the old rule or its towns: ${naming.join(", ")}`);

console.log(`calendar-no-schedule-import: lib/schedule.ts gone; ${files.length} files under app/ lib/ components/, none imports or names it`);
