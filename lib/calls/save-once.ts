// The end of a call can reach the site more than once: the calls program sends
// the same body again when it got no answer. SERVER-ONLY, used by
// app/api/calls/end/route.ts:
//   - endOnce: on this copy of the site, the same body is handled once; the
//     others wait for its answer. An error (5xx, a throw) is not kept, so the
//     next try starts again;
//   - saveCall: the calls row is written once, whichever copy gets the body.
// Two calls are the same one only when EVERYTHING sent is the same: the call id
// alone would not do (it comes from the room's name).

import { createHash } from "node:crypto";

import { and, eq, gt, sql } from "drizzle-orm";

import { db } from "@/lib/db";
import { calls, events } from "@/lib/db/schema";

/** How long a call's end can be sent again. */
export const SAME_CALL_MS = 60 * 60 * 1000;
const KEPT_MAX = 500;

export type EndAnswer = { status: number; body: Record<string, unknown> };
type Kept = { at: number; answer: Promise<EndAnswer> };
const kept = new Map<string, Kept>();

/** One key per body sent; null without a call id (older programs): never joined. */
export function endKey(callId: string | null, body: unknown): string | null {
  return callId ? createHash("sha256").update(`${callId}\n${JSON.stringify(body)}`).digest("hex") : null;
}

/** Runs `end` once per key; `again`: this answer is an earlier one's. */
export async function endOnce(key: string | null, end: () => Promise<EndAnswer>, now = Date.now()): Promise<EndAnswer & { again: boolean }> {
  if (!key) return { ...(await end()), again: false };
  const first = kept.get(key);
  if (first && now - first.at < SAME_CALL_MS) return { ...(await first.answer), again: true };
  for (const [k, v] of kept) if (kept.size >= KEPT_MAX || now - v.at >= SAME_CALL_MS) kept.delete(k);
  const answer = end();
  // Kept short: what a repeat needs to know, never the call's content.
  const short = answer.then(({ status, body }) => ({ status, body: { ok: body.ok, callId: body.callId } }));
  const mine: Kept = { at: now, answer: short };
  const forget = () => {
    if (kept.get(key) === mine) kept.delete(key);
  };
  short.then((a) => a.status >= 500 && forget(), forget);
  kept.set(key, mine);
  return { ...(await answer), again: false };
}

/** Tests only: this copy of the site as it starts. */
export function forgetEnds(): void {
  kept.clear();
}

/** The owner's e-mail about this call left already (lib/owner-recap-email-send.ts). */
export async function recapMailed(userId: string, callRowId: string): Promise<boolean> {
  const rows = await db
    .select({ id: events.id })
    .from(events)
    .where(and(eq(events.userId, userId), eq(events.event, "email_sent_owner"), sql`${events.metadata}->>'callId' = ${callRowId}`))
    .limit(1);
  return rows.length > 0;
}

type CallValues = typeof calls.$inferInsert;
export type CallRow = typeof calls.$inferSelect;

/** Writes the row, or finds the one this same call already has (`again`). */
export async function saveCall(values: CallValues): Promise<{ row: CallRow; again: boolean }> {
  const callId = values.callId ?? "";
  return db.transaction(async (tx) => {
    if (callId) {
      await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${`call_end:${values.userId}:${callId}`}, 0))`);
      const [row] = await tx
        .select()
        .from(calls)
        .where(
          and(
            eq(calls.userId, values.userId),
            eq(calls.callId, callId),
            gt(calls.createdAt, new Date(Date.now() - SAME_CALL_MS)),
            eq(calls.fromNumber, values.fromNumber ?? ""),
            eq(calls.toNumber, values.toNumber ?? ""),
            eq(calls.durationSeconds, values.durationSeconds ?? 0),
            eq(calls.isTest, values.isTest ?? false),
            sql`${calls.transcript} = ${JSON.stringify(values.transcript ?? [])}::jsonb`,
          ),
        )
        .limit(1);
      if (row) return { row, again: true };
    }
    const [row] = await tx.insert(calls).values(values).returning();
    return { row: row!, again: false };
  });
}
