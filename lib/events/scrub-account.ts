// Account deletion: scrub every event of the account (lib/events/scrub.ts),
// in batches, inside the deletion's transaction (lib/release-user.ts). SERVER-ONLY.
// Per row, by NAME (whatever the class): an AUDIT name keeps its code + its
// spec's keys (lib/events/audit-events.ts), every other row is blanked
// (scrubEventForDeletion).
import { asc, eq, gt, and, sql } from "drizzle-orm";

import type { db as Db } from "@/lib/db";
import { events } from "@/lib/db/schema";
import { scrubEventForDeletion } from "@/lib/events/scrub";

type Tx = Parameters<Parameters<typeof Db.transaction>[0]>[0];

export const SCRUB_BATCH = 500;

/** Scrubs every event of `userId`; returns how many rows were rewritten. */
export async function scrubAccountEvents(tx: Tx, userId: string): Promise<number> {
  let after: string | null = null;
  let total = 0;
  for (;;) {
    const rows: Array<{ id: string; eventName: string; metadata: unknown }> = await tx
      .select({ id: events.id, eventName: events.event, metadata: events.metadata })
      .from(events)
      .where(after ? and(eq(events.userId, userId), gt(events.id, after)) : eq(events.userId, userId))
      .orderBy(asc(events.id))
      .limit(SCRUB_BATCH);
    if (rows.length === 0) break;
    const values = sql.join(
      rows.map((r) => {
        const s = scrubEventForDeletion(r.eventName, r.metadata);
        return sql`(${r.id}::uuid, ${s.message}::text, ${JSON.stringify(s.metadata)}::jsonb)`;
      }),
      sql`, `,
    );
    await tx.execute(sql`
      UPDATE events AS e SET message = v.msg, metadata = v.m
      FROM (VALUES ${values}) AS v(id, msg, m)
      WHERE e.id = v.id AND e.user_id = ${userId}`);
    total += rows.length;
    after = rows[rows.length - 1]!.id;
    if (rows.length < SCRUB_BATCH) break;
  }
  return total;
}
