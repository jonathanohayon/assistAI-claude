import { NextRequest, NextResponse } from "next/server";

import { ALERTS_MAX_KEY_PREFIX, listAdminAlerts, parseAlertsLimit } from "@/lib/admin-alerts-read";
import { requireAdmin } from "@/lib/api/auth-guards";

// Admin-only read of the recent admin alerts (lib/alerts.ts), newest first.
// Signed out → 401, a tenant → 403. Read-only. Field list and why each is
// safe: lib/admin-alerts-read.ts. The alert body is not stored, so not here.
//
// GET ?since=<ISO>&limit=<1..200, default 50>&key=<key prefix>
//   → { alerts: [{ at, key, subject, severity, accountId?, delivered: { email, whatsapp } }] }
export async function GET(req: NextRequest) {
  const guard = await requireAdmin();
  if (!guard.ok) return guard.response;

  const params = req.nextUrl.searchParams;
  const sinceRaw = params.get("since");
  let since: Date | null = null;
  if (sinceRaw) {
    since = new Date(sinceRaw);
    if (Number.isNaN(since.getTime())) {
      return NextResponse.json({ error: "invalid_since" }, { status: 400 });
    }
  }
  const keyPrefix = params.get("key")?.trim() || null;
  if (keyPrefix && keyPrefix.length > ALERTS_MAX_KEY_PREFIX) {
    return NextResponse.json({ error: "invalid_key" }, { status: 400 });
  }

  const alerts = await listAdminAlerts({
    since,
    keyPrefix,
    limit: parseAlertsLimit(params.get("limit")),
  });
  return NextResponse.json({ alerts });
}
