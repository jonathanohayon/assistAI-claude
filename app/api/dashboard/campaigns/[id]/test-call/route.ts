import { and, eq, sql } from "drizzle-orm";
import { NextRequest, NextResponse } from "next/server";

import { db } from "@/lib/db";
import { campaignContacts, campaigns } from "@/lib/db/schema";
import { markIfAllowed, noteCheck } from "@/lib/call-centres-api/dial-check";
import { CALL_CENTRES_SITE } from "@/lib/call-centres-api/site";
import { oldestTenantNumber } from "@/lib/phone/oldest-number";
import { dialOneNow } from "@/lib/campaigns/dispatch";
import { dialCallerId } from "@/lib/campaigns/from-number";
import { parseJsonBody } from "@/lib/api/request-parsing";
import { safeErrorResponse } from "@/lib/api/safe-error";
import { resolveTargetUserId } from "@/lib/campaigns/scope";
import { unverifiedRefusal } from "@/lib/api/verified-gate";
import { outboundCampaignsGate } from "@/lib/campaigns/plan-gate";
import { isDialOutcomeUnknown } from "@/lib/campaigns/dial-outcome";
import { salesTrialGate } from "@/lib/campaigns/sales-trial-gate";
import { logEvent } from "@/lib/logger";
import { consumeRateLimit } from "@/lib/rate-limit-db";
import { testCallLimitOpts, testCallRateLimited } from "@/lib/campaigns/test-call-limit";
import { testContactVars } from "@/lib/campaigns/test-contact";
import { siteOnlyRefusal } from "@/lib/api/site-guard";
import { managedCampaignRefusal, managedCampaignRefusalById } from "@/lib/campaigns/managed-campaign";
import { managedAgentRefusal } from "@/lib/campaigns/managed-agent";
import { expiredGraceRefused, SUBSCRIPTION_EXPIRED } from "@/lib/expired-grace-gate";

interface Ctx {
  params: Promise<{ id: string }>;
}

// POST /api/dashboard/campaigns/[id]/test-call  body { phoneNumber }
// Compose UN appel test immédiat vers `phoneNumber` via la persona de la
// campagne, en BYPASSANT la fenêtre horaire et la file. Crée un contact de
// test (vars.__test) pour que le worker puisse fetch campaign-config + poster
// le résultat normalement.

const E164 = /^\+[1-9]\d{6,14}$/;

export async function POST(req: NextRequest, ctx: Ctx) {
  const r = await resolveTargetUserId(req);
  if ("unauthorized" in r)
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if ("unverified" in r)
    return unverifiedRefusal();
  if ("forbidden" in r)
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  // Site guard (lib/api/site-guard.ts, reception + leads only): any other site's account → 404, before anything else.
  const siteRefusal = await siteOnlyRefusal(r.userId, ["reception", "leads"]);
  if (siteRefusal) return siteRefusal;
  const { id } = await ctx.params;
  // One of the call-centres app: said rather than anything about the plan, the trial or the number.
  const refuse = async (answer: NextResponse) => (await managedCampaignRefusalById(r.userId, id)) ?? answer;
  // Plan gate (same rule as the UI): admins, or plans with outbound_campaigns.
  const planGate = await outboundCampaignsGate();
  if (planGate) return refuse(planGate);
  // An expired subscription past its grace (lib/expired-grace.ts) places
  // nothing, like the dispatcher: 403, no test contact written, no dial.
  if (await expiredGraceRefused(r.userId)) return refuse(NextResponse.json({ error: SUBSCRIPTION_EXPIRED }, { status: 403 }));
  // The sales trial (over, or its minutes used): the dispatcher's own gate.
  // Whatever CAMPAIGN_DISPATCH says: this call is always real. A gate that
  // can't be read places nothing.
  try {
    const trialRefusal = await salesTrialGate(r.userId);
    if (trialRefusal) return await refuse(NextResponse.json({ error: trialRefusal }, { status: 403 }));
  } catch (e) {
    return safeErrorResponse({ code: "dial_failed", route: "campaigns/test-call", error: e, userId: r.userId, status: 503 });
  }

  const parsed = await parseJsonBody<{ phoneNumber?: string }>(req);
  if (!parsed.ok) return refuse(parsed.response);
  const body = parsed.data;
  const phoneNumber = (body.phoneNumber ?? "").trim();
  if (!E164.test(phoneNumber)) {
    return refuse(NextResponse.json({ error: "invalid_phone" }, { status: 400 }));
  }

  const [found] = await db
    .select({ campaign: campaigns, site: sql<string>`(SELECT owner.site FROM users owner WHERE owner.id = ${campaigns}.user_id)` })
    .from(campaigns)
    .where(and(eq(campaigns.id, id), eq(campaigns.userId, r.userId)))
    .limit(1);
  if (!found)
    return NextResponse.json({ error: "not_found" }, { status: 404 });
  const { campaign, site } = found;
  const managedCampaign = managedCampaignRefusal(campaign);
  if (managedCampaign) return managedCampaign;
  const managed = await managedAgentRefusal(campaign.agentId);
  if (managed) return managed;

  // Caller-id: the campaign's number if the account still owns it
  // (lib/campaigns/from-number.ts, re-checked at dial time: a number released
  // since the save, or a failing check → the default), else the tenant's
  // OLDEST number (same line as call-me, see lib/phone/oldest-number.ts).
  let fromNumber =
    (await dialCallerId({ userId: r.userId, campaignId: id, fromNumber: campaign.fromNumber })) ?? "";
  if (!fromNumber) {
    fromNumber = (await oldestTenantNumber(r.userId)) ?? "";
  }
  if (!fromNumber) {
    return NextResponse.json({ error: "no_caller_id" }, { status: 409 });
  }

  // Counted BEFORE the dial (and before the test contact is written), for the
  // account the call is FOR (the ?asUserId target when an admin acts).
  const limit = await consumeRateLimit(testCallLimitOpts(r.userId));
  if (!limit.ok) return testCallRateLimited(limit);

  // Contact de test marqué (status 'calling' → ignoré par le dispatcher).
  const insert = (x: Pick<typeof db, "insert">) =>
    x
      .insert(campaignContacts)
      .values({
        campaignId: id,
        userId: r.userId,
        phoneNumber,
        contactName: "Test",
        vars: testContactVars(),
        status: "calling",
        attempts: 1,
      })
      .returning();
  let contact: { id: string };
  if (site === CALL_CENTRES_SITE) {
    // Its agent is read in the insert's transaction (lib/call-centres-api/dial-check.ts).
    const checked = await markIfAllowed(r.userId, id, insert);
    if (checked.ok || checked.refusal !== "unread") await noteCheck("read");
    else if (checked.why !== "busy") await noteCheck("unread");
    if (!checked.ok) {
      return checked.refusal === "unread"
        ? safeErrorResponse({ code: "dial_failed", route: "campaigns/test-call", error: checked.error, userId: r.userId, status: 503 })
        : NextResponse.json({ error: checked.refusal }, { status: 409 });
    }
    [contact] = checked.marked;
  } else {
    [contact] = await insert(db);
  }

  try {
    const { roomName } = await dialOneNow({
      phoneNumber,
      fromNumber,
      campaignId: id,
      contactId: contact.id,
      userId: r.userId,
    });
    await logEvent({
      source: "web",
      event: "campaign_test_call",
      message: `Appel test immédiat (contact ${contact.id})`,
      userId: r.userId,
      metadata: { campaignId: id, contactId: contact.id, roomName },
    });
    return NextResponse.json({ ok: true, roomName });
  } catch (e) {
    // Guarded: only while the contact is still in the state this route left
    // it in ('calling', as inserted above). A dial can throw after the call
    // really went out; a result recorded (or a release) in between is kept.
    // Outcome unknown (timeout, lost connection: the phone may be ringing):
    // left 'calling', as the dispatcher does, so the real result still
    // applies; if none comes, the release pass ends it.
    if (!isDialOutcomeUnknown(e)) {
      await db
        .update(campaignContacts)
        .set({ status: "failed" })
        .where(and(eq(campaignContacts.id, contact.id), eq(campaignContacts.status, "calling")));
    }
    // W2: the code only (campaign-launch.tsx shows testCallError); the
    // dial detail (LiveKit / SIP text) to the log + the admin-only event.
    return safeErrorResponse({ code: "dial_failed", route: "campaigns/test-call", error: e, userId: r.userId, status: 502 });
  }
}
