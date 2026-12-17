// The browser run's named passes (scripts/lib/browser-passes.mjs, VP 15/12):
//   1. the mapping: each pass is required by a representative path of its
//      area; an unrelated path requires none; an UNCLASSIFIED path and every
//      fail-safe class require ALL; mutants (an area / fail-safe / unrelated
//      entry removed) are seen RED by the same checker;
//   2. the CLI prints ONE `pass <name>` line per required pass, or `none`,
//      nothing else on stdout; a moving ref is refused (exit 2, stdout empty);
//      a full SHA reads the commits since it (in a throwaway git repo);
//   3. the runner: --pass is parsed (an unknown name refused), the default run
//      starts every flow, a pass alone starts only its suite, the suites get
//      the passes in their env;
//   4. the suites: the default run skips exactly the moved sections (suite 90's
//      he 390 save-dock walk and (c); suites 91 and 92 at he 1280) with one
//      line each, and runs them under --pass;
//   5. the README documents the passes and the rule.
// No browser, no server, no DB. Run with:  npx tsx scripts/tests/browser-passes.test.ts
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import {
  classifyPath,
  focusVisibleDockRuns,
  switchesComboRuns,
  DEFAULT_PASS,
  FAIL_SAFE,
  MAPPING,
  movedSkipLine,
  parsePassList,
  PASS_ENV,
  PASS_NAMES,
  PASSES,
  passFlowSuites,
  passSuiteEnv,
  requiredPasses,
  runsDefault,
  runsPass,
  tileOpenComboRuns,
  tileOpenPresenceRuns,
  tileOpenWritePresenceAt,
  UNRELATED,
} from "../lib/browser-passes.mjs";
import { discoverBrowserSuites } from "../lib/test-discovery.mjs";

const ROOT = path.resolve(__dirname, "..", "..");
type Mapping = typeof MAPPING;
const ALL = [...PASS_NAMES];

/** A representative path of each pass's area (the pages and routes its checks load). */
const AREA_EXAMPLES: Record<string, string[]> = {
  "save-dock": ["app/api/dashboard/account/route.ts", "app/[locale]/dashboard/my-agent/page.tsx", "app/[locale]/dashboard/config/tile-reveal.ts", "app/api/dashboard/config/route.ts", "lib/voice/samples.ts"],
  "rtl-desktop": ["app/api/dashboard/tile-toggles/route.ts", "app/api/dashboard/set-password/route.ts", "app/[locale]/dashboard/config-form.tsx", "components/dashboard/DashboardSidebar.tsx", "app/api/dashboard/channels/route.ts", "app/[locale]/login/page.tsx"],
};
/** One example per fail-safe entry (a new entry without an example is RED below). */
const FAIL_SAFE_EXAMPLES: Record<string, string> = {
  "scripts/lib/browser-passes.mjs": "scripts/lib/browser-passes.mjs",
  "scripts/browser-passes.mjs": "scripts/browser-passes.mjs",
  "scripts/tests/browser-passes.test.ts": "scripts/tests/browser-passes.test.ts",
  "**/*.css": "app/globals.css",
  "tailwind.config.*": "tailwind.config.ts",
  "postcss.config.*": "postcss.config.mjs",
  "**/layout.tsx": "app/[locale]/dashboard/calls/layout.tsx",
  "messages/**": "messages/he.json",
  "scripts/run-browser-suites.mjs": "scripts/run-browser-suites.mjs",
  "scripts/lib/browser-*": "scripts/lib/browser-lock.mjs",
  "scripts/tests/browser/**": "scripts/tests/browser/helpers.ts",
  "scripts/tests/browser-*.test.ts": "scripts/tests/browser-harness.test.ts",
};
/** One example per unrelated entry. */
const UNRELATED_EXAMPLES: Record<string, string> = {
  "docs/**": "docs/ops/runbook.md",
  "*.md": "README.md",
  "scripts/*-db.sh": "scripts/booking-hours-db.sh",
  "scripts/tests/*-db.test.ts": "scripts/tests/booking-hours-db.test.ts",
  "scripts/tests/*.test.ts": "scripts/tests/booking-hours.test.ts",
};
/** Paths no bucket names: ALL passes (fail-safe). */
const UNCLASSIFIED = ["app/[locale]/sales/page.tsx", "package.json", "next.config.ts", "app/api/cron/reminders/route.ts", "public/images/logo.png", "scripts/migrate.mjs"];

/** The checker: [] when the mapping answers every example as expected; else the problems. */
function mappingProblems(m: Mapping): string[] {
  const p: string[] = [];
  const all = Object.keys(m.passes);
  for (const [pass, files] of Object.entries(AREA_EXAMPLES)) {
    for (const f of files) {
      const c = classifyPath(f, m);
      if (c.bucket !== "area" || !c.passes.includes(pass)) p.push(`${f}: want the area of ${pass}, got ${c.bucket} → ${c.passes.join(",") || "none"}`);
      if (!requiredPasses([f], m).includes(pass)) p.push(`${f}: requiredPasses lacks ${pass}`);
    }
  }
  for (const e of FAIL_SAFE) {
    const f = FAIL_SAFE_EXAMPLES[e.pattern];
    if (!f) {
      p.push(`fail-safe ${e.pattern}: no example in this test`);
      continue;
    }
    const c = classifyPath(f, m);
    if (c.bucket !== "fail-safe") p.push(`${f}: want fail-safe, got ${c.bucket}`);
    if (JSON.stringify(requiredPasses([f], m)) !== JSON.stringify(all)) p.push(`${f}: want every pass, got ${requiredPasses([f], m).join(",") || "none"}`);
  }
  for (const e of UNRELATED) {
    const f = UNRELATED_EXAMPLES[e.pattern];
    if (!f) {
      p.push(`unrelated ${e.pattern}: no example in this test`);
      continue;
    }
    const c = classifyPath(f, m);
    if (c.bucket !== "unrelated" || requiredPasses([f], m).length) p.push(`${f}: want unrelated → none, got ${c.bucket} → ${requiredPasses([f], m).join(",") || "none"}`);
  }
  for (const f of UNCLASSIFIED) {
    const c = classifyPath(f, m);
    if (c.bucket !== "unclassified" || JSON.stringify(requiredPasses([f], m)) !== JSON.stringify(all)) p.push(`${f}: want unclassified → every pass, got ${c.bucket} → ${c.passes.join(",") || "none"}`);
  }
  return p;
}

// ── 1. the mapping ───────────────────────────────────────────────────────────
{
  assert.deepEqual(ALL, ["save-dock", "rtl-desktop"], "the named passes");
  assert.deepEqual(mappingProblems(MAPPING), [], "the mapping answers every example");
  assert.deepEqual(requiredPasses([]), [], "no change → none");
  assert.deepEqual(requiredPasses(["docs/x.md", "README.md", "scripts/tests/calls-page.test.ts"]), [], "only unrelated paths → none");
  assert.deepEqual(requiredPasses(["README.md", "app/[locale]/sales/page.tsx"]), ALL, "one unclassified path among unrelated ones → every pass");
  // Precedence: a fail-safe path inside an unrelated pattern stays fail-safe (the harness' own README; its unit tests).
  assert.equal(classifyPath("scripts/tests/browser/README.md").bucket, "fail-safe");
  assert.equal(classifyPath("scripts/tests/browser-harness.test.ts").bucket, "fail-safe");
  // A layout inside an area: fail-safe first.
  assert.equal(classifyPath("app/[locale]/dashboard/layout.tsx").bucket, "fail-safe");
  // The routes only suite 92's he 1280 pages reach (settings, clients): rtl-desktop alone.
  assert.deepEqual(requiredPasses(["app/api/dashboard/tile-toggles/route.ts"]), ["rtl-desktop"], "a switches-only route → rtl-desktop alone");
  assert.deepEqual(requiredPasses(["app/api/dashboard/company-sheet/route.ts"]), ALL, "a /my-agent route (round-2 walk) → both");
  // drizzle/** is in the area (the page reaches drizzle/meta/_journal.json), never unrelated.
  assert.equal(classifyPath("drizzle/0099_x.sql").bucket, "area");
  console.log(`ok: the mapping: ${Object.values(AREA_EXAMPLES).flat().length} area paths → their pass, ${FAIL_SAFE.length} fail-safe classes → all, ${UNRELATED.length} unrelated classes → none, ${UNCLASSIFIED.length} unclassified → all`);
}

// ── 1b. mutants: the same checker is RED on each ─────────────────────────────
{
  const withoutArea = (pass: string, entry: string): Mapping => ({
    ...MAPPING,
    passes: { ...MAPPING.passes, [pass]: { ...MAPPING.passes[pass as keyof typeof PASSES], areas: MAPPING.passes[pass as keyof typeof PASSES].areas.filter((a: string) => a !== entry) } },
  });
  const mutants: [string, Mapping][] = [
    ["save-dock without app/[locale]/dashboard/**", withoutArea("save-dock", "app/[locale]/dashboard/**")],
    ["rtl-desktop without app/api/dashboard/channels/**", withoutArea("rtl-desktop", "app/api/dashboard/channels/**")],
    ["rtl-desktop without app/[locale]/login/**", withoutArea("rtl-desktop", "app/[locale]/login/**")],
    ["rtl-desktop without app/api/dashboard/tile-toggles/**", withoutArea("rtl-desktop", "app/api/dashboard/tile-toggles/**")],
    ["save-dock without app/api/dashboard/account/**", withoutArea("save-dock", "app/api/dashboard/account/**")],
    ["no fail-safe messages/**", { ...MAPPING, failSafe: FAIL_SAFE.filter((e) => e.pattern !== "messages/**") }],
    ["no fail-safe **/*.css", { ...MAPPING, failSafe: FAIL_SAFE.filter((e) => e.pattern !== "**/*.css") }],
    ["no unrelated docs/**", { ...MAPPING, unrelated: UNRELATED.filter((e) => e.pattern !== "docs/**") }],
    ["lib/** made unrelated", { ...MAPPING, unrelated: [...UNRELATED, { pattern: "lib/**", reason: "planted" }] }],
  ];
  for (const [name, m] of mutants) assert.ok(mappingProblems(m).length > 0, `mutant « ${name} »: the checker must be RED, it passed`);
  console.log(`ok: ${mutants.length} mutants of the mapping (an area / fail-safe / unrelated entry removed or planted) are RED`);
}

// ── 2. the CLI ───────────────────────────────────────────────────────────────
{
  const cli = (...args: string[]) => spawnSync(process.execPath, [path.join(ROOT, "scripts", "browser-passes.mjs"), ...args], { cwd: ROOT, encoding: "utf8" });
  const both = cli("--files", "app/[locale]/dashboard/config-form.tsx", "README.md");
  assert.equal(both.status, 0, both.stderr);
  assert.equal(both.stdout, "pass save-dock\npass rtl-desktop\n", "one parseable line per pass, nothing else");
  assert.match(both.stderr, /README\.md: unrelated → none/, "the reasons go to stderr");
  const none = cli("--files", "docs/a.md", "scripts/booking-hours-db.sh");
  assert.equal(none.status, 0, none.stderr);
  assert.equal(none.stdout, "none\n", "nothing required → the single line none");
  const moving = cli("origin/main");
  assert.equal(moving.status, 2, "a moving ref is refused");
  assert.equal(moving.stdout, "", "a refusal prints nothing on stdout");
  assert.match(moving.stderr, /full 40-hex commit SHA/);
  const unknown = cli("0".repeat(40));
  assert.equal(unknown.status, 2, "an unknown SHA: the diff fails, exit 2");
  assert.equal(unknown.stdout, "", "and nothing on stdout");

  // The SHA path, in a throwaway git repo holding a copy of the CLI and its module.
  const repo = mkdtempSync(path.join(os.tmpdir(), "browser-passes-"));
  try {
    const git = (...a: string[]) => {
      const r = spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", ...a], { cwd: repo, encoding: "utf8" });
      assert.equal(r.status, 0, `git ${a.join(" ")}: ${r.stderr}`);
      return r.stdout.trim();
    };
    const put = (rel: string, text: string) => {
      mkdirSync(path.dirname(path.join(repo, rel)), { recursive: true });
      writeFileSync(path.join(repo, rel), text);
    };
    put("scripts/browser-passes.mjs", readFileSync(path.join(ROOT, "scripts", "browser-passes.mjs"), "utf8"));
    put("scripts/lib/browser-passes.mjs", readFileSync(path.join(ROOT, "scripts", "lib", "browser-passes.mjs"), "utf8"));
    git("init", "-q");
    git("add", "-A");
    git("commit", "-q", "-m", "base");
    const base = git("log", "-1", "--format=%H");
    const cliIn = (sha: string) => spawnSync(process.execPath, [path.join(repo, "scripts", "browser-passes.mjs"), sha], { cwd: repo, encoding: "utf8" });
    assert.equal(cliIn(base).stdout, "none\n", "no commit since the base → none");
    put("docs/notes.md", "x\n");
    put("scripts/booking-hours-db.sh", "x\n");
    git("add", "-A");
    git("commit", "-q", "-m", "unrelated");
    const r1 = cliIn(base);
    assert.equal(r1.status, 0, r1.stderr);
    assert.equal(r1.stdout, "none\n", "only unrelated commits → none");
    put("app/[locale]/dashboard/config/tile-size.ts", "x\n");
    git("add", "-A");
    git("commit", "-q", "-m", "area");
    const r2 = cliIn(base);
    assert.equal(r2.stdout, "pass save-dock\npass rtl-desktop\n", "a commit in the area → its passes");
    assert.match(r2.stderr, /3 changed file\(s\)/);
  } finally {
    rmSync(repo, { recursive: true, force: true });
  }
  console.log("ok: the CLI prints `pass <name>` lines or `none` on stdout only; a moving ref and an unknown SHA are refused (exit 2, stdout empty); a full SHA reads the commits since it (throwaway repo)");
}

// ── 3. the runner ────────────────────────────────────────────────────────────
{
  const RUNNER = path.join(ROOT, "scripts", "run-browser-suites.mjs");
  const run = (...args: string[]) => spawnSync(process.execPath, [RUNNER, ...args], { cwd: ROOT, encoding: "utf8", env: { PATH: process.env.PATH, HOME: process.env.HOME } as unknown as NodeJS.ProcessEnv });
  for (const v of ["save-dock", "rtl-desktop", "all", "default,save-dock"]) {
    const r = run("--pass", v, "--list");
    assert.equal(r.status, 0, `--pass ${v} is parsed: ${r.stderr}`);
  }
  const bad = run("--pass", "landing", "--list");
  assert.equal(bad.status, 1, "presence: an unknown pass is refused");
  assert.match(bad.stderr, /unknown browser pass: landing/);
  assert.deepEqual(parsePassList("all"), ALL);
  assert.deepEqual(parsePassList("rtl-desktop,default"), [DEFAULT_PASS, "rtl-desktop"], "ordered, the default first");
  assert.throws(() => parsePassList(""), /needs a pass name/);

  const flows = discoverBrowserSuites(ROOT).filter((s: { control: boolean }) => !s.control);
  for (const [n, p] of Object.entries(PASSES)) assert.ok((p.suites.every((x: string) => flows.some((s: { name: string }) => s.name === x))), `the pass ${n}'s suites ${p.suites.join(", ")} are flow suites`);
  const names = (sel: string[]) => passFlowSuites(flows, sel).map((s: { name: string }) => s.name);
  assert.deepEqual(names([DEFAULT_PASS]), flows.map((s: { name: string }) => s.name), "the default run starts every flow");
  assert.deepEqual(names(["save-dock"]), ["focus-visible"], "--pass save-dock starts suite 90 alone");
  assert.deepEqual(names(["rtl-desktop"]), ["tile-open", "switches"], "--pass rtl-desktop starts suites 91 and 92 alone");
  assert.deepEqual(names(ALL), ["focus-visible", "tile-open", "switches"]);
  // Each pass's moved sections, named as their timing lines name them.
  const startsAs = (got: string[], want: string[]) => got.length === want.length && got.every((x, k) => x.startsWith(want[k]));
  assert.ok(startsAs(PASSES["save-dock"].sections, ["focus-visible · he · 390 save-dock walk (", "focus-visible · (c) landings ("]), `save-dock's sections: ${PASSES["save-dock"].sections.join(" | ")}`);
  assert.ok(startsAs(PASSES["rtl-desktop"].sections, ["tile-open · 2. he 1280 (", "tile-open · 3. he 1280 normal motion", "switches · he 1280 (one pass)"]), `rtl-desktop's sections: ${PASSES["rtl-desktop"].sections.join(" | ")}`);
  assert.deepEqual(passSuiteEnv(["save-dock"]), { [PASS_ENV]: "save-dock" });

  const src = readFileSync(RUNNER, "utf8");
  assert.match(src, /passes: \[DEFAULT_PASS\], numbersDry: false \}/, "the default: the default pass alone");
  assert.match(src, /\.\.\.passSuiteEnv\(opts\.passes\),/, "every suite gets the run's passes");
  assert.match(src, /const chosen = suites\.filter\(\(s\) => s\.control \|\| \(passFlows\.includes\(s\)/, "the controls always run; the flows are the passes'");
  console.log("ok: the runner parses --pass (an unknown name refused), starts every flow by default and a pass's suite alone under --pass, and hands the passes to the suites");
}

// ── 4. the suites skip exactly the moved sections by default, and run them under --pass ──
{
  const env = (v?: string) => (v ? { [PASS_ENV]: v } : {}) as NodeJS.ProcessEnv;
  // The default run (no env).
  assert.ok(runsDefault(env()) && !runsPass("save-dock", env()) && !runsPass("rtl-desktop", env()), "default: the default sections only");
  assert.ok(!runsDefault(env("save-dock")) && runsPass("save-dock", env("save-dock")), "--pass save-dock: its sections only");
  const combos = (v?: string) =>
    (["fr", "he"] as const).flatMap((l) => ([390, 1280] as const).filter((w) => tileOpenComboRuns(l, w, env(v))).map((w) => `${l} ${w}`));
  assert.deepEqual(combos(), ["fr 390", "fr 1280", "he 390"], "default: suite 91 runs every combo but he 1280 (he 390 stays)");
  assert.deepEqual(combos("rtl-desktop"), ["he 1280"], "--pass rtl-desktop: he 1280 alone");
  assert.deepEqual(combos("default,rtl-desktop"), ["fr 390", "fr 1280", "he 390", "he 1280"]);
  assert.deepEqual(combos("save-dock"), [], "--pass save-dock: no suite 91 combo");
  assert.ok(tileOpenPresenceRuns(env()) && tileOpenPresenceRuns(env("rtl-desktop")) && !tileOpenPresenceRuns(env("save-dock")), "suite 91's presence controls: default and rtl-desktop");
  assert.ok(tileOpenWritePresenceAt("fr", 390, env()) && !tileOpenWritePresenceAt("he", 1280, env()), "default: the write plants at fr 390");
  assert.ok(tileOpenWritePresenceAt("he", 1280, env("rtl-desktop")) && !tileOpenWritePresenceAt("fr", 390, env("rtl-desktop")), "the pass alone: the write plants at he 1280");
  assert.match(movedSkipLine("save-dock", "X"), /^skipped: X: moved to the pass « save-dock » \(npm run test:browser -- --pass save-dock;/);

  // Suite 90: (c) is gated by runsPass("save-dock"), its else branch prints the ONE skip line; the default sections by runsDefault().
  const s90 = readFileSync(path.join(ROOT, "scripts", "tests", "browser", "90-focus-visible.browser.test.ts"), "utf8");
  assert.equal((s90.match(/await landingCheck\(/g) ?? []).length, 1, "suite 90 calls (c) once");
  const gate = s90.indexOf('if (runsPass("save-dock")) {');
  const call = s90.indexOf("await landingCheck(");
  const skip = s90.indexOf('console.log(movedSkipLine("save-dock", LANDINGS_SECTION));');
  assert.ok(gate > 0 && gate < call && call < skip, "suite 90: (c) inside the landings gate, the skip line in its else");
  assert.match(s90, /runsDefault\(\) \? await defaultSections\(accounts\) : null/, "suite 90: the default sections gated by the default pass");
  assert.equal((s90.match(/movedSkipLine\(/g) ?? []).length, 2, "suite 90: two skip lines ((c) and the he 390 save-dock walk)");
  assert.match(s90, /if \(focusVisibleDockRuns\(l\)\) \{\n\s+await dockCheck\(l, accounts\[i\]\);\n\s+timing\(dockSection\(l\)\);\n\s+\} else console\.log\(movedSkipLine\("save-dock", dockSection\(l\)\)\);/, "suite 90: the 390 save-dock walk per locale through focusVisibleDockRuns, one skip line");
  assert.match(s90, /if \(!runsDefault\(\) && focusVisibleDockRuns\("he"\)\) \{\n\s+await dockCheck\("he"/, "suite 90: --pass save-dock alone runs the he 390 walk");
  assert.ok(runsDefault(env()) && focusVisibleDockRuns("fr", env()) && !focusVisibleDockRuns("he", env()), "default: the fr 390 save-dock walk only");
  assert.ok(focusVisibleDockRuns("he", env("save-dock")) && !focusVisibleDockRuns("fr", env("save-dock")), "--pass save-dock: the he 390 walk only");

  // Suite 92: the combos through switchesComboRuns, one skip line for he 1280; the reach floor counts the combos run.
  const s92 = readFileSync(path.join(ROOT, "scripts", "tests", "browser", "92-switches.browser.test.ts"), "utf8");
  assert.match(s92, /if \(switchesComboRuns\(l, w\)\) return true;\n\s+if \(isRtlDesktop\(l, w\)\) console\.log\(movedSkipLine\("rtl-desktop", `switches · /, "suite 92: he 1280 skipped with one line");
  assert.match(s92, /for \(const \{ l, w, full, presence: probe \} of combos\)/, "suite 92 loops over the selected combos");
  assert.match(s92, /reached >= combos\.length \* 14/, "suite 92: the floor counts the combos run");
  const swCombos = (v?: string) => (["fr", "he"] as const).flatMap((l) => ([390, 1280] as const).filter((w) => switchesComboRuns(l, w, env(v))).map((w) => `${l} ${w}`));
  assert.deepEqual(swCombos(), ["fr 390", "fr 1280", "he 390"], "default: suite 92 keeps fr 390, fr 1280, he 390");
  assert.deepEqual(swCombos("rtl-desktop"), ["he 1280"], "--pass rtl-desktop: suite 92's he 1280 alone");

  // Suite 91: sections 2 and 3 select their combos through tileOpenComboRuns, each with one skip line for he 1280.
  const s91 = readFileSync(path.join(ROOT, "scripts", "tests", "browser", "91-tile-open.browser.test.ts"), "utf8");
  assert.match(s91, /const comboRuns = \(l: Locale, w: Width\) => tileOpenComboRuns\(l, w\);/);
  assert.match(s91, /if \(!comboRuns\(l, w\)\) \{\n\s+if \(isRtlDesktop\(l, w\)\) console\.log\(movedSkipLine\("rtl-desktop", `tile-open · 2\./, "section 2: skipped combos, one line for he 1280");
  assert.match(s91, /if \(plantOld \? !PRESENCE_RUNS : !comboRuns\(l, w\)\) \{\n\s+if \(!plantOld && isRtlDesktop\(l, w\)\) console\.log\(movedSkipLine\("rtl-desktop", `tile-open · 3\./, "section 3: the same");
  assert.equal((s91.match(/movedSkipLine\(/g) ?? []).length, 2, "suite 91: two skip lines (sections 2 and 3)");
  assert.match(s91, /\/\/ ── 1\. Presence controls \(fr 390\) ─+\n\s+if \(PRESENCE_RUNS\) \{/, "section 1 runs with the default run and with the pass");
  assert.equal((s91.match(/if \(writePresenceHere\(l, w\)\) \{/g) ?? []).length, 2, "both write plants follow writePresenceHere");
  console.log("ok: the default run skips exactly suite 90's (c) and suite 91's he 1280 (one line each); --pass runs them, with their presence controls");
}

// ── 5. the README ────────────────────────────────────────────────────────────
{
  const readme = readFileSync(path.join(ROOT, "scripts", "tests", "browser", "README.md"), "utf8");
  for (const n of ALL) assert.ok(readme.includes(`| \`${n}\` |`), `the README's table lists ${n}`);
  assert.ok(readme.includes("a PR touching a pass's area runs that pass before merge"), "the README states the rule");
  assert.ok(readme.includes("most FE PRs\nrun BOTH passes before merge"), "the README states the consequence: most FE PRs run both passes");
  assert.ok(readme.includes("RTL on phone stays in the default run through tile-open's HE 390"), "the README: RTL on a phone stays in the default run");
  assert.ok(readme.includes("node scripts/browser-passes.mjs <base-sha>"), "the README gives the CLI");
  assert.ok(readme.includes("CI's per-group ceiling stays 300 s"), "the README keeps CI's 300 s per-group ceiling");
  assert.ok(!readme.includes("the ceiling\nstays 300 s"), "the old summed-ceiling wording is gone (VP 17/12)");
  console.log("ok: the README documents the passes, the CLI and the rule");
}
