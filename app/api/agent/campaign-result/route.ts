import { and, eq, sql } from "drizzle-orm";
import { NextRequest, NextResponse } from "next/server";

import { requireInternalSecret } from "@/lib/api/auth-guards";
import { parseJsonBody } from "@/lib/api/request-parsing";
import { db } from "@/lib/db";
import { campaignCalls, campaignContacts, campaigns, users } from "@/lib/db/schema";
import { CALL_OUTCOMES, type CallOutcome } from "@/lib/campaigns/constants";
import { campaignCallRow } from "@/lib/campaigns/campaign-call-row";
import { captureMode } from "@/lib/campaigns/capture-mode";
import { completeFinishedCampaigns } from "@/lib/campaigns/release";
import { scheduleCampaignCapture } from "@/lib/campaigns/capture-runtime";
import { shouldAnalyze } from "@/lib/campaigns/analysis";
import { scheduleCampaignAnalysis } from "@/lib/campaigns/analysis-runtime";
import { isTestContact } from "@/lib/campaigns/test-contact";
import { logEvent } from "@/lib/logger";

// POST /api/agent/campaign-result  (x-internal-secret)
// Body: { campaignId, contactId, outcome, transcript?, durationSeconds? }
// Enregistre l'appel, fait transitionner le contact (retry ou statut terminal),
// et complète la campagne quand elle est finie (règle de lib/campaigns/release.ts).
// The same call posted again (same contact, same x-call-id) is answered
// { ok: true, duplicate: true } and changes nothing.

const OUTCOME_TO_STATUS: Record<CallOutcome, string> = {
  connected: "completed",
  no_answer: "no_answer",
  voicemail: "voicemail",
  busy: "busy",
  failed: "failed",
};

interface Body {
  campaignId?: string;
  contactId?: string;
  outcome?: string;
  transcript?: Array<{ role: "user" | "assistant"; text: string }>;
  durationSeconds?: number;
}

export async function POST(req: NextRequest) {
  const auth = requireInternalSecret(req);
  if (!auth.ok) return auth.response;

  const parsed = await parseJsonBody<Body>(req);
  if (!parsed.ok) return parsed.response;
  const body = parsed.data;
  const campaignId = body.campaignId ?? "";
  const contactId = body.contactId ?? "";
  if (!campaignId || !contactId) {
    return NextResponse.json({ error: "missing_params" }, { status: 400 });
  }
  const outcome: CallOutcome = CALL_OUTCOMES.includes(body.outcome as CallOutcome)
    ? (body.outcome as CallOutcome)
    : "failed";
  const transcript = Array.isArray(body.transcript) ? body.transcript : [];
  const durationSeconds =
    typeof body.durationSeconds === "number" && body.durationSeconds >= 0
      ? Math.round(body.durationSeconds)
      : 0;

  const [campaign] = await db
    .select()
    .from(campaigns)
    .where(eq(campaigns.id, campaignId))
    .limit(1);
  if (!campaign) {
    return NextResponse.json({ error: "campaign_not_found" }, { status: 404 });
  }
  const [contact] = await db
    .select()
    .from(campaignContacts)
    // The pair must match: another campaign's contact is not found here.
    .where(and(eq(campaignContacts.id, contactId), eq(campaignContacts.campaignId, campaignId)))
    .limit(1);
  if (!contact) {
    return NextResponse.json({ error: "contact_not_found" }, { status: 404 });
  }

  const rules = campaign.retryRules ?? { maxAttempts: 1, retryOn: [], backoffMinutes: 30 };

  const callRow = campaignCallRow(
    {
      campaignId,
      contactId,
      userId: campaign.userId,
      phoneNumber: contact.phoneNumber,
      outcome,
      transcript,
      durationSeconds,
    },
    req,
  );

  // The result of one call is taken ONCE. The worker posts it again after a
  // timeout or a 5xx (same body, same x-call-id: the hash of the call's room,
  // one room per attempt), and campaign_calls has no unique index. So, in one
  // transaction: lock the contact row (two POSTs for one contact wait for
  // each other here), look for this contact's row with this call id, and only
  // when there is none write the row AND the contact's transition together.
  // A repeat (null) answers success and moves no contact; it only re-runs the
  // completion check. A POST that fails before the commit leaves nothing
  // behind, so its retry is a first POST again.
  // No x-call-id (absent or malformed): no identity, every POST is recorded.
  //
  // THE LATE RESULT. A first delivery always writes its call row with the
  // true outcome (nothing is lost: it is captured, analysed and logged like
  // any result). The CONTACT is moved (retry or final status) only if, read
  // under that lock, it is still 'calling': the state the dial left it in.
  // If it is not (ended 'failed' by the release pass, lib/campaigns/release.ts;
  // already final from another result; back in the queue after a relaunch),
  // the contact row is not written at all: never re-queued, never moved
  // backwards. The retry count is read under the lock too.
  // KNOWN LIMIT: the status cannot tell WHICH try a result belongs to. A
  // contact released, relaunched and re-dialled is 'calling' again; if try
  // N's first result arrives during try N+1 it is applied to that dial (and
  // try N+1's own result is then the late one). Needs a result later than the
  // release delay plus a relaunch. Closed when the worker's message says which
  // try it belongs to (pinned as case 8 of campaign-result-late-db).
  // LOCK ORDER: the account's row, the campaign's, then the contact's, as the
  // deletion of an account or of a campaign takes them. The insert below takes
  // the same two locks (campaign_calls references both rows); taken only
  // there, after the contact's, the two transactions would wait for each other.
  const taken = await db.transaction(async (tx) => {
    await tx.select({ id: users.id }).from(users).where(eq(users.id, campaign.userId)).for("key share");
    await tx.select({ id: campaigns.id }).from(campaigns).where(eq(campaigns.id, campaignId)).for("key share");
    const [locked] = await tx
      .select({ status: campaignContacts.status, attempts: campaignContacts.attempts })
      .from(campaignContacts)
      .where(eq(campaignContacts.id, contactId))
      .for("update");
    if (callRow.workerCallId) {
      const [repeat] = await tx
        .select({ id: campaignCalls.id })
        .from(campaignCalls)
        .where(
          and(
            eq(campaignCalls.contactId, contactId),
            eq(campaignCalls.workerCallId, callRow.workerCallId),
          ),
        )
        .limit(1);
      if (repeat) return null;
    }

    const [row] = await tx
      .insert(campaignCalls)
      .values(callRow)
      .returning({ id: campaignCalls.id });

    if (!locked || locked.status !== "calling") return { row, late: true, retry: false };

    // Retry si l'issue est dans retryOn et qu'il reste des tentatives.
    // A test call's contact is never retried (lib/campaigns/test-contact.ts).
    const retry =
      !isTestContact(contact.vars) &&
      !!rules.retryOn?.includes(outcome as "no_answer" | "busy" | "voicemail" | "failed") &&
      locked.attempts < (rules.maxAttempts ?? 1);
    if (retry) {
      await tx
        .update(campaignContacts)
        .set({
          status: "queued",
          claimedAt: null,
          nextAttemptAt: sql`now() + (${rules.backoffMinutes ?? 30} || ' minutes')::interval`,
          callState: "ended",
          callStateAt: sql`now()`,
        })
        .where(eq(campaignContacts.id, contactId));
    } else {
      await tx
        .update(campaignContacts)
        .set({
          status: OUTCOME_TO_STATUS[outcome],
          claimedAt: null,
          callState: "ended",
          callStateAt: sql`now()`,
        })
        .where(eq(campaignContacts.id, contactId));
    }
    return { row, late: false, retry };
  });
  if (taken === null) {
    // The first POST may have committed, then failed on the completion below
    // (its 5xx is why the worker repeats). Idempotent: a no-op otherwise.
    await completeFinishedCampaigns(db, { campaignId });
    return NextResponse.json({ ok: true, duplicate: true });
  }
  const inserted = taken.row;
  const shouldRetry = taken.retry;

  // M3a: campaign field capture, after the response (CAMPAIGN_CAPTURE, off by
  // default: nothing is scheduled, nothing runs).
  if (captureMode() === "on" && inserted) {
    scheduleCampaignCapture({
      callRowId: inserted.id,
      campaignId,
      userId: campaign.userId,
      outcome,
      transcript,
      schema: campaign.extractionSchema,
    });
  }

  // Post-call analysis (success verdict, sentiment, summary), after the
  // response; write-once through the analysis claim. The cron catch-up picks
  // up a call after() missed. No switch: it used to run on the results GET.
  if (inserted && shouldAnalyze(outcome, transcript)) {
    scheduleCampaignAnalysis(inserted.id);
  }

  // Completion: the release pass's own rule and statement
  // (lib/campaigns/release.ts finishedCampaignSql, one fragment for both): a
  // running campaign with at least one contact that is not a test call and no
  // contact at all queued, claimed or calling. A campaign holding only test
  // calls stays open; a completed campaign is never re-opened.
  await completeFinishedCampaigns(db, { campaignId });

  await logEvent({
    source: "agent",
    event: "campaign_call_done",
    message: `Appel campagne ${outcome}`,
    userId: campaign.userId,
    metadata: {
      campaignId,
      contactId,
      outcome,
      durationSeconds,
      retry: shouldRetry ? { inMinutes: rules.backoffMinutes ?? 30 } : null,
      // Only on a late result (the contact was not moved): a boolean, nothing else.
      ...(taken.late ? { late: true } : {}),
    },
  });

  return NextResponse.json({ ok: true });
}
