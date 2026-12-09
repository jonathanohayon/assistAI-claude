import { NextRequest, NextResponse } from "next/server";

import { parseJsonBody } from "@/lib/api/request-parsing";
import { safeErrorResponse } from "@/lib/api/safe-error";
import { resolveTargetUserId } from "@/lib/campaigns/scope";
import { unverifiedRefusal } from "@/lib/api/verified-gate";
import { outboundCampaignsGate } from "@/lib/campaigns/plan-gate";
import { learnFromSites, MAX_LEARN_URLS } from "@/lib/campaigns/learn";
import { siteOnlyRefusal } from "@/lib/api/site-guard";

// Node runtime (cheerio + dns dans le crawler).
export const dynamic = "force-dynamic";
// Le crawl (rendu JS via Jina) + distillation LLM peut prendre 30-90 s.
export const maxDuration = 300;

// POST { urls: string[], language? } — crawle le(s) site(s) et renvoie une
// fiche de connaissance métier distillée. N'INSÈRE RIEN : le client la place
// dans la persona du brouillon de campagne puis sauvegarde.
export async function POST(req: NextRequest) {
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

  const parsed = await parseJsonBody<{ urls?: unknown; language?: unknown }>(req);
  if (!parsed.ok) return parsed.response;
  const body = parsed.data;
  const urls = Array.isArray(body.urls)
    ? body.urls.filter((u): u is string => typeof u === "string")
    : [];
  if (!urls.length)
    return NextResponse.json({ error: "no_urls" }, { status: 400 });
  if (urls.length > MAX_LEARN_URLS)
    return NextResponse.json(
      { error: "too_many_urls", max: MAX_LEARN_URLS },
      { status: 400 },
    );

  const language = typeof body.language === "string" ? body.language : "fr";

  try {
    const result = await learnFromSites(urls, language);
    if (!result.knowledge)
      return NextResponse.json(
        { error: "scan_failed", failed: result.failed },
        { status: 422 },
      );
    return NextResponse.json(result);
  } catch (e) {
    // W2: the code only (KnowledgeBrick.tsx shows its own error line); the
    // detail to the log + the admin-only event.
    return safeErrorResponse({ code: "scan_error", route: "campaigns/learn", error: e, userId: r.userId, status: 500 });
  }
}
