// The phone-number provider contract (B5): what buying, trunking and releasing
// a number needs, as one object, so the same flow (lib/phone/provision.ts)
// runs on the real Twilio + LiveKit (lib/phone/twilio-provider.ts) or on the
// fake used by CONNECTOR_NUMBERS=dry (lib/phone/dry-provider.ts).
// Types only: importing this file never loads a client.
import type { NumberType } from "@/lib/connectors/number-country-rule";

export type ProviderKind = "twilio" | "dry";

export type AvailableNumberView = {
  /** E.164, e.g. +972… */
  e164: string;
  /** A short human label (locality / region), when the provider gives one. */
  label?: string;
};

export type PurchasedNumber = {
  /** The provider's resource id (Twilio SID). "" = nothing to release at Twilio (dry). */
  sid: string;
  phoneNumber: string;
  friendlyName: string;
};

/** A number the provider account holds now (the reconciliations' read-only list). */
export type OwnedNumber = {
  sid: string;
  phoneNumber: string;
  friendlyName: string;
};

export interface NumberProvider {
  kind: ProviderKind;
  /**
   * Search only: never buys. `contains`: validated digits (lib/connectors/
   * number-contains.ts) the number must carry after its country prefix; absent = no filter. `numberType`: only
   * numbers of THAT country and type that need no address; absent = any local number.
   */
  search(opts: { countryCode: string; limit: number; contains?: string; numberType?: NumberType }): Promise<AvailableNumberView[]>;
  /**
   * Buys the number (and attaches it to the Twilio SIP trunk). Throws a
   * PurchaseUnknownError (lib/phone/purchase-unknown.ts) when the outcome is
   * unknown (timeout, lost response): the number may have been bought.
   */
  purchase(opts: { phoneNumber: string; friendlyName: string }): Promise<PurchasedNumber>;
  /** READ-ONLY: the numbers the provider account holds, optionally only those with this exact friendly name. */
  listOwned(opts?: { friendlyName?: string }): Promise<OwnedNumber[]>;
  /** Releases a bought number (stops billing). Idempotent. */
  release(sid: string): Promise<void>;
  /** Adds the number to the LiveKit inbound trunk's allow-list. Idempotent. */
  addToTrunk(e164: string): Promise<void>;
  /** Removes the number from the LiveKit inbound trunk's allow-list. Idempotent. */
  removeFromTrunk(e164: string): Promise<void>;
}
