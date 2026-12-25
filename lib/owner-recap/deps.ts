// Real wiring of lib/owner-recap/run.ts — SERVER-ONLY. The delivery check is
// the route's own (it is bound there, per call).

import { and, eq, gt, inArray, sql } from "drizzle-orm";
import { getTranslations } from "next-intl/server";

import { TOOL_EVENTS } from "@/lib/calls/core";
import { loadEventsFor } from "@/lib/calls/query";
import { db } from "@/lib/db";
import { events } from "@/lib/db/schema";
import { getTenantGoogleClients } from "@/lib/google";
import { logEvent } from "@/lib/logger";
import { ownerRecapEmailDeps, sendOwnerRecapEmailBestEffort } from "@/lib/owner-recap-email-send";
import { sendOwnerRecapWhatsApp } from "@/lib/owner-recap-whatsapp";
import { getOrdersSheetId } from "@/lib/tenant-sheets";

import { LINES_SENT_EVENT, type OwnerRecapRunDeps } from "./run";

export const ownerRecapRunDeps: Omit<OwnerRecapRunDeps, "verifyDelivery"> = {
  recentOwnerEvents: (userId, since) =>
    db
      .select({ event: events.event, metadata: events.metadata })
      .from(events)
      .where(
        and(
          eq(events.userId, userId),
          eq(events.source, "whatsapp"),
          inArray(events.event, ["notify_sent", "whatsapp_sent_owner", "whatsapp_undelivered_owner"]),
          gt(events.createdAt, since),
        ),
      ),
  loadToolEvents: async (userId, call) => (await loadEventsFor(userId, [call], TOOL_EVENTS)).get(call.id) ?? [],
  // The two checks of app/api/orders/record before it writes: what is stored, Google itself is not called.
  ordersKept: async (userId) => !!(await getTenantGoogleClients(userId)) && !!(await getOrdersSheetId(userId)),
  linesAlreadySent: async (userId, workerCallId) => {
    const rows = await db
      .select({ id: events.id })
      .from(events)
      .where(
        and(
          eq(events.userId, userId),
          eq(events.source, "agent"),
          eq(events.event, LINES_SENT_EVENT),
          sql`${events.metadata}->>'workerCallId' = ${workerCallId}`,
        ),
      )
      .limit(1);
    return rows.length > 0;
  },
  strings: async (locale) => {
    const t = await getTranslations({ locale, namespace: "Email.ownerRecap" });
    return (key, vars) => t(key, vars);
  },
  sendWhatsApp: (input, t) => sendOwnerRecapWhatsApp(input, t),
  sendEmail: (input) => sendOwnerRecapEmailBestEffort(input),
  log: logEvent,
  senderConfigured: (site) => ownerRecapEmailDeps.senderConfigured(site),
  now: () => Date.now(),
};
