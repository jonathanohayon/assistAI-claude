import { NextRequest, NextResponse } from "next/server";

import { requireInternalSecret } from "@/lib/api/auth-guards";
import { runMonitorTick } from "@/lib/monitoring";

// GET /api/cron/monitor: every 5 min (Railway cron). Worker heartbeat
// freshness + journal migrations that drizzle skipped (lib/migration-monitor.ts)
// -> critical alerts. A rejected provider key is alerted once, by /api/events
// (« provider refused », lib/provider-refused-alert.ts).
export async function GET(req: NextRequest) {
  const auth = requireInternalSecret(req);
  if (!auth.ok) return auth.response;
  const r = await runMonitorTick();
  return NextResponse.json({
    ok: !r.problem && r.migrationsNotApplied.length === 0,
    problem: r.problem,
    migrationsNotApplied: r.migrationsNotApplied,
  });
}
