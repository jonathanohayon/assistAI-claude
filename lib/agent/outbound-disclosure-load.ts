// How an outbound call says it is an AI, from the site of its ACCOUNT, read
// when the call is prepared. SERVER-ONLY.

import { loadAccountSite } from "@/lib/account-site-load";
import { openingSentence } from "@/lib/call-centres-api/opening";
import { CALL_CENTRES_SITE } from "@/lib/call-centres-api/site";
import type { OutboundAgent } from "@/lib/db/schema";
import { effectiveOutboundDisclosure, type OutboundDisclosure } from "@/lib/persona/outbound-disclosure";

/** The error of a config route that refuses such a call (409). The worker then drops the call before a word is said. */
export const OPENING_UNAVAILABLE = "opening_unavailable";

/**
 * On the call-centres app's site: its fixed opening, whatever the agent
 * stores, or null = the call must be refused. Any other account: the agent's
 * own optional disclosure.
 */
export async function outboundDisclosureFor(accountId: string, agent: OutboundAgent | null): Promise<OutboundDisclosure | null> {
  if ((await loadAccountSite(accountId)) !== CALL_CENTRES_SITE) return effectiveOutboundDisclosure(agent?.personaConfig);
  const opening = openingSentence(accountId, agent);
  return opening === null ? null : { enabled: false, text: "", opening };
}
