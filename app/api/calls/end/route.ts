import { eq } from "drizzle-orm";
import { NextRequest, NextResponse } from "next/server";
import { accountTimeZone } from "@/lib/account-timezone";
import { callTypeForCall } from "@/lib/call-type-db";
import { callIdFromRequest } from "@/lib/call-id";
import { markForwardingTestCall } from "@/lib/forwarding-test-db";
import { ownerRecapRunDeps } from "@/lib/owner-recap/deps";
import { runOwnerRecap, type OwnerRecapRunInput } from "@/lib/owner-recap/run";

import { fireCallEndDelivered } from "@/lib/agent/call-end-alert";
import { requireInternalSecret } from "@/lib/api/auth-guards";
import { callInsertValues, parseCallEndBody, testCallInsertValues, type CallEndInput } from "@/lib/call-end-body";
import { fireAgentCallEnd } from "@/lib/connectors/agent-alert-deps";
import { attributionFromToken } from "@/lib/connectors/call-attribution";
import { endKey, endOnce, recapDone, saveCall, type EndAnswer } from "@/lib/calls/save-once";
import { db } from "@/lib/db";
import { calls } from "@/lib/db/schema";
import { getTenantGoogleClients } from "@/lib/google";
import { googleFailureFacts, googleFailureLine } from "@/lib/google-failure";
import { logEvent } from "@/lib/logger";
import { summaryFailedEvent, summaryFailedWhatsappError } from "@/lib/provider-failure-events";
import { callReceivedEvent } from "@/lib/call-received-event";
import { clientConfirmDeps } from "@/lib/client-confirm/deps";
import { sendClientConfirm } from "@/lib/client-confirm/run";
import { featuresForPlan } from "@/lib/plan-features";
import { getPlanFeatureMatrix } from "@/lib/plan-features-storage";
import { DEFAULT_PLAN_KEY, isValidPlanKey, type PlanKey } from "@/lib/plans";
import { tenantCallNumber } from "@/lib/tenant-call-number";
import { getSummaryPromptByPlan } from "@/lib/settings";
import {
  ensureSheet,
  forceTextPhone,
  prependRow,
} from "@/lib/sheets-helpers";
import { summarizeCall, summarySignature } from "@/lib/summarize";
import { accountSite } from "@/lib/site-url";
import { resolveTenant, resolveTenantByUserId } from "@/lib/tenant";
import { checkTwilioMessageStatus } from "@/lib/whatsapp";
import { verifyWhatsAppDelivery } from "@/lib/whatsapp-delivery-check";

const APPELS_SHEET_TITLE = "Appels";
const APPELS_HEADERS = [
  "Date",
  "Heure",
  "Caller",
  "Numéro",
  "Durée",
  "Type",
  "Résumé",
];

/**
 * Vérifie le delivery status Twilio d'un message 8s après l'envoi. Si Twilio
 * a bloqué silencieusement (status undelivered/failed, common reasons :
 * 63016 hors window 24h, 63007 sandbox sans opt-in, etc.), log un event
 * d'erreur queryable dans /dashboard/logs filtre WhatsApp. Async & best-
 * effort, ne bloque pas la response du endpoint.
 */
async function verifyDelivery(
  sid: string,
  recipient: "owner" | "client",
  /** null = not logged (the client's number never goes into events). */
  to: string | null,
  userId: string,
  callId: string,
): Promise<void> {
  await verifyWhatsAppDelivery(
    { sid, recipient, to, userId, callId },
    { sleep: (ms) => new Promise((r) => setTimeout(r, ms)), check: checkTwilioMessageStatus, log: logEvent },
  );
}

/**
 * Heuristique pour déduire le TYPE d'appel à partir du résumé / transcript :
 * RDV, Annulation, Modification, Message, ou Info. Affichage Sheets only.
 */

export async function POST(req: NextRequest) {
  const auth = requireInternalSecret(req);
  if (!auth.ok) {
    await logEvent({
      source: "web",
      event: "calls_end_forbidden",
      message: "Tentative d'accès non autorisée à /api/calls/end",
      level: "warn",
    });
    return auth.response;
  }

  const sent: unknown = await req.json().catch(() => ({}));
  const parsed = parseCallEndBody(sent);
  // Call id (LiveKit room name): body field or the x-call-id header the worker
  // sends with every request. Ties this call to its own tool events.
  const callId = parsed.callId ?? callIdFromRequest(req);
  // The same body again (no answer reached the worker): one call, one row.
  const { status, body } = await endOnce(endKey(callId, sent), (saved) => endCall(parsed, callId, saved));
  return NextResponse.json(body, { status });
}

const answer = (body: Record<string, unknown>, status = 200): EndAnswer => ({ status, body });

async function endCall(parsed: CallEndInput, callId: string | null, saved: () => void): Promise<EndAnswer> {
  const { fromNumber, toNumber, userId, channel, transcript, durationSeconds } = parsed;

  // userId prioritaire (chemin web LiveTest Phase 2) → exact match par PK.
  // Sinon, toNumber (chemin SIP Twilio) → phone_numbers → tenant.
  // Sinon, default tenant — uniquement pour la rétro-compat des très vieux
  // appels où ni userId ni toNumber n'arrivent (devrait plus arriver).
  const tenant = userId
    ? await resolveTenantByUserId(userId)
    : await resolveTenant(toNumber || null, "calls_end");
  if (!tenant) {
    await logEvent({
      source: "tenant",
      event: "tenant_not_found",
      message: `Aucun tenant pour userId=${userId || "(none)"}`,
      level: "error",
      metadata: { userId, toNumber },
    });
    return answer({ error: "no tenant" }, 500);
  }
  // A TEST session (body `isTest: true`, lib/calls/is-test.ts): only the
  // marked row (its minutes and cost count), then return. Skipped for a test:
  // the forwarding setup check, the call_received event, the client WhatsApp
  // confirm, the summary (no LLM call), the call type, the owner WhatsApp
  // recap and its delivery check, the owner e-mail recap, the Google Sheets
  // "Appels" row, the turn-metrics mismatch event. No transcript is written.
  // Absent / false = the real call path below, unchanged.
  if (parsed.isTest) {
    const testAttribution = await attributionFromToken(parsed.connectorRoute, tenant.user.id);
    const { row: testRow } = await saveCall({ ...testCallInsertValues(parsed, tenant.user.id, callId), ...testAttribution });
    saved();
    // The record is stored: an announced « call-end not delivered » incident
    // recovers (lib/agent/call-end-alert.ts). Fired and forgotten: never
    // delays nor changes this answer.
    void fireCallEndDelivered(tenant.user.id);
    await logEvent({
      source: "agent",
      event: "test_session_recorded",
      message: `Test session recorded (${durationSeconds}s), not a call`,
      userId: tenant.user.id,
      metadata: { callId: testRow.id, durationSeconds },
    });
    return answer({ ok: true, callId: testRow.id, test: true });
  }

  // Forwarding setup check, fallback path (call start may have caught it
  // already). Phone calls only: not the web LiveTest, not WhatsApp calls.
  if (!userId && channel !== "whatsapp") {
    await markForwardingTestCall(tenant.user.id, { via: "call_end" });
  }
  const { user, config: cfg } = tenant;

  // B3: the connector this call was routed to, READ BACK from the signed
  // token session-config served (never re-evaluated here). Absent / invalid
  // / any error = {} (today's row). Never throws.
  const attribution = await attributionFromToken(parsed.connectorRoute, user.id);
  const { row: callRow, again } = await saveCall({ ...callInsertValues(parsed, user.id, callId), ...attribution });
  saved();
  // Nothing is left to do (summed up, or nothing to sum up, and its recap went out or its sheet line is written): only the answer was lost.
  if (again && (callRow.summary || transcript.length === 0) && (callRow.whatsappOwnerSid || (await recapDone(user.id, callRow.id)))) return answer({ ok: true, callId: callRow.id });
  // The record is stored: the recovery of an announced « call-end not
  // delivered » incident (lib/agent/call-end-alert.ts), fired and forgotten.
  void fireCallEndDelivered(user.id);
  // Whether the customer's own agent answered: its owner's « it stopped » /
  // « it works again » e-mails (lib/connectors/agent-alert.ts). Real calls
  // only (a test returned above). Fired and forgotten: never delays nor
  // changes this answer.
  if (attribution.connectorId && !again) {
    void fireAgentCallEnd({ userId: user.id, connectorId: attribution.connectorId, callId, at: callRow.createdAt, call: parsed });
  }

  // The worker's turn-metrics summary differed from the one recomputed from
  // its turns: the recomputed one is stored; numbers only in the log.
  if (parsed.turnMetricsMismatch && !again) {
    await logEvent({
      source: "agent",
      event: "turn_metrics_mismatch",
      message: `Turn metrics (${parsed.turnMetricsMismatch.kind}): the worker's p50 / max differ from the recomputed ones`,
      level: "warn",
      userId: user.id,
      metadata: { callId: callRow.id, ...parsed.turnMetricsMismatch },
    });
  }

  if (!again) {
    await logEvent({
      source: "agent",
      event: "call_received",
      userId: user.id,
      ...callReceivedEvent({ fromNumber, toNumber, callId: callRow.id, transcriptEntries: transcript.length }),
    });
  }

  // What an earlier try of this call already sent stays.
  let clientSid: string | null = callRow.whatsappClientSid;
  let ownerSid: string | null = callRow.whatsappOwnerSid;
  let waError: string | null = null;

  // Matrice features (admin/Réglages partagés) → décide si on envoie le
  // recap client (whatsapp_confirm) et/ou le recap owner (whatsapp_recap).
  // Read une fois par appel : c'est négligeable vs. le coût de l'appel.
  const planMatrix = await getPlanFeatureMatrix();
  const tenantFeatures = featuresForPlan(planMatrix, user.subscriptionPlan);

  // Client confirm: ONLY after a PROVEN booking / cancel / reschedule of this
  // call, with a text built from that tool event (never the model's recap:
  // the caller ID can be spoofed). One per destination per call, at most 3
  // per number per day. lib/client-confirm/run.ts.
  // It needs neither the transcript nor the summary, so it runs BEFORE the
  // empty-transcript and failed-summary exits below: a proven booking still
  // gets its confirm. The owner recap stays after them, unchanged.
  //
  // PSTN: the per-language approved template (WHATSAPP_CLIENT_TEMPLATE_SID_<LANG>,
  // else the legacy SID), only its {{1}} value is ours. WhatsApp channel: the
  // 24 h window is open (the caller just reached us there) → free-form.
  {
    const isWhatsappChannel = channel === "whatsapp";
    const tenantLang = (cfg.primaryLanguage ?? "fr").toUpperCase();
    const langKey = `WHATSAPP_CLIENT_TEMPLATE_SID_${tenantLang}`;
    const clientTemplate = isWhatsappChannel
      ? undefined
      : process.env[langKey] || process.env.WHATSAPP_CLIENT_TEMPLATE_SID;
    const confirm = await sendClientConfirm(
      {
        userId: user.id,
        call: {
          id: callRow.id,
          userId: user.id,
          callId: callRow.callId ?? "",
          createdAt: callRow.createdAt,
          durationSeconds: callRow.durationSeconds ?? 0,
        },
        fromNumber,
        enabled: tenantFeatures.whatsapp_confirm !== false,
        channel,
        lang: cfg.primaryLanguage ?? "fr",
        signature: summarySignature(cfg.business),
        callNumber: () => tenantCallNumber(user.id, toNumber || null),
        templateSid: clientTemplate || undefined,
      },
      clientConfirmDeps,
    );
    if (confirm.sent) {
      clientSid = confirm.sid;
      void verifyDelivery(confirm.sid, "client", null, user.id, callRow.id);
    } else if (confirm.reason === "send_failed") {
      // confirm.error is the closed WhatsApp failure code (lib/client-confirm/run.ts).
      waError = `client: ${confirm.error}`;
    }
  }

  // The owner recap (lib/owner-recap/run.ts). `summary: null` = the minimal
  // recap, sent ONLY when the worker reported an unconfirmed write
  // (`unconfirmedWrites`, lib/owner-recap/unconfirmed-lines.ts): that line
  // reaches the owner even when the transcript is empty or the summary failed.
  const ownerRecap = (summary: OwnerRecapRunInput["summary"]) =>
    runOwnerRecap(
      {
        userId: user.id,
        callRowId: callRow.id,
        workerCallId: callId ?? null,
        call: {
          id: callRow.id,
          userId: user.id,
          callId: callRow.callId ?? "",
          createdAt: callRow.createdAt,
          durationSeconds: callRow.durationSeconds ?? 0,
        },
        cfg,
        features: tenantFeatures,
        site: accountSite(user.site),
        fromNumber,
        transcriptEntries: transcript.length,
        summary,
        unconfirmed: parsed.unconfirmedWrites,
      },
      {
        ...ownerRecapRunDeps,
        verifyDelivery: (sid) => void verifyDelivery(sid, "owner", cfg.ownerWhatsapp, user.id, callRow.id),
      },
    );
  const withOwnerError = (err: string | null) => (err ? (waError ? waError + " | " : "") + err : waError);

  if (transcript.length === 0) {
    await logEvent({
      source: "agent",
      event: "call_skipped_empty",
      message: "Transcript vide — aucun récap envoyé",
      level: "warn",
      userId: user.id,
      metadata: { callId: callRow.id },
    });
    if (parsed.unconfirmedWrites.length > 0) {
      const r = await ownerRecap(null);
      ownerSid = r.ownerSid ?? ownerSid;
      waError = withOwnerError(r.ownerError);
    }
    if (clientSid || waError || ownerSid) {
      await db
        .update(calls)
        .set({ whatsappClientSid: clientSid, whatsappError: waError, ...(ownerSid ? { whatsappOwnerSid: ownerSid } : {}) })
        .where(eq(calls.id, callRow.id));
    }
    return answer({
      ok: true,
      callId: callRow.id,
      skipped: "empty transcript",
    });
  }

  let summary;
  try {
    // Optional per-plan custom system prompt from /admin. Fallback sur le
    // DEFAULT_SUMMARY_PROMPT hardcodé si l'admin n'a rien défini pour ce plan.
    const summaryByPlan = await getSummaryPromptByPlan();
    const planKey: PlanKey = isValidPlanKey(user.subscriptionPlan)
      ? user.subscriptionPlan
      : DEFAULT_PLAN_KEY;
    const customPrompt = summaryByPlan[planKey] || null;
    // Génère le summary dans la langue principale du tenant
    // (cfg.primaryLanguage) pour que for_client / for_owner soient en
    // FR/HE/EN selon le choix du tenant. Fallback fr si non set.
    const targetLang = cfg.primaryLanguage ?? "fr";
    // Signed with the tenant's OWN business name (company sheet, read from
    // agent_configs.business), or not signed at all when it has none.
    // #671: a GPT-Live call → the recap reads the caller's side only (the stored transcript stays whole).
    summary = await summarizeCall(transcript, customPrompt, targetLang, summarySignature(cfg.business), parsed.recapCallerOnly);
    await logEvent({
      source: "summary",
      event: "summary_generated",
      message: `Résumé généré (${summary.raw.length} chars)`,
      userId: user.id,
      metadata: { callId: callRow.id },
    });
  } catch (e) {
    // The summary supplier's text is stored and answered NOWHERE: the column,
    // the event and the worker's answer carry the closed outcome
    // (lib/provider-failure-events.ts).
    const summaryError = summaryFailedWhatsappError(e, null);
    if (parsed.unconfirmedWrites.length > 0) {
      const r = await ownerRecap(null);
      ownerSid = r.ownerSid ?? ownerSid;
      waError = withOwnerError(r.ownerError);
    }
    await db
      .update(calls)
      .set({
        ...(ownerSid ? { whatsappOwnerSid: ownerSid } : {}),
        whatsappClientSid: clientSid,
        whatsappError: summaryFailedWhatsappError(e, waError),
        callType: await callTypeForCall({
          userId: user.id,
          endedAt: callRow.createdAt,
          callId,
          durationSeconds: durationSeconds ?? 0,
          summary: "",
          transcript: transcript.map((t) => t.text),
        }),
      })
      .where(eq(calls.id, callRow.id));
    await logEvent({
      source: "summary",
      event: "summary_failed",
      level: "error",
      userId: user.id,
      ...summaryFailedEvent(callRow.id, e),
    });
    return answer({ ok: false, error: summaryError }, 500);
  }

  // Call type: deterministic tool events first, keywords as fallback.
  const callType = await callTypeForCall({
    userId: user.id,
    endedAt: callRow.createdAt,
    callId,
    durationSeconds: durationSeconds ?? 0,
    summary: summary.raw,
    transcript: transcript.map((t) => t.text),
  });
  await db
    .update(calls)
    .set({ summary: summary.raw, callType })
    .where(eq(calls.id, callRow.id));

  // The owner recap, WhatsApp then e-mail (lib/owner-recap/run.ts): the
  // 5-minute dedup (a recent DELIVERED owner message: retries, glitched
  // calls; a send reported undelivered does not count) and the ≤ 1-entry
  // transcript skip, both logged; the delivery check; the e-mail
  // fire-and-forget. A recap with an unconfirmed-write line skips neither.
  {
    const r = await ownerRecap({ forOwner: summary.forOwner, ownerMessage: summary.ownerMessage });
    ownerSid = r.ownerSid ?? ownerSid;
    waError = withOwnerError(r.ownerError);
  }

  await db
    .update(calls)
    .set({
      whatsappClientSid: clientSid,
      whatsappOwnerSid: ownerSid,
      whatsappError: waError,
    })
    .where(eq(calls.id, callRow.id));

  // Push au TOP de la sheet "Appels" (le plus récent en haut). Best-effort :
  // on log l'erreur mais on ne fait pas planter le endpoint si Sheets fail.
  // Le récap WhatsApp est plus critique que le log Sheets.
  try {
    const google = await getTenantGoogleClients(user.id);
    if (google?.sheetId) {
      const now = new Date();
      const timeZone = accountTimeZone({ id: user.id, timeZone: google.timeZone });
      const date = now.toLocaleDateString("fr-FR", {
        timeZone,
        day: "2-digit",
        month: "2-digit",
        year: "numeric",
      });
      const heure = now.toLocaleTimeString("fr-FR", {
        timeZone,
        hour: "2-digit",
        minute: "2-digit",
      });
      const dur = durationSeconds;
      const durFormatted =
        typeof dur === "number" && dur > 0
          ? `${Math.floor(dur / 60)}:${String(dur % 60).padStart(2, "0")}`
          : "";
      // Format local du numéro pour lisibilité (cohérent avec ce que dit
      // l'agent au téléphone). +972 → 0XXX.
      const localFromNumber = fromNumber.startsWith("+972")
        ? "0" + fromNumber.slice(4)
        : fromNumber;
      const sheetId = await ensureSheet({
        sheets: google.sheets,
        spreadsheetId: google.sheetId,
        title: APPELS_SHEET_TITLE,
        headers: APPELS_HEADERS,
      });
      await prependRow({
        sheets: google.sheets,
        spreadsheetId: google.sheetId,
        sheetId,
        sheetTitle: APPELS_SHEET_TITLE,
        newRow: [
          date,
          heure,
          "", // caller name pas connu ici (l'agent ne le passe pas) — vide
          forceTextPhone(localFromNumber),
          durFormatted,
          callType,
          summary.forOwner.slice(0, 500), // truncate pour pas saturer la cellule
        ],
      });
      await logEvent({
        source: "sheets",
        event: "call_log_added",
        message: `Appel loggé dans Sheets · ${callType}`,
        userId: user.id,
        metadata: { callId: callRow.id, type: callType },
      });
    }
  } catch (e) {
    const facts = googleFailureFacts(e, "sheet"); // closed codes only, never the error's text
    await logEvent({
      source: "sheets",
      event: "call_log_failed",
      message: `Push Appels échoué : ${googleFailureLine(facts)}`,
      level: "error",
      userId: user.id,
      metadata: { callId: callRow.id, ...facts },
    });
  }

  return answer({
    ok: true,
    callId: callRow.id,
    tenant: { id: user.id, email: user.email, displayName: user.displayName },
    summary: summary.raw,
    delivered: { client: !!clientSid, owner: !!ownerSid },
    error: waError,
  });
}
