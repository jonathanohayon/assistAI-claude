import { NextRequest, NextResponse } from "next/server";

import { resolveTargetUserId } from "@/lib/api/auth-guards";
import { unverifiedRefusal } from "@/lib/api/verified-gate";
import { parseJsonBody } from "@/lib/api/request-parsing";
import { getTileToggles } from "@/lib/tile-toggles";
import { setTileTogglesSyncingTools } from "@/lib/tools/legacy-sync";
import { receptionOnlyRefusal } from "@/lib/api/site-guard";

export const dynamic = "force-dynamic";

// Toggles des capacités agent par tuile CRM (calendar/customers/orders).
// Session-auth (+ impersonation admin via ?asUserId, comme les routes voisines).

export async function GET(req: NextRequest) {
  const r = await resolveTargetUserId(req);
  if ("unauthorized" in r)
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if ("unverified" in r)
    return unverifiedRefusal();
  if ("forbidden" in r)
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  const toggles = await getTileToggles(r.userId);
  return NextResponse.json({ toggles });
}

export async function POST(req: NextRequest) {
  const r = await resolveTargetUserId(req);
  if ("unauthorized" in r)
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if ("unverified" in r)
    return unverifiedRefusal();
  if ("forbidden" in r)
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  // Site guard (lib/api/site-guard.ts, reception-only): any other site's account → 404, before anything else.
  const siteRefusal = await receptionOnlyRefusal(r.userId);
  if (siteRefusal) return siteRefusal;

  const parsed = await parseJsonBody<{
    calendar?: boolean;
    customers?: boolean;
    orders?: boolean;
  }>(req);
  if (!parsed.ok) return parsed.response;

  const patch: Partial<{ calendar: boolean; customers: boolean; orders: boolean }> = {};
  if (typeof parsed.data.calendar === "boolean") patch.calendar = parsed.data.calendar;
  if (typeof parsed.data.customers === "boolean") patch.customers = parsed.data.customers;
  if (typeof parsed.data.orders === "boolean") patch.orders = parsed.data.orders;

  // Tools T3: a stored `tools` is refreshed in the same transaction.
  const toggles = await setTileTogglesSyncingTools(r.userId, patch);
  return NextResponse.json({ toggles });
}
