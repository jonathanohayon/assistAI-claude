// The gates of the two owner recap send paths, ONE function each, used by
// the send paths themselves AND by the inbound payload's `hasOwnerChannel`
// (lib/owner-channel.ts), so the flag can never say true when no recap would
// be attempted (they cannot drift: same code).
//
//   WhatsApp (app/api/calls/end/route.ts): owner number set AND the plan's
//     whatsapp_recap feature on.
//   Email (lib/owner-recap-email-send.ts): switched on AND an address AND
//     whatsapp_recap on AND the site's e-mail sender configured.
// Call-specific skips (transcript ≤ 1 entry, 5-minute dedup) are not channel
// properties and stay in the send paths.

import { ownerRecapEmailTarget } from "@/lib/owner-recap-email";

export interface OwnerRecapConfig {
  ownerWhatsapp?: string | null;
  ownerRecapEmail?: string | null;
  ownerRecapEmailEnabled?: boolean | null;
}

/** The plan's owner recap feature (unset = on, as the call-end route always read it). */
export function recapFeatureOn(planFeatures: { whatsapp_recap?: boolean } | null | undefined): boolean {
  return planFeatures?.whatsapp_recap !== false;
}

/** The owner WhatsApp recap would be attempted. */
export function ownerWhatsAppRecapOn(
  cfg: OwnerRecapConfig,
  planFeatures: { whatsapp_recap?: boolean } | null | undefined,
): boolean {
  return (cfg.ownerWhatsapp ?? "").trim() !== "" && recapFeatureOn(planFeatures);
}

export type OwnerEmailRecapGate = "off" | "feature_off" | "sender_not_configured" | "on";

/**
 * The owner email recap's gate, in the send path's order: no address or
 * switched off → "off"; feature off → "feature_off"; no sender for the
 * site → "sender_not_configured"; else "on" (it would be attempted).
 */
export function ownerEmailRecapGate(
  cfg: OwnerRecapConfig,
  featureOn: boolean,
  senderConfigured: () => boolean,
): OwnerEmailRecapGate {
  if (!ownerRecapEmailTarget(cfg)) return "off";
  if (!featureOn) return "feature_off";
  if (!senderConfigured()) return "sender_not_configured";
  return "on";
}
