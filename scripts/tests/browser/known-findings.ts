/**
 * WebKit findings suite 93 RECORDS instead of failing on (VP 15/12), each with its board item and ONE expiry.
 * After the expiry the suite goes RED while an entry still exists: a recorded finding can't outlive its fix
 * window silently. Fixing a finding = deleting its entry here (the suite then asserts it on WebKit again).
 */
export const KNOWN_FINDINGS_EXPIRE = "2027-01-15";

export type KnownFindingId = "V4" | "V5";

export const KNOWN_FINDINGS: Record<KnownFindingId, { what: string; board: string }> = {
  V4: {
    what: "the vox role note opens when the page scrolls under a resting pointer (desktop Safari)",
    board: "Project 2: « [FE] V4 WebKit: the vox role note opens when the page scrolls under a resting pointer » (PVTI_lAHOAGGAo84Bpr8OzhRpFpY)",
  },
  V5: {
    what: "suite 93's Escape rounds can't keep the role note hover-open after ~16 rounds (harness)",
    board: "Project 2: « [FE] V5 WebKit harness: suite 93's Escape rounds can't keep the role note hover-open after ~16 rounds » (PVTI_lAHOAGGAo84Bpr8OzhRpFtQ)",
  },
};

/** On WebKit, the Escape rounds that must set up (and pass) before V5's setup failure may end them. */
export const WEBKIT_ESCAPE_ROUNDS_FLOOR = 16;

/** The finding's log line; THROWS once the expiry has passed (the suite goes RED). `now` is injectable for the unit. */
export function knownFinding(id: KnownFindingId, detail: string, now: Date = new Date()): string {
  const expires = new Date(`${KNOWN_FINDINGS_EXPIRE}T00:00:00Z`);
  if (now.getTime() >= expires.getTime()) {
    throw new Error(`KNOWN FINDING ${id} expired on ${KNOWN_FINDINGS_EXPIRE}: fix it (${KNOWN_FINDINGS[id].board}) and delete its entry, or ask VP for a new date`);
  }
  return `KNOWN FINDING ${id} (WebKit, recorded until ${KNOWN_FINDINGS_EXPIRE}; ${KNOWN_FINDINGS[id].board}): ${KNOWN_FINDINGS[id].what}. ${detail}`;
}
