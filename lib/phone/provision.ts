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
//   5. in that same failure path, BEFORE the release, `discard(purchased)`
//      (when given) undoes what persist wrote outside a transaction: the
//      onboarding route deletes its phone_numbers row there, so a released
//      number never leaves an orphan row behind (a stale row can route a call
//      to the wrong account, and it blocks the sign-up's retry with a 409).
//      Best effort: a failing discard is reported (`discarded: false`), never
//      thrown, and never stops the release.
//   6. a failing trunk REMOVAL (step 4) is reported to onTrunkRemoveFailed
//      as a reason class (the number may stay on the LiveKit allow-list),
//      never thrown; the release still runs. With trunkRemoveTimeoutMs (the
//      connector claim) the removal is bounded (boundedTrunkCall): a removal
//      still running at the deadline is abandoned and reported "timeout".
//   7. with trunkAddTimeoutMs (the connector claim), step 2 is bounded: a
//      trunk add still running at the deadline → stage "trunk" (unknown:
//      the number IS bought, its trunk entry unknown). Nothing is persisted,
//      removed or released: the caller records it for its cleanup. The
//      add's late completion is ignored (persist never runs after it).
// Imports no client: the provider is passed in (dry never loads Twilio).
import { classifyReleaseFailure } from "@/lib/connectors/release-failure";

import type { NumberProvider, PurchasedNumber } from "./provider";
import { isPurchaseUnknown } from "./purchase-unknown";

export type ProvisionResult<T> =
  | { ok: true; purchased: PurchasedNumber; value: T }
  /** unknown: the purchase's outcome is unknown (PurchaseUnknownError): the number MAY be bought. */
  | { ok: false; stage: "purchase"; error: string; unknown: boolean }
  /** discarded: the caller's discard ran and succeeded (null = no discard given). */
  | { ok: false; stage: "rollback"; error: string; purchased: PurchasedNumber; released: boolean; discarded: boolean | null }
  /** The trunk add did not finish within trunkAddTimeoutMs: bought, its trunk entry unknown, nothing persisted or released. */
  | { ok: false; stage: "trunk"; error: string; purchased: PurchasedNumber; unknown: true };

/**
 * The connector claim's bound on the LiveKit trunk add (2-3 LiveKit API calls
 * that normally answer in well under a second). On the scale of the Twilio
 * purchase timeout (TWILIO_PURCHASE_TIMEOUT_MS, 20 s) but shorter: the add
 * comes AFTER the purchase in the same request, so a claim answers within
 * about 20 s + 15 s even when both providers hang, and a trunk add that took
 * 15 s is already an outage, not a slow call.
 */
export const TRUNK_ADD_TIMEOUT_MS = 15_000;

/**
 * The bound on a best-effort LiveKit trunk REMOVAL (the claim's rollback,
 * provisionNumber step 6, and the cleanup's reconcile of an "unknown"
 * claim): the same order as
 * TRUNK_ADD_TIMEOUT_MS (one LiveKit update call, normally well under a
 * second); a removal still running at the deadline is abandoned and the
 * caller carries on, as it does on a failed removal.
 */
export const TRUNK_REMOVE_TIMEOUT_MS = 15_000;

/** A coarse reason for a trunk call's error, safe to log (never the message: it may carry the number). */
export function trunkErrorReason(e: unknown): "timeout" | "network" | "auth" | "not_found" | "config" | "error" {
  const name = e instanceof Error ? e.name : "";
  const msg = e instanceof Error ? e.message : String(e);
  if (name === "TimeoutError" || name === "AbortError" || /timed? ?out/i.test(msg)) return "timeout";
  if (/ECONN|ENOTFOUND|EAI_AGAIN|ETIMEDOUT|fetch failed|socket|network/i.test(msg)) return "network";
  if (/\b(401|403)\b|unauthori[sz]ed|permission|forbidden/i.test(msg)) return "auth";
  if (/\b404\b|not ?found|introuvable/i.test(msg)) return "not_found";
  if (/manquant|missing/i.test(msg)) return "config";
  return "error";
}

/**
 * A best-effort trunk call, bounded: ok, or a reason class (a call still
 * running after `ms` → "timeout"; its late outcome is dropped). Never throws.
 */
export async function boundedTrunkCall(call: () => Promise<void>, ms: number): Promise<{ ok: true } | { ok: false; reason: ReturnType<typeof trunkErrorReason> }> {
  try {
    const p = Promise.resolve().then(call);
    return (await settlesWithin(p, ms)) ? { ok: true } : { ok: false, reason: "timeout" };
  } catch (e) {
    return { ok: false, reason: trunkErrorReason(e) };
  }
}

/** Whether `p` settles within `ms`: true = resolved in time, false = still running (its late outcome is dropped); rejects if it rejects in time. */
function settlesWithin(p: Promise<void>, ms: number): Promise<boolean> {
  return new Promise<boolean>((resolve, reject) => {
    let done = false;
    const timer = setTimeout(() => {
      if (done) return;
      done = true;
      resolve(false);
    }, ms);
    p.then(
      () => {
        if (done) return; // late completion: ignored
        done = true;
        clearTimeout(timer);
        resolve(true);
      },
      (err) => {
        if (done) return; // late failure: ignored (never an unhandled rejection)
        done = true;
        clearTimeout(timer);
        reject(err);
      },
    );
  });
}

export type ProvisionArgs<T> = {
  provider: Pick<NumberProvider, "purchase" | "release" | "addToTrunk" | "removeFromTrunk">;
  phoneNumber: string;
  friendlyName: string;
  persist: (purchased: PurchasedNumber) => Promise<T>;
  /** Undoes persist's non-transactional writes on a failure (step 5). Must be idempotent. */
  discard?: (purchased: PurchasedNumber) => Promise<void>;
  rollbackTrunk?: boolean;
  onReleaseError?: (err: unknown) => void;
  /** Step 6: the trunk removal failed or timed out, as a reason class (must not throw; a throw is ignored). */
  onTrunkRemoveFailed?: (reason: ReturnType<typeof trunkErrorReason>) => void;
  /** Step 6: bound on the trunk removal (unset = unbounded). */
  trunkRemoveTimeoutMs?: number;
  /** Step 7: bound on the trunk add (unset = unbounded, the onboarding route's behaviour). */
  trunkAddTimeoutMs?: number;
};

// Without trunkAddTimeoutMs the "trunk" stage cannot happen (the onboarding route's type is unchanged).
export function provisionNumber<T>(args: ProvisionArgs<T> & { trunkAddTimeoutMs?: undefined }): Promise<Exclude<ProvisionResult<T>, { stage: "trunk" }>>;
export function provisionNumber<T>(args: ProvisionArgs<T>): Promise<ProvisionResult<T>>;
export async function provisionNumber<T>(args: ProvisionArgs<T>): Promise<ProvisionResult<T>> {
  const { provider } = args;
  let purchased: PurchasedNumber;
  try {
    purchased = await provider.purchase({ phoneNumber: args.phoneNumber, friendlyName: args.friendlyName });
  } catch (e) {
    return { ok: false, stage: "purchase", error: e instanceof Error ? e.message : "purchase failed", unknown: isPurchaseUnknown(e) };
  }
  let trunked = false;
  try {
    if (args.trunkAddTimeoutMs === undefined) {
      await provider.addToTrunk(purchased.phoneNumber);
    } else if (!(await settlesWithin(provider.addToTrunk(purchased.phoneNumber), args.trunkAddTimeoutMs))) {
      return { ok: false, stage: "trunk", error: `trunk add timed out after ${args.trunkAddTimeoutMs} ms`, purchased, unknown: true };
    }
    trunked = true;
    const value = await args.persist(purchased);
    return { ok: true, purchased, value };
  } catch (e) {
    const error = e instanceof Error ? e.message : "post-purchase failed";
    if (args.rollbackTrunk && trunked) {
      const remove = () => provider.removeFromTrunk(purchased.phoneNumber);
      const removed =
        args.trunkRemoveTimeoutMs === undefined
          ? await remove().then(
              () => ({ ok: true as const }),
              (err) => ({ ok: false as const, reason: trunkErrorReason(err) }),
            )
          : await boundedTrunkCall(remove, args.trunkRemoveTimeoutMs);
      if (!removed.ok) {
        try {
          args.onTrunkRemoveFailed?.(removed.reason);
        } catch {
          // A reporter never breaks the rollback.
        }
      }
    }
    // Our own record of the number goes first: from here on nothing routes to it.
    let discarded: boolean | null = null;
    if (args.discard) {
      discarded = await args.discard(purchased).then(
        () => true,
        (err) => {
          // A closed outcome, never the error text (it can quote the number or the supplier).
          console.error("[provision] rollback discard failed:", classifyReleaseFailure(err));
          return false;
        },
      );
    }
    // Best-effort rollback so we don't leak a billed number.
    const released = await provider.release(purchased.sid).then(
      () => true,
      (err) => {
        // Default report: a closed outcome, never the provider's error (its text can quote the number).
        (args.onReleaseError ?? ((x) => console.error("[provision] rollback release failed:", classifyReleaseFailure(x))))(err);
        return false;
      },
    );
    return { ok: false, stage: "rollback", error, purchased, released, discarded };
  }
}
