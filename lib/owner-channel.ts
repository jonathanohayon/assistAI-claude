// Whether the business owner has a channel that WOULD deliver the
// end-of-call recap, served to the worker as the inbound payload's
// `hasOwnerChannel`. The worker reads it to decide what the agent says about
// a message the caller wants to leave: with a channel it may offer to take
// one (today's behaviour); without one it says the plain truth (the request
// is noted in the call log for the team). ABSENT from the payload = false.
//
// Computed from the SAME gates the two send paths call
// (lib/owner-recap-gates.ts): true ⇔ at least one recap would be attempted.

import { accountEmailSenderConfigured } from "@/lib/email-sender";
import { ownerEmailRecapGate, ownerWhatsAppRecapOn, recapFeatureOn, type OwnerRecapConfig } from "@/lib/owner-recap-gates";
import type { Site } from "@/lib/sites";

export type OwnerChannelConfig = OwnerRecapConfig;

export function hasOwnerChannel(
  cfg: OwnerChannelConfig,
  planFeatures: { whatsapp_recap?: boolean } | null | undefined,
  site: Site,
  env: Record<string, string | undefined> = process.env,
): boolean {
  if (ownerWhatsAppRecapOn(cfg, planFeatures)) return true;
  return ownerEmailRecapGate(cfg, recapFeatureOn(planFeatures), () => accountEmailSenderConfigured(site, env)) === "on";
}

/** Fail-open wrapper for the call path: any error → false, never a throw. */
export function hasOwnerChannelSafely(
  cfg: OwnerChannelConfig,
  planFeatures: { whatsapp_recap?: boolean } | null | undefined,
  site: Site,
  env: Record<string, string | undefined> = process.env,
): boolean {
  try {
    return hasOwnerChannel(cfg, planFeatures, site, env) === true;
  } catch {
    return false;
  }
}
