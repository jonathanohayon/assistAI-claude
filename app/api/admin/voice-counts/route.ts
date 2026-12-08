import { NextResponse } from "next/server";

import { requireAdmin } from "@/lib/api/auth-guards";
import { safeErrorResponse } from "@/lib/api/safe-error";
import { getVoiceCounts } from "@/lib/admin/voice-counts";

// /api/admin/voice-counts — ADMIN ONLY, READ-ONLY. Four counts about the
// receptionist voices and personas (agent_configs), semantics in
// lib/admin/voice-counts.ts:
//   GET → { nonWarmStyle, noStoredVoice, voiceIdDrift, personaDrift } (integers only: no
//   account id, name, e-mail nor voice id). Signed out 401, a tenant 403.
//   A failed read → 500 { error: "internal" } (W1 safe error: the detail goes
//   to the log and the admin-only event, never on the wire).
export async function GET() {
  const guard = await requireAdmin();
  if (!guard.ok) return guard.response;
  try {
    const counts = await getVoiceCounts();
    return NextResponse.json(counts, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return safeErrorResponse({ code: "internal", route: "admin/voice-counts", error, userId: guard.admin.id });
  }
}
