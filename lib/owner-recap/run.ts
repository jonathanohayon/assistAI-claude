// The owner recap after a call (WhatsApp, then e-mail), with every side
// effect injected (lib/owner-recap/deps.ts wires the real ones), called by
// app/api/calls/end/route.ts.
//
// Without an unconfirmed-write line this is the route's owner recap as
// before, step for step: the 5-minute dedup and the ≤ 1-entry transcript skip
// (logged), the WhatsApp send + its delivery check, the e-mail fire-and-forget.
//
// WITH a line (lib/owner-recap/unconfirmed-lines.ts), the line must reach the
// owner: the dedup and the short-transcript skip do not apply, and the route
// also calls this when the transcript is empty or the summary failed — then
// with `summary: null`, a MINIMAL recap: the heading, the lines, the caller.
// Only the channel gates (ownerRecapChannels) still decide. One line-bearing
// recap per call: once one went out (event owner_recap_lines_sent, keyed by
// the worker's call id), a retried call-end sends no line again.

import type { JoinCall } from "@/lib/calls/core";
import { phoneFields } from "@/lib/event-pii";
import type { LogEvent } from "@/lib/logger";
import type { OwnerMessage } from "@/lib/owner-message";
import type { RecapLocale, RecapStrings } from "@/lib/owner-recap-email";
import type { OwnerRecapEmailInput, OwnerRecapEmailOutcome } from "@/lib/owner-recap-email-send";
import { ownerRecapChannels, type OwnerRecapConfig } from "@/lib/owner-recap-gates";
import { toRecapLocale, type sendOwnerRecapWhatsApp } from "@/lib/owner-recap-whatsapp";
import type { Site } from "@/lib/sites";
import { failureOf, type WhatsAppResult } from "@/lib/whatsapp";

import {
  resolveUnconfirmedLines,
  type CallToolEvent,
  type UnconfirmedLine,
  type UnconfirmedWrite,
} from "./unconfirmed-lines";

/** The owner WhatsApp recap's dedup window (unchanged). */
export const OWNER_RECAP_DEDUP_MS = 5 * 60 * 1000;

/** The event recording that a line-bearing recap went out for a call. */
export const LINES_SENT_EVENT = "owner_recap_lines_sent";

export interface RecentOwnerEvent {
  event: string;
  metadata: unknown;
}

export interface OwnerRecapRunDeps {
  /** whatsapp events notify_sent / whatsapp_sent_owner / whatsapp_undelivered_owner since `since`. */
  recentOwnerEvents: (userId: string, since: Date) => Promise<RecentOwnerEvent[]>;
  /** The call's tool events (lib/calls/query.ts loadEventsFor, TOOL_EVENTS). */
  loadToolEvents: (userId: string, call: JoinCall) => Promise<CallToolEvent[]>;
  /** The account has somewhere to record orders (Google connected and an orders sheet). Absent = yes. */
  ordersKept?: (userId: string) => Promise<boolean>;
  /** A line-bearing recap already went out for this worker call id. */
  linesAlreadySent: (userId: string, workerCallId: string) => Promise<boolean>;
  strings: (locale: RecapLocale) => Promise<RecapStrings>;
  sendWhatsApp: (input: Parameters<typeof sendOwnerRecapWhatsApp>[0], t: RecapStrings) => Promise<WhatsAppResult>;
  sendEmail: (input: OwnerRecapEmailInput) => Promise<OwnerRecapEmailOutcome>;
  log: (e: LogEvent) => Promise<unknown>;
  /** The delayed delivery check of a sent owner WhatsApp (fire-and-forget). */
  verifyDelivery: (sid: string) => void;
  senderConfigured: (site: Site) => boolean;
  now: () => number;
}

export interface OwnerRecapRunInput {
  userId: string;
  /** calls row id, for the events. */
  callRowId: string;
  /** The worker's call id (LiveKit room), null for an old worker. */
  workerCallId: string | null;
  call: JoinCall;
  cfg: OwnerRecapConfig & { ownerWhatsapp?: string | null; primaryLanguage?: string | null; business?: unknown };
  features: { whatsapp_recap?: boolean } | null | undefined;
  site: Site;
  fromNumber: string;
  transcriptEntries: number;
  /** The model's summary; null = none (empty transcript, failed summary). */
  summary: { forOwner: string; ownerMessage?: OwnerMessage | null } | null;
  unconfirmed: readonly UnconfirmedWrite[];
}

export interface OwnerRecapRunResult {
  ownerSid: string | null;
  /** "owner: <closed WhatsApp failure code>" when the WhatsApp send failed, else null. */
  ownerError: string | null;
  /** The unconfirmed-write lines the recap carried (0 = none). */
  lines: number;
}

/** Today's dedup rule: a recent owner message that was not reported undelivered. */
export function recentOwnerMessageExists(events: readonly RecentOwnerEvent[]): boolean {
  // Sends later reported undelivered never reached the owner: no dedup.
  const undeliveredSids = new Set<string>();
  for (const e of events) {
    if (e.event !== "whatsapp_undelivered_owner") continue;
    const sid = (e.metadata as { sid?: string } | null)?.sid;
    if (sid) undeliveredSids.add(sid);
  }
  return events.some((e) => {
    if (e.event === "whatsapp_undelivered_owner") return false;
    if (e.event === "notify_sent") return true; // legacy, no delivery check
    const sid = (e.metadata as { sid?: string } | null)?.sid;
    return !sid || !undeliveredSids.has(sid);
  });
}

async function linesFor(input: OwnerRecapRunInput, deps: OwnerRecapRunDeps): Promise<UnconfirmedLine[]> {
  if (input.unconfirmed.length === 0) return [];
  if (input.workerCallId) {
    let already = false;
    try {
      already = await deps.linesAlreadySent(input.userId, input.workerCallId);
    } catch {
      // Unknown: send. A repeated warning beats a lost one.
    }
    if (already) {
      await deps.log({
        source: "agent",
        event: "owner_recap_lines_duplicate",
        message: "Unconfirmed-write lines already sent for this call: not repeated",
        userId: input.userId,
        metadata: { callId: input.callRowId, lines: input.unconfirmed.length },
      });
      return [];
    }
  }
  let events: CallToolEvent[] = [];
  try {
    events = await deps.loadToolEvents(input.userId, input.call);
  } catch {
    // No proof readable: every write stays "not known" (never "done").
  }
  let ordersKept = true;
  if (deps.ordersKept && input.unconfirmed.some((w) => w.tool === "order" && w.outcome === "not_known")) {
    try {
      ordersKept = await deps.ordersKept(input.userId);
    } catch {
      // Unknown: the owner is asked to check their sheet.
    }
  }
  return resolveUnconfirmedLines(input.unconfirmed, events, ordersKept);
}

export async function runOwnerRecap(input: OwnerRecapRunInput, deps: OwnerRecapRunDeps): Promise<OwnerRecapRunResult> {
  const { userId, cfg } = input;
  const channels = ownerRecapChannels(cfg, input.features, () => deps.senderConfigured(input.site));
  const deliverable = channels.whatsapp || channels.email === "on";
  const lines = deliverable ? await linesFor(input, deps) : [];
  const carries = lines.length > 0;
  const result: OwnerRecapRunResult = { ownerSid: null, ownerError: null, lines: lines.length };
  if (!input.summary && !carries) return result;
  const forOwner = input.summary?.forOwner ?? "";
  const ownerMessage = input.summary?.ownerMessage;

  // The call-specific skips, unless the recap carries a line.
  let skipOwnerReason: "dedup_recent_owner_message" | "transcript_too_short" | null = null;
  if (!carries) {
    const recent = recentOwnerMessageExists(await deps.recentOwnerEvents(userId, new Date(deps.now() - OWNER_RECAP_DEDUP_MS)));
    skipOwnerReason = recent ? "dedup_recent_owner_message" : input.transcriptEntries <= 1 ? "transcript_too_short" : null;
  }

  if (channels.whatsapp && skipOwnerReason !== null) {
    // Explicit trace: otherwise a missing recap looks like a silent bug.
    await deps.log({
      source: "whatsapp",
      event: "whatsapp_skipped_owner_dedup",
      message: `Recap proprio sauté (${skipOwnerReason}) — transcript=${input.transcriptEntries} entries`,
      userId,
      metadata: {
        callId: input.callRowId,
        ...phoneFields("to", cfg.ownerWhatsapp),
        reason: skipOwnerReason,
        transcriptEntries: input.transcriptEntries,
      },
    });
  }

  if (channels.whatsapp && skipOwnerReason === null) {
    // Wrapper in the tenant's language (the owner recap email's strings).
    const t = await deps.strings(toRecapLocale(cfg.primaryLanguage));
    const r = await deps.sendWhatsApp(
      {
        to: cfg.ownerWhatsapp ?? "",
        forOwner,
        fromNumber: input.fromNumber,
        primaryLanguage: cfg.primaryLanguage,
        // The caller's dictated message, quoted word for word by the code.
        ownerMessage,
        ...(carries ? { unconfirmedLines: lines } : {}),
      },
      t,
    );
    if (r.ok && r.sid) {
      result.ownerSid = r.sid;
      await deps.log({
        source: "whatsapp",
        event: "whatsapp_sent_owner",
        message: "WhatsApp envoyé au proprio",
        userId,
        metadata: { callId: input.callRowId, sid: r.sid, ...phoneFields("to", cfg.ownerWhatsapp) },
      });
      deps.verifyDelivery(r.sid);
    } else {
      // The closed failure code (stored in calls.whatsapp_error), never the provider text.
      result.ownerError = `owner: ${failureOf(r)}`;
      await deps.log({
        source: "whatsapp",
        event: "whatsapp_failed_owner",
        // The event code + a closed `failure`: never the provider text.
        message: "whatsapp_failed_owner",
        level: "error",
        userId,
        metadata: { callId: input.callRowId, ...phoneFields("to", cfg.ownerWhatsapp), failure: failureOf(r) },
      });
    }
  }

  // Owner recap by e-mail: only when the owner switched it on AND set an
  // address. Fire-and-forget as before; awaited only for a line-bearing
  // recap, to record that the line went out. It never throws.
  const emailInput: OwnerRecapEmailInput = {
    userId,
    callId: input.callRowId,
    cfg,
    forOwner,
    fromNumber: input.fromNumber,
    // The caller's dictated message, quoted in full and FIRST (an email has no limit).
    ownerMessage,
    recapFeatureOn: input.features?.whatsapp_recap !== false,
    transcriptEntries: input.transcriptEntries,
    site: input.site,
    ...(carries ? { unconfirmedLines: lines } : {}),
  };
  if (!carries) {
    void deps.sendEmail(emailInput);
    return result;
  }
  const emailOutcome = await deps.sendEmail(emailInput);

  const delivered = [...(result.ownerSid ? ["whatsapp"] : []), ...(emailOutcome === "sent" ? ["email"] : [])];
  const metadata = {
    callId: input.callRowId,
    ...(input.workerCallId ? { workerCallId: input.workerCallId } : {}),
    lines: lines.length,
    kinds: lines.map((l) => l.key),
    channels: delivered,
  };
  if (delivered.length > 0) {
    await deps.log({
      source: "agent",
      event: LINES_SENT_EVENT,
      message: `Owner recap sent with ${lines.length} unconfirmed-write line(s)`,
      userId,
      metadata,
    });
  } else {
    await deps.log({
      source: "agent",
      event: "owner_recap_lines_failed",
      message: `Owner recap with ${lines.length} unconfirmed-write line(s) not delivered`,
      level: "error",
      userId,
      metadata: { ...metadata, email: emailOutcome },
    });
  }
  return result;
}
