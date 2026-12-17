// VP 17/12: a DEFERRED trial (loadVoxAccount's trialDeferred: { cause } | null,
// from lib/trial-history.ts). The pages read it through this seam ONLY, which
// keeps a boolean: the cause never reaches a component, a prop or the HTML.
// Import-free on purpose (constants from policy modules).

/** Any non-null `trialDeferred` → true; null / absent → false. The cause is dropped here. */
export function voxTrialDeferred(data: { trialDeferred?: unknown } | null | undefined): boolean {
  return data?.trialDeferred != null;
}
