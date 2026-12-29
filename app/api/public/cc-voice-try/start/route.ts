import { ccTryStartDeps } from "@/lib/cc-voice-try/deps";
import { handleCcVoiceTryStart } from "@/lib/cc-voice-try/start";

export const dynamic = "force-dynamic";

// POST /api/public/cc-voice-try/start: the second step, once the visitor has
// joined the room. Contract: lib/cc-voice-try/start.ts.
export async function POST(req: Request) {
  return handleCcVoiceTryStart(req, ccTryStartDeps());
}
