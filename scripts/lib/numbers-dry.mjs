// `npm run test:browser -- --numbers-dry`: an OPT-IN pass, like --captures,
// OUTSIDE the ceiling run. After the normal run (prod's switches untouched),
// the runner restarts its standalone server ONCE with CONNECTOR_NUMBERS=dry
// (lib/connectors/numbers-switch.ts: a fake provider, +1555 mock numbers,
// nothing bought) and runs ONLY suite 93's number-list section, signed in as
// a CUSTOMER. The default run never reaches any of this: without the flag no
// second server starts. Since 14/12 prod's CONNECTOR_NUMBERS is "on", so the
// default run already runs that section's LIST checks (fr, 1280, routed); this
// pass is kept for what the default run does not cover (outside the ceiling):
// the routed EMPTY / ERROR states (fr + en), the REFUSED account (trial number
// used) and, with --captures, the list / cost / purchase_failed captures.
// Standalone mode only (a --base-url app's env is not the runner's to change).
// Pinned by scripts/tests/browser-numbers-dry.test.ts.

/** The runner's flag. */
export const NUMBERS_DRY_FLAG = "--numbers-dry";

/** The one suite the dry pass runs (its discovered name: 93-public-landing). */
export const NUMBERS_DRY_SUITE = "public-landing";

/** What the suite reads to run its number-list section alone. */
export const NUMBERS_DRY_ENV = "BROWSER_NUMBERS_DRY";

/** Printed by the runner and the suite when the pass runs: it is NOT prod's value. */
export const NUMBERS_DRY_BANNER = "numbers: dry (not prod's value)";

/** The dry pass's server env: the given (prod-switched) env with CONNECTOR_NUMBERS=dry on top. */
export function withNumbersDry(env) {
  return { ...env, CONNECTOR_NUMBERS: "dry" };
}

/** The extra env a suite gets: the dry marker in the dry pass only. */
export function numbersDrySuiteEnv(dryPass) {
  return dryPass ? { [NUMBERS_DRY_ENV]: "1" } : {};
}

/** The suites of the dry pass: suite 93 alone (no presence control: the main run proved them). */
export function numbersDrySuites(suites) {
  return suites.filter((s) => !s.control && s.name === NUMBERS_DRY_SUITE);
}
