// Anchors shared by /aide and /aide/demarrer (import-free: both pages and
// the tests read them).

/** /aide/demarrer's sample servers block (/aide § 6 points here). */
export const START_SAMPLES_ID = "serveurs";

/** The id of an outcome row of /aide's test table (« Le test échoue ? » links to it). */
export function helpOutcomeAnchor(outcomeId: string): string {
  return `outcome-${outcomeId}`;
}

/** The three outcomes /aide/demarrer's « Le test échoue ? » explains, in order. */
export const START_FAILURES = [
  { key: "timeout", outcome: "timeout" },
  { key: "bad", outcome: "bad_shape" },
  { key: "address", outcome: "blocked_address" },
] as const;
