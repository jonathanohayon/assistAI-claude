import { NextResponse } from "next/server";

import { requireSession } from "@/lib/api/auth-guards";
import { leadsDashboardData } from "@/lib/leads-dashboard";

export const dynamic = "force-dynamic";

// SITE10: GET /api/dashboard/leads — what the leads dashboard screens need
// (lib/leads-dashboard.ts): { site: "leads", dispatchMode, sales, nav }.
// The SESSION's account only (no ?asUserId), read-only.
//   200 LeadsDashboardData
//   401 { error: "Unauthorized" }  no session
//   404 { error: "not_found" }     not a leads account (reception / vox: this route does not exist for them)
export async function GET(req: Request) {
  const guard = await requireSession(req);
  if (!guard.ok) return guard.response;
  const data = await leadsDashboardData(guard.userId);
  if (!data) return NextResponse.json({ error: "not_found" }, { status: 404 });
  return NextResponse.json(data);
}
