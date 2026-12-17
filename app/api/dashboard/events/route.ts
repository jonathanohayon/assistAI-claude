import { and, desc, eq, gt, SQL } from "drizzle-orm";
import { NextRequest, NextResponse } from "next/server";
import { getTranslations } from "next-intl/server";

import { requireAdmin, resolveTargetUserId } from "@/lib/api/auth-guards";
import { unverifiedRefusal } from "@/lib/api/verified-gate";
import { eventRowsForBrowser } from "@/lib/event-display";
import { eventsForViewer, isConsoleErrorEvent, REFUSAL_PLAYED_EVENT } from "@/lib/engine-visibility";
import { CONSOLE_EVENTS_NAMESPACE, type ConsoleText } from "@/lib/console-theirs-events";
import { CONSOLE_INTERNAL_KEY, SAFE_ERRORS_NAMESPACE } from "@/lib/safe-error-codes";
import { db } from "@/lib/db";
import { resolveRequestLocale } from "@/lib/request-locale";
import { events } from "@/lib/db/schema";
import { loadDisplayTimeZone } from "@/lib/display-timezone-load";
import { isAuditLabelEvent, type OwnerFormat } from "@/lib/console-coded-events";

// GET /api/dashboard/events?since=<iso>&source=<csv>&level=<csv>&limit=200&asUserId=<uuid>
// Returns rows newer than `since` (exclusive) so the dashboard can poll
// efficiently — only fetching new logs each tick.
//
// Scoping :
//   - Par défaut : events.userId = session.user.id (tenant authentifié).
//   - Si `?asUserId=<uuid>` ET caller est admin → events du tenant cible.
export async function GET(req: NextRequest) {
  const scope = await resolveTargetUserId(req);
  if ("unauthorized" in scope) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  if ("unverified" in scope) {
    return unverifiedRefusal();
  }
  if ("forbidden" in scope) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

  const url = req.nextUrl;
  const since = url.searchParams.get("since");
  const sourceCsv = url.searchParams.get("source") ?? "";
  const levelCsv = url.searchParams.get("level") ?? "";
  const limit = Math.min(
    Math.max(Number(url.searchParams.get("limit") ?? "200"), 1),
    500,
  );

  const conditions: SQL[] = [eq(events.userId, scope.userId)];
  if (since) {
    const ts = new Date(since);
    if (!Number.isNaN(ts.getTime())) {
      conditions.push(gt(events.createdAt, ts));
    }
  }

  const rows = await db
    .select()
    .from(events)
    .where(and(...conditions))
    .orderBy(desc(events.createdAt))
    .limit(limit);

  const sources = sourceCsv ? new Set(sourceCsv.split(",").filter(Boolean)) : null;
  const levels = levelCsv ? new Set(levelCsv.split(",").filter(Boolean)) : null;

  const filtered = rows
    .filter((r) => !sources || sources.has(r.source))
    .filter((r) => !levels || levels.has(r.level));

  // The engine / AI supplier of a call is admin-only (lib/engine-visibility).
  const viewerIsAdmin = (await requireAdmin()).ok;
  // A call that ended on the refusal message shows one neutral line to a
  // tenant, in the viewer's language (NEXT_LOCALE cookie, Accept-Language).
  // Looked up only when such a row is present, and fail-open: on any error
  // eventsForViewer uses its own (fr) neutral line; the read never fails.
  let unavailableMessage: string | undefined;
  if (!viewerIsAdmin && filtered.some((r) => r.event === REFUSAL_PLAYED_EVENT)) {
    try {
      const t = await getTranslations({ locale: await resolveRequestLocale(), namespace: "DashboardLogs" });
      unavailableMessage = t("assistantUnavailable");
    } catch {
      unavailableMessage = undefined;
    }
  }

  // An error event shows a tenant ONE fixed sentence in the viewer's
  // language instead of its stored text (W1, lib/engine-visibility.ts
  // isConsoleErrorEvent). Same fail-open rule: on any error, the (fr) default.
  let internalErrorMessage: string | undefined;
  if (!viewerIsAdmin && filtered.some((r) => isConsoleErrorEvent(r))) {
    try {
      const t = await getTranslations({ locale: await resolveRequestLocale(), namespace: SAFE_ERRORS_NAMESPACE });
      internalErrorMessage = t(CONSOLE_INTERNAL_KEY);
    } catch {
      internalErrorMessage = undefined;
    }
  }

  // The localized lines of the owner's rows (the allow-listed theirs events, the
  // coded WhatsApp / reminder events, and the generic line of the fail-closed
  // net, which any row may get), in the viewer's language. Fail-open: the (fr) default.
  let consoleText: ConsoleText | undefined;
  if (!viewerIsAdmin && filtered.length > 0) {
    try {
      const t = await getTranslations({ locale: await resolveRequestLocale(), namespace: CONSOLE_EVENTS_NAMESPACE });
      consoleText = (key, values) => t(key, values);
    } catch {
      consoleText = undefined;
    }
  }

  // The audit events' owner sentences: plan names, period words, amounts and
  // dates in the viewer's language, dates in the ACCOUNT's time zone
  // (its display zone; none stored → Asia/Jerusalem). Fail-open: any
  // error leaves the parameter missing (the sentence's parameter-free form).
  let ownerFormat: OwnerFormat | undefined;
  if (!viewerIsAdmin && filtered.some((r) => isAuditLabelEvent(r.event))) {
    try {
      const locale = await resolveRequestLocale();
      // The account's DISPLAY zone (F4, lib/display-timezone-load.ts: its stored
      // zone, else the site default). The event log is reception's developer
      // console (vox has none): the reception default, Asia/Jerusalem. Never throws.
      const timeZone = await loadDisplayTimeZone(scope.userId, "reception");
      const plans = await getTranslations({ locale, namespace: "Plans" });
      const events = await getTranslations({ locale, namespace: "ConsoleEvents" });
      ownerFormat = {
        locale,
        timeZone,
        planName: (key) => (plans.has(`${key}.name` as never) ? plans(`${key}.name` as never) : undefined),
        // Lower-case words for mid-sentence use (« Paiement reçu : …, annuel, … »), not the billing page's labels.
        periodWord: (p) => (p === "monthly" ? events("period_monthly") : p === "annual" ? events("period_annual") : undefined),
      };
    } catch {
      ownerFormat = undefined;
    }
  }

  return NextResponse.json({
    // Server-side PII mask on every row, old and new, before the JSON leaves
    // (lib/event-display.ts): no caller number, email or `*Hash` reaches the
    // browser, even in devtools. Read-time only: stored rows are unchanged.
    events: eventRowsForBrowser(eventsForViewer(filtered, viewerIsAdmin, { unavailableMessage, internalErrorMessage, consoleText, ownerFormat })),
    serverTime: new Date().toISOString(),
  });
}
