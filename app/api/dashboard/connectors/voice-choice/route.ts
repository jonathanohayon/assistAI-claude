import { NextRequest, NextResponse } from "next/server";

import { resolveTargetUserId, sessionIsAdmin } from "@/lib/api/auth-guards";
import { emailUnverifiedResponse } from "@/lib/api/verified-gate";
import { accountVoiceChoice } from "@/lib/connectors/voice-choice";

export const dynamic = "force-dynamic";

// GET /api/dashboard/connectors/voice-choice (the wizard, before a connector
// exists). The auth of GET [id]: the session's own account, or an admin's
// ?asUserId (401 signed out, 403 a non-admin's ?asUserId). Read only, NOT
// behind CONNECTORS_WRITE.
//   → 200 { voiceChoice: TenantVoiceChoice } — the account's voice choice on
//     the engine its calls really run on (the account's, or the engine
//     override's / the ENGINE × LANGUAGE fallback's; the receptionist's
//     shape: our ids, no engine, no engine voice name; each option's
//     sampleUrl is a recording of THAT engine's voice, absent when none
//     exists for the account's language).
//     A connector created without a voice uses the account's voice; picking
//     one sends its id as voiceConfig.voiceId on POST.
//   404 { error: "not_found" } when the account has no agent config.
export async function GET(req: NextRequest) {
  const r = await resolveTargetUserId(req);
  if ("unauthorized" in r) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if ("unverified" in r) return emailUnverifiedResponse();
  if ("forbidden" in r) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  const voiceChoice = await accountVoiceChoice(r.userId, await sessionIsAdmin());
  if (!voiceChoice) return NextResponse.json({ error: "not_found" }, { status: 404 });
  return NextResponse.json({ voiceChoice });
}
