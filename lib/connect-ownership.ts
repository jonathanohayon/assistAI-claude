// "This account owns Connect": ONE rule, asked by three callers.
//
//   owns connect = the account HOLDS connect (lib/product-menu.ts holdsEntry:
//                  an admin-role account holds every entry; otherwise its
//                  entitlement lists connect: the product itself, a paid
//                  add-on, or an ACTIVE per-product trial)
//              AND the CLIENT_AGENT gate is open for that account
//                  (lib/tools/client-agent-switch.ts clientAgentEnabled:
//                  "all", or "admin" for an admin-role account).
//
// A GRANDFATHERED account (no valid users.products record) does not hold
// connect (lib/product-entitlement.ts never lists it), so it does NOT own it,
// unless it runs an active connect trial or is an admin-role account.
//
// The callers:
//   - the connect page (lib/connect-page-view.ts): the brick shows iff owned;
//   - the connector create (lib/connectors/write.ts): 409 connect_not_owned
//     iff not owned;
//   - the first connector's delete lock (lib/connectors/deletable.ts
//     connectProductActive): the product is active iff owned AND the
//     subscription is live.
// scripts/tests/connect-ownership.test.ts proves the three agree in every
// cell. Pure and client-safe: no env var, no database.

import type { Entitlement } from "./product-entitlement";
import { holdsEntry, type ProductEntryState } from "./product-menu";

/** THE rule, from the account's entitlement, its own role and its CLIENT_AGENT result. */
export function ownsConnect(entitlement: Pick<Entitlement, "entries">, accountIsAdmin: boolean, clientAgentGate: boolean): boolean {
  return clientAgentGate && holdsEntry(entitlement, "connect", accountIsAdmin);
}

/**
 * The same rule for a caller that holds only the account's menu entry (the
 * connect page): menu.connect "owned" = holdsEntry AND (admin OR the gate),
 * so with the gate open it IS holdsEntry. Not a second rule: the table test
 * pins ownsConnectFromMenu(productMenu(...).connect, gate) === ownsConnect(...)
 * in every cell.
 */
export function ownsConnectFromMenu(menuConnect: ProductEntryState, clientAgentGate: boolean): boolean {
  return clientAgentGate && menuConnect.state === "owned";
}
