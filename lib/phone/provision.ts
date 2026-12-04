// ONE implementation of "buy → LiveKit trunk → DB row, with rollback" (B5),
// shared by the onboarding route (app/api/onboarding/provision) and the
// connector number claim (lib/connectors/numbers.ts). SERVER-ONLY.
//
//   1. provider.purchase (a failure here bought nothing: stage "purchase");
//   2. provider.addToTrunk (the LiveKit allow-list);
//   3. persist(purchased): the caller's DB row(s) and any later step it wants
//      inside the rollback scope;
//   4. a throw in 2 or 3 → the number is RELEASED (best effort: a failed
//      release goes to onReleaseError) → stage "rollback". With
//      rollbackTrunk: true, a number already added to the trunk is removed
//      from it first (best effort). The onboarding route keeps false: its
//      behaviour is unchanged.
// Imports no client: the provider is passed in (dry never loads Twilio).
import type { NumberProvider, PurchasedNumber } from "./provider";
import { isPurchaseUnknown } from "./purchase-unknown";

export type ProvisionResult<T> =
  | { ok: true; purchased: PurchasedNumber; value: T }
  /** unknown: the purchase's outcome is unknown (PurchaseUnknownError): the number MAY be bought. */
  | { ok: false; stage: "purchase"; error: string; unknown: boolean }
  | { ok: false; stage: "rollback"; error: string; purchased: PurchasedNumber; released: boolean };

export async function provisionNumber<T>(args: {
  provider: Pick<NumberProvider, "purchase" | "release" | "addToTrunk" | "removeFromTrunk">;
  phoneNumber: string;
  friendlyName: string;
  persist: (purchased: PurchasedNumber) => Promise<T>;
  rollbackTrunk?: boolean;
  onReleaseError?: (err: unknown) => void;
}): Promise<ProvisionResult<T>> {
  const { provider } = args;
  let purchased: PurchasedNumber;
  try {
    purchased = await provider.purchase({ phoneNumber: args.phoneNumber, friendlyName: args.friendlyName });
  } catch (e) {
    return { ok: false, stage: "purchase", error: e instanceof Error ? e.message : "purchase failed", unknown: isPurchaseUnknown(e) };
  }
  let trunked = false;
  try {
    await provider.addToTrunk(purchased.phoneNumber);
    trunked = true;
    const value = await args.persist(purchased);
    return { ok: true, purchased, value };
  } catch (e) {
    const error = e instanceof Error ? e.message : "post-purchase failed";
    if (args.rollbackTrunk && trunked) await provider.removeFromTrunk(purchased.phoneNumber).catch(() => undefined);
    // Best-effort rollback so we don't leak a billed number.
    const released = await provider.release(purchased.sid).then(
      () => true,
      (err) => {
        (args.onReleaseError ?? ((x) => console.error("[provision] rollback release failed:", x)))(err);
        return false;
      },
    );
    return { ok: false, stage: "rollback", error, purchased, released };
  }
}
