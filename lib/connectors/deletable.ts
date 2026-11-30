// Which connector cards may be deleted (C1b). Pure, client-safe (imports only
// the pure entitlement rules).
//
// ONE rule:
//   - the derived legacy card is NEVER deletable (it has no row to delete);
//   - the FIRST connector (index 0 of the page's list, which the loader
//     orders by created_at, id: the oldest row, or the derived legacy card)
//     is NOT deletable while the connect product is active;
//   - every other connector is deletable.
//
// "The first connector is locked" (firstConnectorLocked, the ONE place that
// decides the lock; connectProductActive feeds it):
//   subscription status is active, trialing or trial_paused (lib/trial.ts's
//   trial statuses + a paid subscription), AND the account OWNS connect
//   (lib/connect-ownership.ts ownsConnect: the page's and the create's own
//   rule: it holds connect, including an ACTIVE per-product connect trial or
//   an admin-role account, AND CLIENT_AGENT is open for it), AND the account
//   is NOT an admin-role account (an admin owns connect, but has no plan
//   whose included connector needs protecting). A grandfathered account does
//   not own connect. With ?asUserId every input is the TARGET account's.
// Anything else (expired, canceled, unpaid, connect not owned, an admin-role
// account) → not locked → the first connector is deletable too.

import { ownsConnect } from "../connect-ownership";
import { entitledProducts, type EntitlementInput } from "../product-entitlement";
import type { ConnectorView } from "./types";

const ACTIVE_STATUSES: readonly string[] = ["active", "trialing", "trial_paused"];

/** Protects the connector included in a customer's plan. */
export function firstConnectorLocked(status: string | null, ownsConnect: boolean, accountIsAdmin: boolean): boolean {
  return status !== null && ACTIVE_STATUSES.includes(status) && ownsConnect && !accountIsAdmin;
}

/**
 * Whether the account's first connector is locked (the `productActive` the
 * page and the DELETE pass to connectorDeletable). `accountIsAdmin`: the
 * account's OWN role is admin; `clientAgentGate`:
 * clientAgentEnabled(clientAgentMode(env), accountIsAdmin) for that account.
 */
export function connectProductActive(input: EntitlementInput, accountIsAdmin: boolean, clientAgentGate: boolean): boolean {
  return firstConnectorLocked(input.subscriptionStatus, ownsConnect(entitledProducts(input), accountIsAdmin, clientAgentGate), accountIsAdmin);
}

export function connectorDeletable(args: { derived: boolean; index: number; productActive: boolean }): boolean {
  if (args.derived) return false;
  return !(args.index === 0 && args.productActive);
}

/** A card before the deletable flag is set (what the row / legacy views build). */
export type ConnectorCard = Omit<ConnectorView, "deletable">;

/** The cards, in the page's order (oldest first), with `deletable` set by the rule above. */
export function withDeletable(cards: ConnectorCard[], productActive: boolean): ConnectorView[] {
  return cards.map((c, index) => ({ ...c, deletable: connectorDeletable({ derived: c.derived, index, productActive }) }));
}
