// Account deletion: scrub every event of the account (lib/events/scrub.ts),
// in batches, inside the deletion's transaction (lib/release-user.ts). SERVER-ONLY.
import { asc, eq, gt, and, sql } from "drizzle-orm";

import type { db as Db } from "@/lib/db";
import { events } from "@/lib/db/schema";
import { SCRUBBED_MESSAGE, scrubEventMetadata } from "@/lib/events/scrub";

type Tx = Parameters<Parameters<typeof Db.transaction>[0]>[0];

export const SCRUB_BATCH = 500;

/** Scrubs every event of `userId`; returns how many rows were rewritten. */
export async function scrubAccountEvents(tx: Tx, userId: string): Promise<number> {
  let after: string | null = null;
  let total = 0;
  for (;;) {
    const rows: Array<{ id: string; metadata: Record<string, unknown> }> = await tx
      .select({ id: events.id, metadata: events.metadata })
      .from(events)
      .where(after ? and(eq(events.userId, userId), gt(events.id, after)) : eq(events.userId, userId))
      .orderBy(asc(events.id))
      .limit(SCRUB_BATCH);
    if (rows.length === 0) break;
    const values = sql.join(
      rows.map((r) => sql`(${r.id}::uuid, ${JSON.stringify(scrubEventMetadata(r.metadata))}::jsonb)`),
      sql`, `,
    );
    await tx.execute(sql`
      UPDATE events AS e SET message = ${SCRUBBED_MESSAGE}, metadata = v.m
      FROM (VALUES ${values}) AS v(id, m)
      WHERE e.id = v.id AND e.user_id = ${userId}`);
    total += rows.length;
    after = rows[rows.length - 1]!.id;
    if (rows.length < SCRUB_BATCH) break;
  }
  return total;
}
