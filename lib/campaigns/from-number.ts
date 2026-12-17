// A campaign's caller id (campaigns.from_number) — SERVER-ONLY. THE ONE rule
// for "may this account present this number": used by the create
// (app/api/dashboard/campaigns/route.ts), the edit
// (app/api/dashboard/campaigns/[id]/route.ts), the dispatcher
// (lib/campaigns/dispatch.ts) and the test call
// (app/api/dashboard/campaigns/[id]/test-call/route.ts). A source guard
// (scripts/tests/campaign-from-number-guard.test.ts) keeps every write and
// every dial of from_number going through here.
//
// Owned = a phone_numbers row of THIS account (for an admin acting via
// ?asUserId: the TARGET account) with that exact E.164, and no connector claim
// on that row that is not "active" for this account (pending, releasing,
// released, failed, or a claim of another account: lib/connectors/number-claims.ts).
// A released number has no phone_numbers row any more (releaseClaim deletes
// it; the admin numbers route and the trial cleanup delete it too).
//
// No oracle: "another account's number" and "nobody's number" run the SAME
// single query and answer the SAME refusal.
//
// At dial time the stored value is re-checked (a number released since the
// campaign was saved): not owned, or the check throws → the DEFAULT caller id,
// never the unchecked number, plus one admin alert per campaign per day.

import { sql } from "drizzle-orm";
import { NextResponse } from "next/server";

import { alertAdmins } from "@/lib/alerts";
import { errorClassName } from "@/lib/connectors/release-failure";
import { db } from "@/lib/db";
import { logEvent } from "@/lib/logger";

const DAY_MS = 24 * 3600_000;

/** The refusal of a create / edit with a number the account doesn't own. */
export const FROM_NUMBER_NOT_OWNED = "from_number_not_owned" as const;

export function fromNumberNotOwnedResponse(): NextResponse {
  return NextResponse.json({ error: FROM_NUMBER_NOT_OWNED }, { status: 400 });
}

/** One query, whatever the answer: the account may present `e164`. */
export async function isOwnedFromNumber(userId: string, e164: string): Promise<boolean> {
  const r = (await db.execute(sql`
    SELECT 1 FROM phone_numbers p
    WHERE p.user_id = ${userId}::uuid AND p.phone_number = ${e164}
      AND NOT EXISTS (
        SELECT 1 FROM connector_number_claims k
        WHERE k.phone_number_id = p.id AND (k.status <> 'active' OR k.user_id <> p.user_id)
      )
    LIMIT 1
  `)) as unknown as unknown[] | { rows: unknown[] };
  return (Array.isArray(r) ? r : r.rows).length > 0;
}

/** Side effects, swappable by the tests (production never reassigns them). */
export const fromNumberDeps = {
  isOwned: isOwnedFromNumber,
  alert: alertAdmins,
};

/**
 * Create / edit: the value to store. "" (or a non-string) = the default
 * caller id, no query. Anything else must be owned by `userId` (trimmed).
 */
export async function ownedFromNumber(
  userId: string,
  raw: unknown,
): Promise<{ ok: true; fromNumber: string } | { ok: false }> {
  const candidate = typeof raw === "string" ? raw.trim() : "";
  if (!candidate) return { ok: true, fromNumber: "" };
  return (await fromNumberDeps.isOwned(userId, candidate)) ? { ok: true, fromNumber: candidate } : { ok: false };
}

/**
 * Dial time: the stored caller id if the campaign's account still owns it,
 * else undefined (the default caller id). Never throws; a failing check →
 * undefined (fail-open to the DEFAULT, never to the unchecked number).
 */
export async function dialCallerId(input: {
  userId: string;
  campaignId: string;
  fromNumber: string | null | undefined;
}): Promise<string | undefined> {
  const stored = (input.fromNumber ?? "").trim();
  if (!stored) return undefined;
  let owned: boolean;
  try {
    owned = await fromNumberDeps.isOwned(input.userId, stored);
  } catch (e) {
    // The error class only, never its text (a query error quotes its parameters: the number).
    console.error("[campaigns] caller id check failed, default caller id used:", errorClassName(e));
    return undefined;
  }
  if (owned) return stored;
  try {
    // Ids only: never the number.
    await logEvent({
      source: "web",
      event: "campaign_caller_id_fallback",
      level: "warn",
      message: "Campaign caller id no longer owned by the account: default caller id used",
      userId: input.userId,
      metadata: { campaignId: input.campaignId },
    });
    await fromNumberDeps.alert({
      key: `campaign_from_number_not_owned:${input.campaignId}`,
      subject: "Campaign caller id not owned",
      body: `Campaign ${input.campaignId} has a caller id its account no longer owns (released, or never owned). Calls go out with the default caller id until the campaign is edited.`,
      dedupMs: DAY_MS,
    });
  } catch {
    // Observability never blocks the dial.
  }
  return undefined;
}
