import { NextResponse } from "next/server";

import { requireAdmin } from "@/lib/api/auth-guards";
import { adminEngineOptionPrices } from "@/lib/finance/rates";
import { getCostRates } from "@/lib/finance/rates-storage";

// GET /api/admin/engine-prices (issue #670): our per-minute COST of each
// admin engine option, for the admin engine picker
// (components/bricks/voice/VoiceAdminFields.tsx). Admin-only (signed out →
// 401, tenant → 403). The figures come from the stored rate card through
// lib/finance/rates.ts adminEngineOptionPrices: the ONE source; the picker
// only formats them. Shape: { prices: { <option id>: { usdPerMin, kind } } }.
export async function GET() {
  const guard = await requireAdmin();
  if (!guard.ok) return guard.response;
  return NextResponse.json({ prices: adminEngineOptionPrices(await getCostRates()) });
}
