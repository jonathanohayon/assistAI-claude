// The expired-subscription gate for the paths that PLACE a call (outbound):
// campaign dispatch, the campaign test call and the outbound agent live
// test's config (call-me goes through the full inbound rule instead:
// lib/call-me-gate.ts). SERVER-ONLY. ONE primary-key read of the users row,
// then the pure rule (lib/expired-grace.ts expiredGraceState). The inbound
// config applies the same rule on its own, already-loaded row
// (lib/agent/session-config/trial-gate.ts inboundTrialRefusal).

import { eq } from "drizzle-orm";

import { db } from "@/lib/db";
import { users } from "@/lib/db/schema";
import { expiredGraceState } from "@/lib/expired-grace";

/** The dispatcher's skip reason and the outbound routes' 403 error code. */
export const SUBSCRIPTION_EXPIRED = "subscription_expired" as const;

/**
 * true = the account is expired PAST its grace (or expired without paid_until):
 * place nothing. An unknown account → false (the caller's own lookup refuses it).
 */
export async function expiredGraceRefused(userId: string, now: Date = new Date()): Promise<boolean> {
  return (await expiredGraceOf(userId, now)).refused;
}

/** The same answer, with the account's stored site from the same read (null = no such account). */
export async function expiredGraceOf(userId: string, now: Date = new Date()): Promise<{ refused: boolean; site: string | null }> {
  const [u] = await db
    .select({ subscriptionStatus: users.subscriptionStatus, paidUntil: users.paidUntil, role: users.role, site: users.site })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);
  return { refused: expiredGraceState(u ?? null, now).refused, site: u?.site ?? null };
}
