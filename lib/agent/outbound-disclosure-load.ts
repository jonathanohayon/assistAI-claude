// How an outbound call says it is an AI, from the site of its ACCOUNT, when
// the call is prepared and before one is started. SERVER-ONLY.

import { eq } from "drizzle-orm";

import { openingSentence } from "@/lib/call-centres-api/opening";
import { CALL_CENTRES_SITE } from "@/lib/call-centres-api/site";
import { db } from "@/lib/db";
import { outboundAgents, type OutboundAgent } from "@/lib/db/schema";
import { effectiveOutboundDisclosure, type OutboundDisclosure } from "@/lib/persona/outbound-disclosure";
import { isSite } from "@/lib/sites";
import { isUuid } from "@/lib/uuid";

/** The error (409) of a config route that refuses such a call, and of the dashboard before it starts one. */
export const OPENING_UNAVAILABLE = "opening_unavailable";

/**
 * On the call-centres app's site: its fixed opening, whatever the agent
 * stores, or null = the call must be refused. On another site: the agent's
 * own optional disclosure. `site` = users.site as the caller already read it;
 * a site that can't be read is refused, never taken for another one.
 */
export function outboundDisclosureFor(site: unknown, accountId: string, agent: OutboundAgent | null): OutboundDisclosure | null {
  if (!isSite(site)) return null;
  if (site !== CALL_CENTRES_SITE) return effectiveOutboundDisclosure(agent?.personaConfig);
  const opening = openingSentence(accountId, agent);
  return opening === null ? null : { enabled: false, text: "", opening };
}

/** Whether the calls of this agent would be refused, by the rule above. Reads the agent for the app's site only. */
export async function outboundCallRefused(site: unknown, accountId: string, agentId: string | null): Promise<boolean> {
  if (isSite(site) && site !== CALL_CENTRES_SITE) return false;
  const [agent] = agentId && isUuid(agentId) ? await db.select().from(outboundAgents).where(eq(outboundAgents.id, agentId)).limit(1) : [];
  return outboundDisclosureFor(site, accountId, agent ?? null) === null;
}
