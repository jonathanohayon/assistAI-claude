import { and, eq } from "drizzle-orm";
import { NextRequest, NextResponse } from "next/server";

import { db } from "@/lib/db";
import { campaigns, users } from "@/lib/db/schema";
import { parseJsonBody } from "@/lib/api/request-parsing";
import { safeErrorResponse } from "@/lib/api/safe-error";
import { resolveTargetUserId } from "@/lib/campaigns/scope";
import { unverifiedRefusal } from "@/lib/api/verified-gate";
import { managedCampaignRefusal } from "@/lib/campaigns/managed-campaign";
import { outboundCampaignsGate } from "@/lib/campaigns/plan-gate";
import {
  csvOnlyMessage,
  extractSpreadsheetId,
  fetchSheet,
  parseCsv,
  uploadKind,
} from "@/lib/campaigns/import";
import { siteOnlyRefusal } from "@/lib/api/site-guard";

// Node runtime requis (buffers).
export const dynamic = "force-dynamic";

interface Ctx {
  params: Promise<{ id: string }>;
}

// POST — parse un fichier (multipart, CSV only: Excel is refused with 400
// csv_only, by extension and by content sniff) OU un Google Sheet
// ({source:"sheets", spreadsheetId?, range?}) et renvoie { headers, rows }.
// N'INSÈRE RIEN : le client mappe les colonnes puis POST sur .../contacts.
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
  // Plan gate (same rule as the UI): admins, or plans with outbound_campaigns.
  const planGate = await outboundCampaignsGate();
  if (planGate) return planGate;

  const { id } = await ctx.params;
  const [campaign] = await db
    .select({ callWindow: campaigns.callWindow })
    .from(campaigns)
    .where(and(eq(campaigns.id, id), eq(campaigns.userId, r.userId)))
    .limit(1);
  if (!campaign)
    return NextResponse.json({ error: "not_found" }, { status: 404 });
  const managed = managedCampaignRefusal(campaign);
  if (managed) return managed;

  const contentType = req.headers.get("content-type") ?? "";

  try {
    // ── Fichier (multipart/form-data) ───────────────────────────────────
    if (contentType.includes("multipart/form-data")) {
      const form = await req.formData();
      const file = form.get("file");
      if (!(file instanceof File))
        return NextResponse.json({ error: "no_file" }, { status: 400 });
      const buf = await file.arrayBuffer();
      const kind = uploadKind({ name: file.name, type: file.type, bytes: new Uint8Array(buf) });
      if (kind !== "csv") {
        // The account's language (the target account when an admin acts for one).
        const [acct] = await db
          .select({ locale: users.locale })
          .from(users)
          .where(eq(users.id, r.userId))
          .limit(1);
        return NextResponse.json(
          { error: "csv_only", message: csvOnlyMessage(acct?.locale) },
          { status: 400 },
        );
      }
      return NextResponse.json(parseCsv(new TextDecoder().decode(buf)));
    }

    // ── Google Sheets (JSON) ────────────────────────────────────────────
    const parsed = await parseJsonBody<{
      source?: string;
      spreadsheetId?: string;
      range?: string;
    }>(req);
    if (!parsed.ok) return parsed.response;
    const body = parsed.data;
    if (body.source === "sheets") {
      const sheetId = extractSpreadsheetId(body.spreadsheetId ?? "");
      const result = await fetchSheet(r.userId, sheetId, body.range ?? "");
      if ("notConnected" in result)
        return NextResponse.json({ error: "not_connected" }, { status: 409 });
      return NextResponse.json(result);
    }

    return NextResponse.json({ error: "bad_request" }, { status: 400 });
  } catch (e) {
    // W2: the code only (contacts-import-step.tsx shows createError); the
    // parser / Sheets / DB text to the log + the admin-only event.
    return safeErrorResponse({ code: "parse_failed", route: "campaigns/import", error: e, userId: r.userId, status: 422 });
  }
}
