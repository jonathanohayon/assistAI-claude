// The opt-in `--numbers-dry` browser pass (scripts/lib/numbers-dry.mjs):
//   1. the runner parses the flag (exit 0 with --list); a misspelt flag is
//      refused (presence control); with --base-url it is refused (standalone
//      only: the runner restarts ITS server);
//   2. the default run's server env keeps prod's CONNECTOR_NUMBERS (absence
//      of "dry"), and the same sensor sees "dry" in the dry pass's env
//      (presence control); the runner builds the dry env ONLY inside the
//      flag's block, after the normal run;
//   3. only suite 93's number list gets dry: the suite env marker is set in
//      the dry pass alone, the dry pass runs that one suite, its time is not
//      the flows' (the ceiling), and suite 93 returns after numbersDryPass.
// No browser, no server, no DB. Run with:  npx tsx scripts/tests/browser-numbers-dry.test.ts
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";

import { NUMBERS_DRY_BANNER, NUMBERS_DRY_ENV, NUMBERS_DRY_FLAG, NUMBERS_DRY_SUITE, numbersDrySuiteEnv, numbersDrySuites, withNumbersDry } from "../lib/numbers-dry.mjs";
import { PROD_SWITCHES, withProdSwitches } from "../lib/prod-switches.mjs";
import { discoverBrowserSuites } from "../lib/test-discovery.mjs";

const ROOT = path.resolve(__dirname, "..", "..");
const RUNNER = path.join(ROOT, "scripts", "run-browser-suites.mjs");
const runner = readFileSync(RUNNER, "utf8");
const run = (...args: string[]) => spawnSync(process.execPath, [RUNNER, ...args], { cwd: ROOT, encoding: "utf8", env: { PATH: process.env.PATH, HOME: process.env.HOME } as unknown as NodeJS.ProcessEnv });

// ── 1. parsed ────────────────────────────────────────────────────────────────
{
  assert.equal(NUMBERS_DRY_FLAG, "--numbers-dry");
  const parsed = run(NUMBERS_DRY_FLAG, "--list");
  assert.equal(parsed.status, 0, `the flag is parsed (--list exits 0): ${parsed.stderr}`);
  const misspelt = run(`${NUMBERS_DRY_FLAG}x`, "--list");
  assert.equal(misspelt.status, 1, "presence: a misspelt flag is refused");
  assert.match(misspelt.stderr, /unknown argument: --numbers-dryx/);
  const baseUrl = run("--base-url", "http://localhost:1", "--database-url", "postgres://postgres@127.0.0.1:1/x", NUMBERS_DRY_FLAG);
  assert.equal(baseUrl.status, 1, "--numbers-dry with --base-url is refused");
  assert.match(baseUrl.stderr, /--numbers-dry is for standalone mode/);
  console.log("ok: --numbers-dry is parsed; a misspelt flag and the --base-url combination are refused");
}

// ── 2. the default env keeps prod's value; the dry env alone says dry ─────────
{
  const app = { NODE_ENV: "production" };
  const def = withProdSwitches(app);
  const dry = withNumbersDry(withProdSwitches(app));
  const isDry = (env: Record<string, string>) => env.CONNECTOR_NUMBERS === "dry";
  assert.equal(def.CONNECTOR_NUMBERS, PROD_SWITCHES.CONNECTOR_NUMBERS, "the default run: prod's CONNECTOR_NUMBERS");
  assert.ok(!isDry(def), "absence: the default run's env is not dry");
  assert.ok(isDry(dry), "presence: the same sensor sees the dry pass's env");
  for (const [k, v] of Object.entries(PROD_SWITCHES)) if (k !== "CONNECTOR_NUMBERS") assert.equal(dry[k], v, `the dry pass keeps prod's ${k}`);
  // The runner: the normal start uses prod's block alone; the dry env is built once, inside the flag's block.
  assert.match(runner, /await startServer\(base, \{ env: cleanEnv\(withProdSwitches\(appEnv\(base, databaseUrl\)\)\) \}\);/, "the normal start: prod's switches");
  /** The dry start: called once, inside the flag's block, and that block after the normal run. */
  const dryPlacementOk = (src: string): boolean => {
    const calls = (src.match(/withNumbersDry\(/g) ?? []).length;
    const normal = src.indexOf("const controlsHeld = await runSuites(chosen, false);");
    const gate = src.indexOf("if (opts.numbersDry && standalone && controlsHeld) {");
    const at = src.indexOf("withNumbersDry(withProdSwitches(appEnv(base, databaseUrl)))");
    const close = gate < 0 ? -1 : src.indexOf("\n  }\n", gate);
    return calls === 1 && normal > 0 && normal < gate && gate < at && at < close;
  };
  assert.ok(dryPlacementOk(runner), "the dry start sits inside the flag's block, after the normal run");
  // Presence: the same checker fails on an ungated dry start and on a second (default) dry start.
  assert.ok(!dryPlacementOk(runner.replace("if (opts.numbersDry && standalone && controlsHeld) {", "if (standalone) {")), "presence: an ungated dry start is caught");
  assert.ok(
    !dryPlacementOk(runner.replace("await startServer(base, { env: cleanEnv(withProdSwitches(appEnv(base, databaseUrl))) });", "await startServer(base, { env: cleanEnv(withNumbersDry(withProdSwitches(appEnv(base, databaseUrl)))) });")),
    "presence: a dry default start is caught",
  );
  assert.match(runner, /case NUMBERS_DRY_FLAG: opts\.numbersDry = true; break;/);
  assert.match(runner, /numbersDry: false \}/, "off by default");
  console.log("ok: the default run keeps prod's CONNECTOR_NUMBERS (absence + presence on the same sensor); the dry env is built only inside the flag's block, after the run");
}

// ── 3. only suite 93's number list gets dry ──────────────────────────────────
{
  assert.deepEqual(numbersDrySuiteEnv(false), {}, "the default run's suites: no dry marker");
  assert.deepEqual(numbersDrySuiteEnv(true), { [NUMBERS_DRY_ENV]: "1" }, "the dry pass: the marker");
  const suites = discoverBrowserSuites(ROOT) as { name: string; file: string; control: boolean }[];
  const dry = numbersDrySuites(suites);
  assert.deepEqual(dry.map((s: { file: string }) => s.file), ["scripts/tests/browser/93-public-landing.browser.test.ts"], "the dry pass runs suite 93 alone");
  assert.equal(NUMBERS_DRY_SUITE, "public-landing");
  // Presence: another suite name would select nothing (the filter is by name, not "everything").
  assert.equal(numbersDrySuites(suites.map((s) => ({ ...s, name: `${s.name}-x` }))).length, 0);
  assert.match(runner, /await runSuites\(numbersDrySuites\(suites\), true\);/);
  assert.match(runner, /\.\.\.numbersDrySuiteEnv\(dryPass\),/);
  assert.match(runner, /if \(!s\.control && !dryPass\) flowsMs \+= ms;/, "the dry pass's time is not the flows' (the ceiling)");
  const suite = readFileSync(path.join(ROOT, "scripts/tests/browser/93-public-landing.browser.test.ts"), "utf8");
  assert.match(suite, /if \(process\.env\[NUMBERS_DRY_ENV\] === "1"\) \{\n\s*await numbersDryPass\(VOX\);\n\s*return;\n\s*\}/, "suite 93: the dry pass runs ONLY the number list");
  assert.ok(suite.indexOf("await numbersDryPass(VOX);") < suite.indexOf("// ── (a) Settle under reduced motion"), "…before any other section");
  assert.match(suite, /console\.log\(NUMBERS_DRY_BANNER\);/);
  assert.match(runner, /NUMBERS_DRY_BANNER/);
  assert.equal(NUMBERS_DRY_BANNER, "numbers: dry (not prod's value)");
  console.log("ok: the marker only in the dry pass, suite 93 alone, its time outside the flows', and suite 93 runs only its number list there");
}
console.log("browser-numbers-dry: all passed");
