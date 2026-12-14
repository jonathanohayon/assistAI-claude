// Which copy sentence the wizard's claim line shows for a refusal
// (components/vox/ClaimNotice.tsx: account.wizard.number.claim.<kind>).
// purchase_failed reads EXACTLY as number_taken: the store already drops
// both numbers from the list the same way (wizard-store.ts dropOffer), so
// the customer sees one situation: that number is gone, pick another one.
// Import-free: the wizard and its tests share it.
import type { ClaimRefusal } from "./wizard-requests";

/** The refusals whose sentence is another kind's. */
export const CLAIM_SENTENCE_ALIAS = { purchase_failed: "number_taken" } as const satisfies Partial<Record<ClaimRefusal, ClaimRefusal>>;

export type ClaimSentenceKind = Exclude<ClaimRefusal, keyof typeof CLAIM_SENTENCE_ALIAS>;

export function claimSentenceKind(r: ClaimRefusal): ClaimSentenceKind {
  return r in CLAIM_SENTENCE_ALIAS ? CLAIM_SENTENCE_ALIAS[r as keyof typeof CLAIM_SENTENCE_ALIAS] : (r as ClaimSentenceKind);
}
