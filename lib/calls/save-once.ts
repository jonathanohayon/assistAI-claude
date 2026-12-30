// The end of a call can reach the site more than once: the calls program sends
// the same body again when it got no answer. SERVER-ONLY, used by
// app/api/calls/end/route.ts:
//   - endOnce: on this copy of the site, the same body is handled once; the
//     others wait for its answer, not for longer than JOIN. An error (5xx, a
//     throw) is not kept, so the next try starts again;
//   - saveCall: the calls row is written once, whichever copy gets the body.
// The call id alone would not do (it comes from the room's name). Two ends are
// the same one, in memory, when the whole body is the same; for the row, when
// the account, the call id, both numbers, the duration, the transcript and test
// or not are the same, within the hour.

import { createHash } from "node:crypto";

import { and, eq, gt, inArray, sql } from "drizzle-orm";

import { db } from "@/lib/db";
import { calls, events } from "@/lib/db/schema";

/** How long a call's end can be sent again. */
export const SAME_CALL_MS = 60 * 60 * 1000;
const KEPT_MAX = 500;
/** How long a repeat waits for the first: for its row, then (counted from the first's start) for its answer. Then it runs by itself. */
export const JOIN = { rowMs: 10_000, answerMs: 60_000 };

export type EndAnswer = { status: number; body: Record<string, unknown> };
type Kept = { at: number; saved: Promise<void>; answer: Promise<EndAnswer> };
const kept = new Map<string, Kept>();

/** One key per body sent; null without a call id (older programs): never joined. */
export function endKey(callId: string | null, body: unknown): string | null {
  return callId ? createHash("sha256").update(`${callId}\n${JSON.stringify(body)}`).digest("hex") : null;
}

/** What `p` gives, or null after `ms`. */
async function within<T>(p: Promise<T>, ms: number): Promise<T | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([p, new Promise<null>((r) => (timer = setTimeout(() => r(null), Math.max(0, ms))))]);
  } finally {
    clearTimeout(timer);
  }
}

/** Runs `end` once per key; `again`: this answer is an earlier one's. `end` says when its row is written. */
export async function endOnce(key: string | null, end: (saved: () => void) => Promise<EndAnswer>, now = Date.now()): Promise<EndAnswer & { again: boolean }> {
  if (!key) return { ...(await end(() => undefined)), again: false };
  const first = kept.get(key);
  if (first && now - first.at < SAME_CALL_MS && (await within(first.saved.then(() => true), JOIN.rowMs))) {
    const joined = await within(first.answer, first.at + JOIN.answerMs - now);
    if (joined) return { ...joined, again: true };
  }
  for (const [k, v] of kept) if (kept.size >= KEPT_MAX || now - v.at >= SAME_CALL_MS) kept.delete(k);
  let mark = () => {};
  const saved = new Promise<void>((r) => (mark = r));
  const answer = end(mark);
  answer.then(mark, mark); // an end without a row (a refusal, a throw) keeps nobody waiting
  // Kept short: what a repeat needs to know, never the call's content.
  const short = answer.then(({ status, body }) => ({ status, body: { ok: body.ok, callId: body.callId } }));
  const mine: Kept = { at: now, saved, answer: short };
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

/** This call's recap left by e-mail (lib/owner-recap-email-send.ts), or its line is in the account's sheet: the route's last step, after the recap, sent or not. */
export async function recapDone(userId: string, callRowId: string): Promise<boolean> {
  const rows = await db
    .select({ id: events.id })
    .from(events)
    .where(and(eq(events.userId, userId), inArray(events.event, ["email_sent_owner", "call_log_added"]), sql`${events.metadata}->>'callId' = ${callRowId}`))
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
