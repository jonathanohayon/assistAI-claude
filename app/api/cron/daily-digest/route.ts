import { NextRequest, NextResponse } from "next/server";

import { requireInternalSecret } from "@/lib/api/auth-guards";
import { runProviderReconcileSafe } from "@/lib/connectors/number-reconcile";
import { runDailyDigest } from "@/lib/monitoring";

// GET /api/cron/daily-digest: once a day: the daily run (06:00 UTC, Railway cron « 0 6 * * * »).
// Synthetic check of /api/agent/config + greeting-audio for MONITOR_TEST_PHONE,
// then a WhatsApp digest (calls, bookings, errors, heartbeat) to the founder.
// Then (VP 04/12) the daily reconciliation of the provider's numbers
// (lib/connectors/number-reconcile.ts: READ-ONLY list, one admin alert per
// number the app doesn't know), fail-open: it never fails the digest.
export async function GET(req: NextRequest) {
  const auth = requireInternalSecret(req);
  if (!auth.ok) return auth.response;
  const r = await runDailyDigest();
  const providerNumbers = await runProviderReconcileSafe();
  return NextResponse.json({ ok: true, synthetic: r.synthetic, providerNumbers });
}
