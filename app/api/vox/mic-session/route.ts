// POST /api/vox/mic-session — the vox "Tester au micro" (voice module M4):
// a 2-minute room token for the account's own connector, voiced by the
// unsaved profile being edited. Inert unless VOX_MIC_TEST=on. Contract,
// codes and limits: lib/live-test/voice-test.ts; signing: lib/live-test/mint.ts.
import { verifiedWriteGate } from "@/lib/api/auth-guards";
import { handleVoiceTestSession } from "@/lib/live-test/voice-test";
import { voiceTestDeps } from "@/lib/live-test/voice-test-deps";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  // A session bills model minutes: verified e-mail first (lib/api/verified-gate.ts).
  const unverified = await verifiedWriteGate();
  if (unverified) return unverified;
  return handleVoiceTestSession(req, voiceTestDeps());
}
