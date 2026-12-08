import { NextResponse } from "next/server";

import { requireAdmin } from "@/lib/api/auth-guards";
import { loadRealCostPerMinute } from "@/lib/finance/real-cost";

// GET /api/admin/real-cost-per-minute — ADMIN-ONLY, read-only.
// The real cost per minute per engine and model over the last 30 days
// (lib/finance/real-cost.ts): 401 signed out, 403 for a non-admin.

export async function GET() {
  const guard = await requireAdmin();
  if (!guard.ok) return guard.response;
  return NextResponse.json(await loadRealCostPerMinute(new Date()), {
    headers: { "Cache-Control": "no-store" },
  });
}
