// numberAvailability, SERVER-ONLY: what the agent's page shows, a button or the
// true reason there is none. The claim's own rule (./number-rule.ts) over plain
// reads: no lock, no write, no provider call, nothing bought. It only INFORMS:
// claimNumber decides again under its locks (the state may change in between).
// A database error THROWS (the page decides what to show then).

import { and, eq, isNull } from "drizzle-orm";

import { db } from "@/lib/db";
import { connectors, users } from "@/lib/db/schema";
import { getCatalogueRow } from "@/lib/products";
import { notTryAccount } from "@/lib/voice-try/predicate";

import { defaultConnectorLimits } from "./limits";
import type { NumberAvailability, NumberUnavailableReason } from "./number-availability-kind";
import { connectorNumberDailyCap, countRecentPurchases } from "./number-cap";
import { accountRefusal, agentRefusal, capRefuses, NUMBER_RULE_ACCOUNT_PICK, oneMoreRefusal, type NumberRuleRefusal } from "./number-rule";
import { connectorNumbersOpen } from "./numbers-switch";
import { offerKey } from "./offer-token";
import { isConnectorUuid } from "./validate";
import { connectorsWriteAllowed, connectorsWriteMode } from "./write-switch";

export type { NumberAvailability, NumberUnavailableReason };

/** Each refusal of the claim → the page's reason. A new refusal does not compile until it has one. */
export const REASON_OF_REFUSAL: Record<NumberRuleRefusal | "daily_purchase_cap", NumberUnavailableReason> = {
  connector_has_number: "has_number",
  number_entitlement_trial_used: "trial_number_used",
  orders_closed: "paid_extra_unavailable",
  extra_number_unavailable: "paid_extra_unavailable",
  number_entitlement_plan_full: "limit_reached",
  max_reached: "limit_reached",
  trial_limit: "limit_reached",
  daily_purchase_cap: "daily_cap",
  claim_in_progress: "claim_in_progress",
  account_inactive: "account_inactive",
  number_entitlement_none: "not_included",
  wrong_site: "not_included",
  number_wrong_site: "not_included",
  not_found: "not_included",
};

const no = (reason: NumberUnavailableReason): NumberAvailability => ({ ok: false, reason });

/**
 * Whose agents, and who is looking. `userId`: the agents' account (the target
 * of an admin's ?asUserId); `sessionIsAdmin`: the signed-in session, as the
 * claim's gate asks.
 */
export type NumberViewer = { userId: string; sessionIsAdmin: boolean };

/** The gate every number route runs first (./numbers-gate.ts), then propose's own: no key, no offer. */
const numbersOpen = (sessionIsAdmin: boolean) =>
  connectorNumbersOpen(sessionIsAdmin) && connectorsWriteAllowed(connectorsWriteMode(), sessionIsAdmin) && offerKey() !== null;

/** The given agents of ONE account: the account's part is read once, the agent's part per agent. */
async function availabilityOf(viewer: NumberViewer, ids: readonly string[]): Promise<NumberAvailability[]> {
  if (!numbersOpen(viewer.sessionIsAdmin)) return ids.map(() => no("numbers_closed"));
  const [account] = await db
    .select(NUMBER_RULE_ACCOUNT_PICK)
    .from(users)
    .where(and(eq(users.id, viewer.userId), notTryAccount(users.id)))
    .limit(1);
  if (!account) return ids.map(() => no("not_included"));
  const first = accountRefusal(account);
  if (first) return ids.map(() => no(REASON_OF_REFUSAL[first]));
  const limits = (await getCatalogueRow()).connectorLimits ?? defaultConnectorLimits();
  const more: NumberRuleRefusal | "daily_purchase_cap" | null =
    (await oneMoreRefusal(db, account, viewer.userId, limits)) ??
    (capRefuses(await countRecentPurchases(db), connectorNumberDailyCap(), account.role) ? "daily_purchase_cap" : null);
  return Promise.all(
    ids.map(async (id) => {
      const refusal = (await agentRefusal(db, account, { userId: viewer.userId, connectorId: id })) ?? more;
      return refusal ? no(REASON_OF_REFUSAL[refusal]) : { ok: true as const };
    }),
  );
}

/** One agent (its page). */
export async function numberAvailability(viewer: NumberViewer, connectorId: string): Promise<NumberAvailability> {
  if (!isConnectorUuid(connectorId)) return no("not_included");
  return (await availabilityOf(viewer, [connectorId.toLowerCase()]))[0];
}

/** Every live agent of the account (the list): connector id → its answer, the account's part read once. */
export async function numberAvailabilities(viewer: NumberViewer): Promise<Record<string, NumberAvailability>> {
  const rows = await db.select({ id: connectors.id }).from(connectors).where(and(eq(connectors.userId, viewer.userId), isNull(connectors.deletedAt)));
  const ids = rows.map((r) => r.id);
  const answers = await availabilityOf(viewer, ids);
  return Object.fromEntries(ids.map((id, i) => [id, answers[i]]));
}
