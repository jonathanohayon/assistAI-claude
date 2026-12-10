// Post-call owner recap by EMAIL, called by /api/calls/end next to the owner
// WhatsApp recap. Best-effort: it never throws and never changes the route's
// response; a failure is logged as an event WITHOUT the recipient address or
// the recap body in it.
//
// The sender and the logger are injectable (`ownerRecapEmailDeps`), so tests
// count the sends without ever reaching an email provider.

import { and, eq, gt } from "drizzle-orm";

import { db } from "@/lib/db";
import { events } from "@/lib/db/schema";
import { sendOwnerRecapEmail } from "@/lib/email";
import { accountEmailSenderConfigured } from "@/lib/email-sender";
import { logEvent } from "@/lib/logger";
import type { OwnerMessage } from "@/lib/owner-message";
import type { Site } from "@/lib/sites";
import { ownerRecapEmailTarget, redactEmailError } from "@/lib/owner-recap-email";
import { ownerRecapChannels } from "@/lib/owner-recap-gates";
import type { UnconfirmedLine } from "@/lib/owner-recap/unconfirmed-lines";
import { summarySignature } from "@/lib/summarize";

/** Same window as the owner WhatsApp recap's dedup. */
export const OWNER_RECAP_EMAIL_DEDUP_MS = 5 * 60 * 1000;

async function recentOwnerRecapEmailSent(userId: string, since: Date): Promise<boolean> {
  const rows = await db
    .select({ id: events.id })
    .from(events)
    .where(
      and(
        eq(events.userId, userId),
        eq(events.source, "email"),
        eq(events.event, "email_sent_owner"),
        gt(events.createdAt, since),
      ),
    )
    .limit(1);
  return rows.length > 0;
}

export const ownerRecapEmailDeps = {
  send: sendOwnerRecapEmail,
  log: logEvent,
  recentSent: recentOwnerRecapEmailSent,
  /**
   * No configured sender for the account's site → the recap is refused,
   * never sent from the default (the same check the payload flag uses).
   */
  senderConfigured: (site: Site): boolean => accountEmailSenderConfigured(site),
  now: () => Date.now(),
};

export interface OwnerRecapEmailInput {
  userId: string;
  /** calls row id, for the events. */
  callId: string;
  cfg: {
    ownerRecapEmail?: string | null;
    ownerRecapEmailEnabled?: boolean | null;
    primaryLanguage?: string | null;
    business?: unknown;
  };
  forOwner: string;
  fromNumber: string;
  /** The caller's dictated message, quoted first; absent / null = as before. */
  ownerMessage?: OwnerMessage | null;
  /** The plan's owner recap feature (whatsapp_recap) is on. */
  recapFeatureOn: boolean;
  /** Transcript entries: ≤ 1 (greeting only) is never recapped, as WhatsApp. */
  transcriptEntries: number;
  /** SITE4: the tenant's site (users.site): the recap's sender and brand. */
  site: Site;
  /**
   * The unconfirmed-write lines (lib/owner-recap/unconfirmed-lines.ts), shown
   * at the top. Non-empty → the call-specific skips (transcript ≤ 1 entry,
   * the 5-minute dedup) do not apply: the line must reach the owner. The
   * channel gate still does. Absent / empty = as before.
   */
  unconfirmedLines?: UnconfirmedLine[];
}

export type OwnerRecapEmailOutcome =
  | "off"
  | "feature_off"
  | "transcript_too_short"
  | "dedup_recent_owner_email"
  | "sender_not_configured"
  | "sent"
  | "failed";

/**
 * Sends the recap when the owner switched it on AND set an address, under the
 * owner WhatsApp recap's conditions. Resolves to what happened; never rejects.
 */
export async function sendOwnerRecapEmailBestEffort(input: OwnerRecapEmailInput): Promise<OwnerRecapEmailOutcome> {
  // The gate the payload's hasOwnerChannel uses too (lib/owner-recap-gates.ts).
  const to = ownerRecapEmailTarget(input.cfg);
  // Default OFF: no address or switch off → nothing at all, not even a query.
  if (!to) return "off";
  try {
    const gate = ownerRecapChannels(input.cfg, { whatsapp_recap: input.recapFeatureOn }, () =>
      ownerRecapEmailDeps.senderConfigured(input.site),
    ).email;
    if (gate === "off") return "off";
    if (gate === "feature_off") return "feature_off";
    const lines = input.unconfirmedLines ?? [];
    const carriesLines = lines.length > 0;
    if (!carriesLines && input.transcriptEntries <= 1) return "transcript_too_short";
    // A tenant never triggers an email from the supplier's default sender:
    // no configured sender for the site → nothing sent, one event (no
    // address, no config name or value in it).
    if (gate === "sender_not_configured") {
      await ownerRecapEmailDeps.log({
        source: "email",
        event: "email_skipped_owner_not_configured",
        message: "Owner recap email skipped (no email sender configured)",
        level: "warn",
        userId: input.userId,
        metadata: { callId: input.callId, reason: "sender_not_configured" },
      });
      return "sender_not_configured";
    }
    const since = new Date(ownerRecapEmailDeps.now() - OWNER_RECAP_EMAIL_DEDUP_MS);
    if (!carriesLines && (await ownerRecapEmailDeps.recentSent(input.userId, since))) {
      await ownerRecapEmailDeps.log({
        source: "email",
        event: "email_skipped_owner_dedup",
        message: "Owner recap email skipped (one sent in the last 5 minutes)",
        userId: input.userId,
        metadata: { callId: input.callId, reason: "dedup_recent_owner_email" },
      });
      return "dedup_recent_owner_email";
    }
    const r = await ownerRecapEmailDeps.send(to, {
      forOwner: input.forOwner,
      fromNumber: input.fromNumber,
      businessName: summarySignature(input.cfg.business),
      locale: input.cfg.primaryLanguage ?? "fr",
      site: input.site,
      ...(input.ownerMessage ? { ownerMessage: input.ownerMessage } : {}),
      ...(carriesLines ? { unconfirmedLines: lines } : {}),
    });
    if (r.ok) {
      await ownerRecapEmailDeps.log({
        source: "email",
        event: "email_sent_owner",
        message: "Owner recap email sent",
        userId: input.userId,
        metadata: { callId: input.callId, ...(r.id ? { id: r.id } : {}), ...(r.fallback ? { fallback: r.fallback } : {}) },
      });
      return "sent";
    }
    await logFailure(input, r.error ?? "unknown error");
    return "failed";
  } catch (e) {
    await logFailure(input, e instanceof Error ? e.message : "unknown error");
    return "failed";
  }
}

async function logFailure(input: OwnerRecapEmailInput, error: string): Promise<void> {
  const safe = redactEmailError(error);
  try {
    await ownerRecapEmailDeps.log({
      source: "email",
      event: "email_failed_owner",
      message: `Owner recap email failed: ${safe}`,
      level: "error",
      userId: input.userId,
      metadata: { callId: input.callId, error: safe },
    });
  } catch {
    // Logging must never break the call-end route either.
  }
}
