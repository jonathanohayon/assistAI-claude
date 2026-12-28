import { voiceTryStartDeps } from "@/lib/voice-try/deps";
import { handleVoiceTryStart } from "@/lib/voice-try/start";

export const dynamic = "force-dynamic";

// POST /api/public/voice-try/start: the voice try's second step, once the
// page has joined its room. Contract and gates: lib/voice-try/start.ts.
export async function POST(req: Request) {
  return handleVoiceTryStart(req, voiceTryStartDeps());
}
