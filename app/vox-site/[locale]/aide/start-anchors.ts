// Anchors shared by /aide, /aide/demarrer and the agent page (import-free:
// the pages and the tests read them).

/** /aide's contract as a whole (its contents and its sections): the agent page's « Contrat complet » lands here. */
export const HELP_CONTRACT_ANCHOR = "contrat";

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
