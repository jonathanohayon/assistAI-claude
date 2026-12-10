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

/** The owner recap's channels for this account: what the call-end route sends on. */
export interface OwnerRecapChannels {
  /** The WhatsApp recap is attempted (ownerWhatsAppRecapOn). */
  whatsapp: boolean;
  /** The e-mail recap's gate (ownerEmailRecapGate); "on" = attempted. */
  email: OwnerEmailRecapGate;
}

/**
 * THE channel decision of the owner recap, in the senders' order (WhatsApp,
 * then e-mail). The call-end route picks WhatsApp from it, the e-mail sender
 * (lib/owner-recap-email-send.ts) its gate, and canDeliverOwnerRecap is read
 * from it: the three cannot drift.
 */
export function ownerRecapChannels(
  cfg: OwnerRecapConfig,
  planFeatures: { whatsapp_recap?: boolean } | null | undefined,
  senderConfigured: () => boolean,
): OwnerRecapChannels {
  return {
    whatsapp: ownerWhatsAppRecapOn(cfg, planFeatures),
    email: ownerEmailRecapGate(cfg, recapFeatureOn(planFeatures), senderConfigured),
  };
}

/**
 * The recap sender will actually deliver to this owner: at least one channel
 * is attempted. A recap that carries an unconfirmed-write line bypasses the
 * call-specific skips (lib/owner-recap/run.ts), so this is exactly when such
 * a line reaches the owner. Served to the worker as `canDeliverOwnerRecap`.
 */
export function canDeliverOwnerRecap(
  cfg: OwnerRecapConfig,
  planFeatures: { whatsapp_recap?: boolean } | null | undefined,
  senderConfigured: () => boolean,
): boolean {
  const c = ownerRecapChannels(cfg, planFeatures, senderConfigured);
  return c.whatsapp || c.email === "on";
}
