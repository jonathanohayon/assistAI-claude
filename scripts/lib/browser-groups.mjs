// The browser suites' GROUPS (VP 17/12): the ONE group → suites map, read by
// CI (scripts/ci/browser-group.sh, one job per group, its 300 s hard limit per
// suite) and by the local runner (`npm run test:browser -- --group <name>`).
//
// THE RULE (VP 17/12):
//   - CI's five group jobs are the pre-merge proof; each keeps its 300 s
//     ceiling, and a group whose flows pass 150 s (half) prints an ALERT line
//     (not a failure);
//   - locally, run only the group(s) you changed (`--group`): a group whose
//     flows take more than 120 s FAILS the local run;
//   - the full local run (no --group, mainly for --captures) enforces no
//     summed ceiling: it prints each group's time and the rule, and warns when
//     the machine's 1-min load is high at its start (it must not run beside
//     other heavy jobs).
//
// CLI (for the shell script; the runner imports the functions):
//   node scripts/lib/browser-groups.mjs names            the groups, one per line
//   node scripts/lib/browser-groups.mjs suites <group>   the group's suites, space-separated (exit 2: unknown group)
//   node scripts/lib/browser-groups.mjs check            stdin: the runner's flow names, one per line;
//                                                        every flow in exactly one group or LOCAL_ONLY (exit 1 if not)
//   node scripts/lib/browser-groups.mjs alert <group> <seconds>   the CI alert line, or nothing
// Pinned by scripts/tests/browser-groups.test.ts.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

/**
 * The groups, in CI's matrix order. Each flow suite is in exactly one group
 * (or in LOCAL_ONLY, with its reason).
 * - public-landing runs in `landing`: its Linux reading of the 390 select fit
 *   (303 px of text in 296 px) was a real overflow, fixed by #735. Its opt-in
 *   parts stay local because the CI run never passes their flags: --captures
 *   (screenshots for review), --numbers-dry (a second server start) and
 *   --engine webkit.
 * - app-shell (suite 95) runs in `switches` against the job's ONE build: with
 *   the shell's code constant ON in the tree (#750) that build IS the
 *   shell-ON app (no second build, the 300 s ceiling); while it is off the
 *   suite prints « not run » and is green. Its --captures part stays local.
 * - vox-voice (suite 96, the vox agent page's voice module + its ONE save bar)
 *   runs in `switches` too: a vox page on the job's one build, ~15 s.
 */
export const BROWSER_GROUPS = Object.freeze({
  focus: ["focus-visible"],
  tile: ["tile-open"],
  switches: ["switches", "app-shell", "vox-voice"],
  landing: ["public-landing", "modal-trap"],
  flows: ["no-accidental-save", "silent-save-block", "scan-x", "save-bar-390", "glow-controls", "scan-dialog-a11y", "url-field-focus", "session-renewal"],
});
/** Flows kept LOCAL (macOS Chromium), each with its reason. None today. */
export const LOCAL_ONLY = Object.freeze([]);

/** The runner's flag. */
export const GROUP_FLAG = "--group";
/** CI's hard limit (scripts/ci/browser-group.sh LIMIT): unchanged. */
export const CI_LIMIT_S = 300;
/** CI's alert threshold: half the limit. Not a failure. */
export const CI_ALERT_S = CI_LIMIT_S / 2;
/** The local limit of ONE group's flows (`--group`): above it, the local run fails. */
export const LOCAL_GROUP_LIMIT_S = 120;
/** The 1-min load, as a share of the cores, from which a full local run prints a WARNING. */
export const HIGH_LOAD_SHARE = 0.75;

/** The rule line every local run prints after the group times. */
export const LOCAL_RULE_LINE = `the proof is CI's per-group jobs; locally run only the group(s) you changed (${GROUP_FLAG}) (VP 17/12)`;

/** The group names, CI's matrix order. */
export function groupNames(groups = BROWSER_GROUPS) {
  return Object.keys(groups);
}

/** The group holding this suite, or "" (a presence control, a LOCAL_ONLY flow). */
export function groupOf(suite, groups = BROWSER_GROUPS) {
  return groupNames(groups).find((g) => groups[g].includes(suite)) ?? "";
}

/**
 * `--group` values (repeatable, each comma-separated) → the group names, in
 * CI's order, deduplicated. Throws a sentence on an empty or unknown name.
 */
export function parseGroupList(values, groups = BROWSER_GROUPS) {
  const want = new Set();
  for (const v of [values].flat()) {
    const parts = String(v).split(",").map((x) => x.trim());
    if (parts.some((x) => !x)) throw new Error(`${GROUP_FLAG} needs a group name (groups: ${groupNames(groups).join(", ")})`);
    for (const p of parts) {
      if (!Object.hasOwn(groups, p)) throw new Error(`unknown browser group: ${p} (groups: ${groupNames(groups).join(", ")}; scripts/lib/browser-groups.mjs)`);
      want.add(p);
    }
  }
  return groupNames(groups).filter((g) => want.has(g));
}

/** The suites of these groups (a Set of suite names). */
export function groupSuites(selected, groups = BROWSER_GROUPS) {
  return new Set(selected.flatMap((g) => groups[g]));
}

/**
 * The CI check: every flow of the runner in exactly one group or LOCAL_ONLY,
 * every listed name a flow. Returns the problem sentences ([] = consistent).
 */
export function groupCheckProblems(flows, groups = BROWSER_GROUPS, localOnly = LOCAL_ONLY) {
  const listed = [...Object.values(groups).flat(), ...localOnly];
  const problems = [];
  if (!flows.length) problems.push("FAIL the runner listed no flow");
  for (const f of flows) {
    const n = listed.filter((s) => s === f).length;
    if (n !== 1) problems.push(`FAIL browser flow ${f} is in ${n} CI groups (scripts/lib/browser-groups.mjs)`);
  }
  for (const s of new Set(listed)) {
    if (!flows.includes(s)) problems.push(`FAIL CI group names ${s}, not a flow of the runner`);
  }
  return problems;
}

/** The check's PASS line. */
export function groupCheckPassLine(flows, localOnly = LOCAL_ONLY) {
  return `browser groups: PASS, ${flows.length} flows, each in exactly one group or local-only (${localOnly.length ? localOnly.join(" ") : "none"})`;
}

const s1 = (sec) => `${(Math.round(sec * 10) / 10).toFixed(1)} s`;

/** One group's time line (every local run that ran the whole group). */
export function groupTimeLine(group, sec) {
  return `group ${group}: flows ${s1(sec)}`;
}

/** The local failure sentence when a group's flows exceed 120 s under --group, else "". */
export function localGroupFailure(group, sec, limit = LOCAL_GROUP_LIMIT_S) {
  if (!(sec > limit)) return "";
  return `FAILED browser group ${group}: its flows took ${s1(sec)}, over the local limit of ${limit} s per group (VP 17/12: locally a group's flows must stay <= ${limit} s; CI's per-group ceiling stays ${CI_LIMIT_S} s)`;
}

/** CI's alert line when a group's flows pass half the 300 s ceiling, else "". Not a failure. */
export function ciAlertLine(group, sec, alertAt = CI_ALERT_S) {
  if (!(sec > alertAt)) return "";
  return `ALERT browser group ${group}: flows ${Math.round(sec)} s > ${alertAt} s (half of ${CI_LIMIT_S})`;
}

/** The full run's load WARNING when the 1-min load is high at its start, else "". Not a failure. */
export function highLoadWarning(load1, cores, share = HIGH_LOAD_SHARE) {
  const at = cores * share;
  if (!(load1 >= at)) return "";
  return `WARNING: the machine's 1-min load is ${load1.toFixed(2)} on ${cores} cores (>= ${at.toFixed(1)}): a full browser run must not run beside other heavy jobs; its times are not comparable (run one group with ${GROUP_FLAG}, or wait)`;
}

// ── CLI ────────────────────────────────────────────────────────────────────
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const [cmd, ...rest] = process.argv.slice(2);
  if (cmd === "names") {
    console.log(groupNames().join("\n"));
  } else if (cmd === "suites") {
    const g = rest[0] ?? "";
    if (!Object.hasOwn(BROWSER_GROUPS, g)) {
      console.error(`unknown group: ${g} (groups: ${groupNames().join(" ")})`);
      process.exit(2);
    }
    console.log(BROWSER_GROUPS[g].join(" "));
  } else if (cmd === "check") {
    const flows = readFileSync(0, "utf8").split("\n").map((x) => x.trim()).filter(Boolean);
    const problems = groupCheckProblems(flows);
    for (const p of problems) console.log(p);
    if (problems.length) process.exit(1);
    console.log(groupCheckPassLine(flows));
  } else if (cmd === "alert") {
    const line = ciAlertLine(rest[0] ?? "", Number(rest[1]));
    if (line) console.log(line);
  } else {
    console.error("usage: browser-groups.mjs names | suites <group> | check < flows | alert <group> <seconds>");
    process.exit(2);
  }
}
