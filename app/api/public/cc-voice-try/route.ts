import { ccTryTokenDeps } from "@/lib/cc-voice-try/deps";
import { handleCcVoiceTry } from "@/lib/cc-voice-try/handler";

export const dynamic = "force-dynamic";

// POST /api/public/cc-voice-try: the call-center demo's capped voice try.
// Inert unless CC_VOICE_TRY=on. Contract, gates and caps: lib/cc-voice-try/handler.ts.
export async function POST(req: Request) {
  return handleCcVoiceTry(req, ccTryTokenDeps());
}
