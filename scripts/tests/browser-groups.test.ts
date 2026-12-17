// The browser suites' CI groups and the timing rule (VP 17/12), WITHOUT a browser:
//   1. ONE source: the group → suites map is defined in scripts/lib/browser-groups.mjs
//      only; the CI script and the runner read it; CI's matrix lists the same groups
//      (presence: a planted map in the shell script is seen by the same checker);
//   2. the CI check: the real tree passes; planted mutants (a flow in 0 groups, in 2,
//      a group naming a non-flow) are RED, through the pure function and the CLI;
//   3. --group: the right suites (repeatable, comma list), an unknown group and
//      --group with --only refused with a clear sentence;
//   4. the 120 s local failure sentence, the 150 s CI alert line, the load warning;
//   5. the help text and the README state the rule.
// No browser, no server, no DB. Run with:  npx tsx scripts/tests/browser-groups.test.ts
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";

import {
  BROWSER_GROUPS,
  CI_ALERT_S,
  CI_LIMIT_S,
  LOCAL_GROUP_LIMIT_S,
  LOCAL_ONLY,
  LOCAL_RULE_LINE,
  ciAlertLine,
  groupCheckPassLine,
  groupCheckProblems,
  groupNames,
  groupOf,
  groupSuites,
  groupTimeLine,
  highLoadWarning,
  localGroupFailure,
  parseGroupList,
} from "../lib/browser-groups.mjs";
import { discoverBrowserSuites } from "../lib/test-discovery.mjs";

const ROOT = path.resolve(__dirname, "..", "..");
const LIB = path.join(ROOT, "scripts", "lib", "browser-groups.mjs");
const SH = readFileSync(path.join(ROOT, "scripts", "ci", "browser-group.sh"), "utf8");
const RUNNER_SRC = readFileSync(path.join(ROOT, "scripts", "run-browser-suites.mjs"), "utf8");
const env = { PATH: process.env.PATH, HOME: process.env.HOME } as unknown as NodeJS.ProcessEnv;
const node = (args: string[], input?: string) => spawnSync(process.execPath, args, { cwd: ROOT, encoding: "utf8", env, input });
const flows: string[] = discoverBrowserSuites(ROOT)
  .filter((s: { control: boolean }) => !s.control)
  .map((s: { name: string }) => s.name);

// ── 1. ONE source ───────────────────────────────────────────────────────────
{
  assert.deepEqual(groupNames(), ["focus", "tile", "switches", "landing", "flows"], "CI's five groups, its matrix order");
  const ci = readFileSync(path.join(ROOT, ".github", "workflows", "ci.yml"), "utf8");
  assert.ok(ci.includes(`group: [${groupNames().join(", ")}]`), "ci.yml's matrix lists the same groups");
  // The shell script names no suite: it asks the module.
  const suiteNamesIn = (text: string) => Object.values(BROWSER_GROUPS).flat().filter((n) => new RegExp(`(^|[\\s"(])${n}([\\s")]|$)`, "m").test(text));
  assert.deepEqual(suiteNamesIn(SH), [], "browser-group.sh defines no group itself");
  assert.ok(SH.includes("GROUPS_LIB=scripts/lib/browser-groups.mjs"), "browser-group.sh reads the module");
  assert.ok(SH.includes('suites="$(node "$GROUPS_LIB" suites "$group")"'), "a CI job's suites come from the module");
  assert.ok(SH.includes('| node "$GROUPS_LIB" check'), "the CI check runs the module's check");
  // Presence control: a map planted back into the shell script is seen by the same checker.
  assert.deepEqual(suiteNamesIn(`${SH}\ngroup_suites() { case "$1" in flows) echo "scan-x session-renewal" ;; esac; }\n`), ["scan-x", "session-renewal"], "presence: a planted map is seen");
  assert.match(RUNNER_SRC, /from "\.\/lib\/browser-groups\.mjs";/, "the runner imports the module");
  assert.equal(groupOf("scan-x"), "flows");
  assert.equal(groupOf("request-block"), "", "a presence control is in no group");
  // The module's CLI, as the CI script calls it.
  const s = node([LIB, "suites", "landing"]);
  assert.equal(s.status, 0);
  assert.equal(s.stdout.trim(), "public-landing modal-trap");
  const u = node([LIB, "suites", "nope"]);
  assert.equal(u.status, 2, "an unknown CI group: exit 2");
  assert.match(u.stderr, /^unknown group: nope \(groups: focus tile switches landing flows\)/);
  assert.equal(node([LIB, "names"]).stdout.trim().split("\n").join(" "), "focus tile switches landing flows");
  console.log("ok: the groups are defined once (scripts/lib/browser-groups.mjs), read by browser-group.sh and the runner, CI's matrix the same; a planted map in the .sh is seen");
}

// ── 2. The CI check, with planted mutants ───────────────────────────────────
{
  assert.deepEqual(groupCheckProblems(flows), [], "the tree: every flow in exactly one group");
  assert.equal(groupCheckPassLine(flows), `browser groups: PASS, ${flows.length} flows, each in exactly one group or local-only (none)`);
  const mutant = (edit: (g: Record<string, string[]>) => void) => {
    const g = Object.fromEntries(Object.entries(BROWSER_GROUPS).map(([k, v]) => [k, [...v]]));
    edit(g);
    return groupCheckProblems(flows, g as unknown as typeof BROWSER_GROUPS, LOCAL_ONLY);
  };
  assert.deepEqual(mutant((g) => (g.flows = g.flows.filter((x) => x !== "scan-x"))), ["FAIL browser flow scan-x is in 0 CI groups (scripts/lib/browser-groups.mjs)"], "mutant: a flow in 0 groups");
  assert.deepEqual(mutant((g) => g.focus.push("scan-x")), ["FAIL browser flow scan-x is in 2 CI groups (scripts/lib/browser-groups.mjs)"], "mutant: a flow in 2 groups");
  assert.deepEqual(mutant((g) => g.tile.push("ghost")), ["FAIL CI group names ghost, not a flow of the runner"], "mutant: a group names a non-flow");
  assert.deepEqual(groupCheckProblems(flows, BROWSER_GROUPS, ["scan-x"]), ["FAIL browser flow scan-x is in 2 CI groups (scripts/lib/browser-groups.mjs)"], "mutant: a grouped flow also local-only");
  assert.deepEqual(groupCheckProblems([]).slice(0, 1), ["FAIL the runner listed no flow"], "mutant: the runner lists nothing");
  // The CLI as CI runs it: the runner's flows on stdin.
  const ok = node([LIB, "check"], `${flows.join("\n")}\n`);
  assert.equal(ok.status, 0, ok.stdout + ok.stderr);
  assert.match(ok.stdout, /^browser groups: PASS, \d+ flows/);
  const extra = node([LIB, "check"], `${flows.join("\n")}\nnew-flow\n`);
  assert.equal(extra.status, 1, "mutant: a new flow in no group → the CLI exits 1");
  assert.match(extra.stdout, /FAIL browser flow new-flow is in 0 CI groups/);
  const missing = node([LIB, "check"], `${flows.filter((x) => x !== "tile-open").join("\n")}\n`);
  assert.equal(missing.status, 1, "mutant: a grouped suite the runner no longer lists → exit 1");
  assert.match(missing.stdout, /FAIL CI group names tile-open, not a flow of the runner/);
  // The real CI entry point.
  const sh = spawnSync("bash", ["scripts/ci/browser-group.sh", "--check"], { cwd: ROOT, encoding: "utf8", env });
  assert.equal(sh.status, 0, sh.stdout + sh.stderr);
  assert.match(sh.stdout, /^browser groups: PASS, \d+ flows, each in exactly one group or local-only \(none\)/);
  console.log("ok: the CI check passes on the tree; a flow in 0 / 2 groups, a non-flow, an empty list are RED (function + CLI); browser-group.sh --check PASS");
}

// ── 3. --group ──────────────────────────────────────────────────────────────
{
  assert.deepEqual(parseGroupList(["flows,landing", "flows"]), ["landing", "flows"], "repeatable + comma list, CI's order, deduplicated");
  assert.deepEqual([...groupSuites(["landing", "focus"])], ["public-landing", "modal-trap", "focus-visible"]);
  assert.throws(() => parseGroupList(["nope"]), /^Error: unknown browser group: nope \(groups: focus, tile, switches, landing, flows; scripts\/lib\/browser-groups\.mjs\)$/);
  assert.throws(() => parseGroupList(["flows,"]), /--group needs a group name/);
  const RUNNER = path.join(ROOT, "scripts", "run-browser-suites.mjs");
  const list = node([RUNNER, "--group", "landing", "--group", "focus", "--list"]);
  assert.equal(list.status, 0, list.stderr);
  assert.deepEqual(list.stdout.trim().split("\n").map((l) => l.split(" ")[0]), ["request-block", "helpers", "focus-visible", "public-landing", "modal-trap"], "--group: the controls + exactly the groups' suites, in run order");
  const all = node([RUNNER, "--list"]);
  assert.equal(all.stdout.trim().split("\n").length, flows.length + 2, "without --group: every suite listed (CI's --check reads this)");
  const bad = node([RUNNER, "--group", "nope", "--list"]);
  assert.equal(bad.status, 1, "an unknown group is refused");
  assert.match(bad.stderr, /^unknown browser group: nope \(groups: focus, tile, switches, landing, flows;/);
  const both = node([RUNNER, "--group", "flows", "--only", "scan-x", "--list"]);
  assert.equal(both.status, 1, "--group with --only is refused");
  assert.match(both.stderr, /^--group and --only are exclusive: --group runs whole CI groups/);
  assert.match(RUNNER_SRC, /\.filter\(\(s\) => !inGroups \|\| inGroups\.has\(s\.name\)\);/, "the run starts only the groups' suites");
  console.log("ok: --group selects the groups' suites (repeatable, comma list); an unknown group and --group + --only are refused with a sentence");
}

// ── 4. The sentences ────────────────────────────────────────────────────────
{
  assert.equal(LOCAL_GROUP_LIMIT_S, 120);
  assert.equal(CI_LIMIT_S, 300);
  assert.equal(CI_ALERT_S, 150);
  assert.equal(localGroupFailure("flows", 120), "", "120 s exactly: within the local limit");
  assert.equal(
    localGroupFailure("flows", 120.04),
    "FAILED browser group flows: its flows took 120.0 s, over the local limit of 120 s per group (VP 17/12: locally a group's flows must stay <= 120 s; CI's per-group ceiling stays 300 s)",
  );
  assert.match(localGroupFailure("tile", 133.27), /^FAILED browser group tile: its flows took 133\.3 s, over the local limit of 120 s per group/);
  assert.equal(groupTimeLine("flows", 61.25), "group flows: flows 61.3 s");
  assert.equal(ciAlertLine("flows", 150), "", "150 s exactly: no alert");
  assert.equal(ciAlertLine("switches", 151.4), "ALERT browser group switches: flows 151 s > 150 s (half of 300)");
  const a = node([LIB, "alert", "tile", "212.6"]);
  assert.equal(a.status, 0, "the alert is not a failure");
  assert.equal(a.stdout, "ALERT browser group tile: flows 213 s > 150 s (half of 300)\n");
  assert.equal(node([LIB, "alert", "tile", "149.9"]).stdout, "", "under 150 s: nothing printed");
  // The CI script: sums each suite's « flows » time from the runner's last line, then asks for the alert.
  const sed = SH.match(/sed -nE '([^']+)'/);
  assert.ok(sed, "browser-group.sh extracts the flows time with sed");
  const got = spawnSync("sed", ["-nE", sed![1]], { input: "Browser suites: 0 failed; flows 61.3s, total 80.0s (standalone, build reused)\n", encoding: "utf8" });
  assert.equal(got.stdout.trim(), "61.3", "the runner's summary line → its flows seconds");
  assert.ok(SH.includes('node "$GROUPS_LIB" alert "$group" "$flows_s"'), "browser-group.sh prints the alert line");
  assert.match(RUNNER_SRC, /console\.log\(`Browser suites: \$\{failed\} failed; flows \$\{secs\(flowsMs\)\}, total/, "the summary line CI parses is unchanged");
  assert.equal(highLoadWarning(7.4, 10), "", "under 0.75 × the cores: no warning");
  assert.match(highLoadWarning(7.5, 10), /^WARNING: the machine's 1-min load is 7\.50 on 10 cores \(>= 7\.5\): a full browser run must not run beside other heavy jobs/);
  assert.match(RUNNER_SRC, /const w = fullRun \? highLoadWarning\(load1, cores\) : "";/, "the warning: full runs only");
  // A --captures run adds the captures-only sections: its group times are printed, never judged by the 120 s rule
  // (VP 17/12: the full / captures run stays available). Presence: the condition that judges carries the exemption.
  assert.match(
    RUNNER_SRC,
    /const timed = !passOnly && opts\.passes\.length === 1 && !fakePass && !opts\.captures;/,
    "a --captures run is never judged by the 120 s local limit",
  );
  assert.doesNotMatch(
    RUNNER_SRC.replace("&& !opts.captures;", ";"),
    /const timed = [^;]*!opts\.captures;/,
    "sensor: without the exemption the pattern is gone (the assertion above can fail)",
  );
  assert.match(RUNNER_SRC, /if \(opts\.groups\.includes\(g\) && timed && whole\) \{\n\s+const f = localGroupFailure\(g, sec\);\n\s+if \(f\) \{\n\s+lines\.push\(`  \$\{f\}`\);\n\s+failed\+\+;/, "under --group, a group over 120 s fails the run");
  console.log("ok: the 120 s local failure sentence, the 150 s CI alert line (not a failure), the full run's load warning");
}

// ── 5. Help text and README ─────────────────────────────────────────────────
{
  assert.equal(LOCAL_RULE_LINE, "the proof is CI's per-group jobs; locally run only the group(s) you changed (--group) (VP 17/12)");
  assert.ok(RUNNER_SRC.includes('"usage: run-browser-suites.mjs [--list] [--group <name>[,…] | --only <name>] [--pass'), "the usage line names --group");
  assert.ok(RUNNER_SRC.includes("//   --group <name>     THE LOCAL WAY TO RUN THE BROWSER SUITES (VP 17/12)"), "the header documents --group");
  assert.ok(!/300 s ceiling is (the default run's|measured)/.test(RUNNER_SRC), "the old summed-ceiling help lines are gone");
  const readme = readFileSync(path.join(ROOT, "scripts", "tests", "browser", "README.md"), "utf8");
  assert.ok(readme.includes("**THE TIMING RULE (VP 17/12; it replaces the old « default local flows\n≤ 270 s / ≤ 300 s summed » rule).**"), "the README states the rule");
  assert.ok(readme.includes("whose flows take **more than 120 s FAILS the local run**"));
  assert.ok(readme.includes("`ALERT browser group <g>: flows <n> s > 150 s (half of 300)`"));
  assert.ok(!readme.includes("the default « flows » line ≤ 270 s"), "the old 270 s rule is gone");
  console.log("ok: the runner's help and the README state the VP 17/12 rule");
}
