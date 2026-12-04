// What a call's summary slot says, and what its list line says instead of the
// default "Conversation" badge, for the reception Calls page AND the vox
// "Appels" pages (the same rule on both). IMPORT-FREE (not even a type):
// shared by client and server components and by the tests.
//
// calls.summary is `text NOT NULL DEFAULT ""`: "" means both "still being
// written" and "skipped / failed" (there is no null state), so time decides.
//
// Order (first match wins):
//   1. emptyReason "unavailable" (the voice assistant was momentarily
//      unavailable) → "unavailable";
//   2. a non-empty summary → "summary" (a real summary is never hidden);
//   3. emptyReason "no_conversation", or no transcript entry (and no
//      unreadable raw transcript) → "no_conversation";
//   4. the call is older than SUMMARY_PENDING_MAX_MS → "missing";
//   5. else → "pending" (as before).
// A call without a conversation never gets a summary, so 2 before 3 changes
// nothing for a real empty call; it only protects an old row that has one.

/** CallLine.emptyReason (lib/calls/contract.ts CallEmptyReason), restated to stay import-free. */
type EmptyReason = "unavailable" | "no_conversation";

/** Past this age (ms after the call's createdAt), an empty summary is no longer "on its way". */
export const SUMMARY_PENDING_MAX_MS = 2 * 60 * 1000;

export type SummarySlot = "unavailable" | "no_conversation" | "missing" | "pending" | "summary";

export function summarySlot(
  call: {
    emptyReason?: EmptyReason;
    summary: string | null;
    transcript: readonly unknown[];
    transcriptRaw: string | null;
    createdAt: string;
  },
  now: Date,
): SummarySlot {
  if (call.emptyReason === "unavailable") return "unavailable";
  if ((call.summary ?? "") !== "") return "summary";
  if (call.emptyReason === "no_conversation" || (call.transcript.length === 0 && !call.transcriptRaw)) return "no_conversation";
  const age = now.getTime() - new Date(call.createdAt).getTime();
  return age > SUMMARY_PENDING_MAX_MS ? "missing" : "pending";
}

/**
 * The list line's notice (cases 1–2), or null for the usual badge. Only a
 * "conversation" line changes: a line that booked / cancelled / moved /
 * transferred keeps its badge (something provably happened).
 */
export function lineNotice(line: { emptyReason?: EmptyReason; outcome: string; hasTranscript: boolean }): EmptyReason | null {
  if (line.outcome !== "conversation") return null;
  if (line.emptyReason === "unavailable") return "unavailable";
  if (line.emptyReason === "no_conversation" || !line.hasTranscript) return "no_conversation";
  return null;
}
