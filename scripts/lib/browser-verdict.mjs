// The browser run's verdicts: no suite can skip silently.
//
// FLOWS is the VP's flow list (decision 09/12, in order). Every flow has a
// suite file scripts/tests/browser/NN-<name>.browser.test.ts, unless it is
// explicitly DEFERRED here with a reason; a deferral is printed in every run.
// A suite PASSES only if it exited 0 AND its report says it ran at least one
// check (helpers.ts ok()); exit 0 with no check (a skip, an early return, a
// missing report) is a FAILURE. Guarded by scripts/tests/browser-harness.test.ts.

/** @type {{ name: string, deferred?: string }[]} */
export const FLOWS = [
  { name: "no-accidental-save" },
  { name: "silent-save-block" },
  { name: "scan-x" },
  { name: "save-bar-390" },
  { name: "glow-controls" },
  { name: "scan-dialog-a11y" },
  { name: "url-field-focus" },
  { name: "session-renewal" },
  { name: "focus-visible" },
  { name: "tile-open" },
  { name: "switches" },
  { name: "public-landing" },
  { name: "modal-trap" },
  { name: "app-shell" },
  { name: "vox-voice" },
];

/**
 * Checks the discovered flow suites against FLOWS: returns the problems
 * (empty = fine). A flow without a suite and without a deferral, a suite for
 * a deferred flow, a suite not in FLOWS, or an order that differs are each a
 * problem.
 * @param {{ name: string, control: boolean }[]} suites
 * @param {{ name: string, deferred?: string }[]} [flows]
 */
export function flowListProblems(suites, flows = FLOWS) {
  const problems = [];
  const files = suites.filter((s) => !s.control).map((s) => s.name);
  for (const f of flows) {
    if (f.deferred && files.includes(f.name)) problems.push(`${f.name} is deferred but has a suite: run it or drop the deferral`);
    if (!f.deferred && !files.includes(f.name)) problems.push(`${f.name} has no suite and no deferral: a silent skip`);
    if (f.deferred !== undefined && !String(f.deferred).trim()) problems.push(`${f.name} is deferred without a reason`);
  }
  for (const n of files) if (!flows.some((f) => f.name === n)) problems.push(`${n} is a suite but not in FLOWS (scripts/lib/browser-verdict.mjs)`);
  const expected = flows.filter((f) => !f.deferred).map((f) => f.name);
  if (problems.length === 0 && files.join() !== expected.join()) problems.push(`flow order ${files.join(", ")} differs from FLOWS ${expected.join(", ")}`);
  return problems;
}

/**
 * One suite's verdict from its exit status and its report ({ checks, blocked }
 * or null when the suite wrote none).
 * @param {number | null} status
 * @param {{ checks?: number } | null} report
 * @returns {{ passed: boolean, why: string }}
 */
export function suiteVerdict(status, report) {
  if (status !== 0) return { passed: false, why: `exit ${status}` };
  if (!report) return { passed: false, why: "exit 0 but no report: the suite did not run through runSuite" };
  const n = Number(report.checks ?? 0);
  if (!(n > 0)) return { passed: false, why: "exit 0 with 0 checks: a skipped suite is a failure, never a pass" };
  return { passed: true, why: `${n} checks` };
}
