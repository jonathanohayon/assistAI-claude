// Whether the business owner has a channel that delivers the end-of-call
// recap, served to the worker as the inbound payload's `hasOwnerChannel`.
// The worker reads it to decide what the agent says about a message the
// caller wants to leave: with a channel it may offer to take one (today's
// behaviour); without one it says the plain truth (the request is noted in
// the call log for the team). ABSENT from the payload = false.
//
// true = (owner WhatsApp number set AND the plan's whatsapp_recap feature on)
//     OR (owner recap email switched on AND an address set).

import { ownerRecapEmailTarget } from "@/lib/owner-recap-email";

export interface OwnerChannelConfig {
  ownerWhatsapp?: string | null;
  ownerRecapEmail?: string | null;
  ownerRecapEmailEnabled?: boolean | null;
}

export function hasOwnerChannel(
  cfg: OwnerChannelConfig,
  planFeatures: { whatsapp_recap?: boolean } | null | undefined,
): boolean {
  const whatsapp = (cfg.ownerWhatsapp ?? "").trim() !== "" && planFeatures?.whatsapp_recap !== false;
  return whatsapp || ownerRecapEmailTarget(cfg) !== null;
}

/** Fail-open wrapper for the call path: any error → false, never a throw. */
export function hasOwnerChannelSafely(
  cfg: OwnerChannelConfig,
  planFeatures: { whatsapp_recap?: boolean } | null | undefined,
): boolean {
  try {
    return hasOwnerChannel(cfg, planFeatures) === true;
  } catch {
    return false;
  }
}
