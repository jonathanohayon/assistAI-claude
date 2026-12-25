// Was this agent's signing secret ever shown to its owner? SERVER-ONLY, read only.
//
// An agent created on the demo gets a secret like any other, but the set-up
// doesn't show it (lib/connectors/client/wizard-store.ts): it is of no use
// there. Once its owner puts their own address, they have to regenerate it.
// No column says so; the account's events do (lib/connectors/write.ts):
//   connector_created { connectorId, host }      created on the demo's host;
//   connector_updated { connectorId, fields }    "secretRotated": a new secret,
//                                                 shown once by the page.
// An agent created on another address (its secret was shown then), a converted
// legacy agent, one created before the set-up stopped showing it, a missing
// event or a failed read → false: the page then says nothing.

import { and, eq, gte, sql } from "drizzle-orm";

import { db } from "@/lib/db";
import { events } from "@/lib/db/schema";
import { SAMPLE_AGENT_URL } from "@/lib/sample-agent";

/** #1056 went live on 24/12/2026 (merged 05:22 UTC): before it the set-up showed the demo agent's secret too. */
export const DEMO_SECRET_HIDDEN_SINCE = "2026-12-24T07:00:00Z";

/** True only while the stored secret is the one made on the demo and never shown. Never throws. */
export async function secretNeverShown(userId: string, connectorId: string): Promise<boolean> {
  try {
    const [made] = await db
      .select({ id: events.id })
      .from(events)
      .where(
        and(
          eq(events.userId, userId),
          eq(events.event, "connector_created"),
          gte(events.createdAt, new Date(DEMO_SECRET_HIDDEN_SINCE)),
          sql`${events.metadata}->>'connectorId' = ${connectorId}`,
          sql`${events.metadata}->>'host' = ${new URL(SAMPLE_AGENT_URL).hostname}`,
          sql`NOT EXISTS (
            SELECT 1 FROM events r
             WHERE r.user_id = ${userId} AND r.event = 'connector_updated'
               AND r.metadata->>'connectorId' = ${connectorId}
               AND r.metadata->'fields' @> '["secretRotated"]'::jsonb
          )`,
        ),
      )
      .limit(1);
    return !!made;
  } catch (e) {
    console.error("[connectors] secret-shown read failed:", (e as Error).message);
    return false;
  }
}
