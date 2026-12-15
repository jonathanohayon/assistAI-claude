/**
 * Findings suite 93 RECORDS instead of failing on (WebKit, or wherever the condition holds), each with its
 * board item. NO expiry (Jonathan 15/12: « no need to test on safari »; Safari / WebKit is not a release gate,
 * so a date that turns the suite red for declined work was removed). Fixing a finding = deleting its entry here.
 */

export type KnownFindingId = "V5" | "V6";

export const KNOWN_FINDINGS: Record<KnownFindingId, { what: string; board: string }> = {
  V5: {
    what: "suite 93's Escape rounds can't keep the role note hover-open after ~16 rounds (harness)",
    board: "Project 2: « [FE] V5 WebKit harness: suite 93's Escape rounds can't keep the role note hover-open after ~16 rounds » (PVTI_lAHOAGGAo84Bpr8OzhRpFtQ)",
  },
  V6: {
    what: "the contrast sensor's presence plant (a white wordmark on the white bar) does not read RED off macOS Chromium (WebKit, Linux Chromium: 4.15:1), so contrast is not proven there",
    board: "Project 2: « [FE] V6 contrast sensor: its presence plant does not go RED off macOS Chromium » (PVTI_lAHOAGGAo84Bpr8OzhRtijE)",
  },
};

/** On WebKit, the Escape rounds that must set up (and pass) before V5's setup failure may end them. */
export const WEBKIT_ESCAPE_ROUNDS_FLOOR = 16;

/** The finding's log line: the finding, its board item, what it is and the run's detail. Never throws. */
export function knownFinding(id: KnownFindingId, detail: string): string {
  return `KNOWN FINDING ${id} (recorded; ${KNOWN_FINDINGS[id].board}): ${KNOWN_FINDINGS[id].what}. ${detail}`;
}
