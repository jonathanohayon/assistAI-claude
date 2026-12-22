// Owner's morning WhatsApp digest — SERVER-ONLY runner, called by
// /api/cron/owner-digest once a morning. Idempotent per tenant per day
// (an `owner_digest_sent` event with metadata.day is the ledger), so a
// re-run or a double cron tick never sends twice.

import { and, desc, eq, gte, lt, ne, sql } from "drizzle-orm";

import { accountTimeZone } from "@/lib/account-timezone";
import { db } from "@/lib/db";
import { realCallOnly } from "@/lib/calls/is-test";
import { agentConfigs, calls, events, users } from "@/lib/db/schema";
import { inferCallType } from "@/lib/call-type";
import { logEvent } from "@/lib/logger";
import {
  formatOwnerDigest,
  shouldSendDigest,
  windowBefore,
  yesterdayWindow,
  type DigestStats,
} from "@/lib/owner-digest";
import { accountHomePath } from "@/lib/site-paths";
import { accountSite, siteAppUrl } from "@/lib/site-url";
import { failureOf, sendWhatsApp, type WhatsAppOptions, type WhatsAppResult } from "@/lib/whatsapp";
import { JERUSALEM_TZ } from "@/lib/tz";
import { notTryAccount } from "@/lib/voice-try/predicate";

export interface OwnerDigestRunResult {
  day: string;
  tenants: number;
  sent: number;
  skippedNoCalls: number;
  skippedAlreadySent: number;
  failed: number;
}

export async function statsFor(userId: string, start: Date, end: Date): Promise<DigestStats> {
  const callRows = await db
    .select({
      summary: calls.summary,
      transcript: calls.transcript,
      durationSeconds: calls.durationSeconds,
      callType: calls.callType,
    })
    .from(calls)
    // Real calls only: a test session is never in the owner's recap (calls,
    // minutes, messages; no test-only digest).
    .where(and(eq(calls.userId, userId), gte(calls.createdAt, start), lt(calls.createdAt, end), realCallOnly()));

  const [ev] = await db
    .select({
      bookings: sql<number>`count(*) FILTER (WHERE ${events.event} = 'book_success')::int`,
      transfers: sql<number>`count(*) FILTER (WHERE ${events.event} = 'call_transfer' AND ${events.metadata}->>'ok' = 'true')::int`,
    })
    .from(events)
    .where(and(eq(events.userId, userId), gte(events.createdAt, start), lt(events.createdAt, end)));

  const seconds = callRows.reduce((n, c) => n + (c.durationSeconds ?? 0), 0);
  // calls.call_type is set at call end (tool events, then keywords); rows
  // from before that column existed fall back to the keyword classifier.
  const messages = callRows.filter(
    (c) =>
      (c.callType ||
        inferCallType(
          c.summary ?? "",
          (Array.isArray(c.transcript) ? c.transcript : []).map((t) => String((t as { text?: unknown }).text ?? "")),
        )) === "Message",
  ).length;
  return {
    calls: callRows.length,
    minutes: Math.ceil(seconds / 60),
    bookings: ev?.bookings ?? 0,
    messages,
    transfers: ev?.transfers ?? 0,
  };
}

async function alreadySent(userId: string, day: string): Promise<boolean> {
  const [row] = await db
    .select({ id: events.id })
    .from(events)
    .where(
      and(
        eq(events.userId, userId),
        eq(events.event, "owner_digest_sent"),
        sql`${events.metadata}->>'day' = ${day}`,
      ),
    )
    .limit(1);
  return Boolean(row);
}

/** The zone the account's last digest was written in, or null (none yet). Absent on the event = Israel. */
async function lastDigestZone(userId: string): Promise<string | null> {
  const [row] = await db
    .select({ zone: sql<string | null>`${events.metadata}->>'timeZone'` })
    .from(events)
    .where(and(eq(events.userId, userId), eq(events.event, "owner_digest_sent")))
    .orderBy(desc(events.createdAt))
    .limit(1);
  return row ? (row.zone ?? JERUSALEM_TZ) : null;
}

/** The digest's send + its event; injected so tests drive it without a provider or a DB. */
export const ownerDigestDeliveryDeps = {
  send: sendWhatsApp as (opts: WhatsAppOptions) => Promise<WhatsAppResult>,
  log: logEvent,
};

/** Sends one tenant's digest and logs owner_digest_sent / owner_digest_failed. True = sent. */
export async function deliverOwnerDigest(
  input: { userId: string; to: string; body: string; templateSid: string | undefined; day: string; stats: DigestStats; timeZone?: string },
  deps = ownerDigestDeliveryDeps,
): Promise<boolean> {
  const { userId, body, templateSid, day, stats } = input;
  const r = await deps.send({
    to: input.to,
    body,
    templateSid,
    templateVariables: templateSid ? { "1": body.slice(0, 1000) } : undefined,
    ownerTemplateFallback: true,
  });
  if (r.ok) {
    await deps.log({
      source: "whatsapp",
      event: "owner_digest_sent",
      message: `Daily digest sent to the owner (${stats.calls} calls on ${day})`,
      userId,
      // The zone only when it is not Israel: the events of today keep their exact shape.
      metadata: { day, ...stats, sid: r.sid, ...(input.timeZone && input.timeZone !== JERUSALEM_TZ ? { timeZone: input.timeZone } : {}) },
    });
    return true;
  }
  await deps.log({
    source: "whatsapp",
    event: "owner_digest_failed",
    level: "error",
    // The event code + a closed `failure`: never the provider text.
    message: "owner_digest_failed",
    userId,
    metadata: { day, failure: failureOf(r) },
  });
  return false;
}

type DigestTenant = { userId: string; businessName: string | null; ownerWhatsapp: string; language: string | null; site: string | null };

/** One account's digest of one local day, counted in `result`. */
async function sendDay(t: DigestTenant, w: { day: string; start: Date; end: Date }, timeZone: string, result: OwnerDigestRunResult): Promise<void> {
  const { day } = w;
  const stats = await statsFor(t.userId, w.start, w.end);
  if (!shouldSendDigest(stats)) {
    result.skippedNoCalls++;
    return;
  }
  if (await alreadySent(t.userId, day)) {
    result.skippedAlreadySent++;
    return;
  }
  const language = t.language ?? "fr";
  // SITE4: the link points at the tenant's own site (APP_URL, unchanged, with SITE_HOSTS unset).
  const site = accountSite(t.site);
  const appUrl = siteAppUrl(site)?.replace(/\/$/, "");
  const body = formatOwnerDigest(language, day, stats, {
    businessName: t.businessName ?? "",
    dashboardUrl: appUrl ? `${appUrl}${accountHomePath(site, language)}` : undefined,
  });
  // Same delivery as the per-call owner recap: per-language owner
  // template (bypasses the 24 h window), free-form otherwise.
  const template =
    process.env[`WHATSAPP_OWNER_TEMPLATE_SID_${language.toUpperCase()}`] ||
    process.env.WHATSAPP_OWNER_TEMPLATE_SID;
  const delivered = await deliverOwnerDigest({
    userId: t.userId,
    to: t.ownerWhatsapp,
    body,
    templateSid: template || undefined,
    day,
    stats,
    timeZone,
  });
  if (delivered) result.sent++;
  else result.failed++;
}

export async function runOwnerDigests(now = new Date()): Promise<OwnerDigestRunResult> {
  const tenants = await db
    .select({
      userId: users.id,
      businessName: users.displayName,
      ownerWhatsapp: agentConfigs.ownerWhatsapp,
      language: agentConfigs.primaryLanguage,
      site: users.site,
      timeZone: users.timeZone,
    })
    .from(agentConfigs)
    .innerJoin(users, eq(users.id, agentConfigs.userId))
    // Never the vox try account (#669): it has no owner.
    .where(and(eq(agentConfigs.ownerDigestEnabled, true), ne(agentConfigs.ownerWhatsapp, ""), notTryAccount(users.id)));

  const result: OwnerDigestRunResult = {
    day: yesterdayWindow(now).day,
    tenants: tenants.length,
    sent: 0,
    skippedNoCalls: 0,
    skippedAlreadySent: 0,
    failed: 0,
  };

  for (const t of tenants) {
    try {
      const timeZone = accountTimeZone({ id: t.userId, timeZone: t.timeZone });
      const windows = [yesterdayWindow(now, timeZone)];
      // The account changed zone since its last digest: going east, a whole
      // local day may have passed between two runs. The ledger keeps a day
      // already sent from going out twice.
      const last = await lastDigestZone(t.userId);
      if (last !== null && last !== timeZone) windows.unshift(windowBefore(windows[0], timeZone));
      for (const w of windows) await sendDay(t, w, timeZone, result);
    } catch (e) {
      result.failed++;
      console.error("[owner-digest]", t.userId, e);
    }
  }
  return result;
}
