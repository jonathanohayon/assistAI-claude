import { handleVoiceTry } from "@/lib/voice-try/handler";
import { voiceTryDeps } from "@/lib/voice-try/deps";

export const dynamic = "force-dynamic";

// POST /api/public/voice-try: the vox home's capped real-voice try (#669).
// Inert unless VOICE_TRY=on; vox only, through the relay only.
// Contract, gates and caps: lib/voice-try/handler.ts.
export async function POST(req: Request) {
  return handleVoiceTry(req, voiceTryDeps());
}
