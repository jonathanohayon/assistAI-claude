import { NextRequest, NextResponse } from "next/server";

import { requireSession, sessionIsAdmin } from "@/lib/api/auth-guards";
import { parseSampleKey, pcmToWav, sampleVisible } from "@/lib/voice/samples";
import { getEngineLanguages } from "@/lib/engine-languages-storage";
import { parseEngineSampleKey } from "@/lib/voice/engine-samples";
import { sampleServable } from "@/lib/voice/sample-engines";
import { getSample } from "@/lib/voice/samples-store";
import { sampleStoreKeyForSlug } from "@/lib/voice/voice-slugs";

interface Ctx {
  params: Promise<{ voiceId: string; style: string; language: string }>;
}

// GET /api/voice/samples/:voice/:style/:language → audio/wav (404 if not rendered).
// :voice is the voice's name SLUG (« liat », issue #666; lib/voice/samples.ts
// sampleUrl), mapped here to the stored sample's key.
export async function GET(req: NextRequest, ctx: Ctx) {
  const guard = await requireSession(req);
  if (!guard.ok) return guard.response;
  const { voiceId: wire, style, language } = await ctx.params;
  // COMPATIBILITY (one release, issue #666): an OLD URL names the store key
  // itself (an OpenAI voice name, or our id); a page loaded before the slugs
  // still plays it. Remove this fallback (`?? wire`) once that release is out.
  const voiceId = sampleStoreKeyForSlug(wire) ?? wire;
  // OpenAI voices by name (V7), Gemini / Grok voices by our id (V8c). A pair
  // the engine language table refuses is never served (404, like unrendered).
  const table = await getEngineLanguages();
  const key = parseSampleKey(voiceId, style, language) ?? parseEngineSampleKey(voiceId, style, language, table);
  if (!key || !sampleServable(key, table)) return NextResponse.json({ error: "not_found" }, { status: 404 });
  if (!sampleVisible(key, await sessionIsAdmin())) return NextResponse.json({ error: "not_found" }, { status: 404 });
  const row = await getSample(key);
  if (!row) return NextResponse.json({ error: "not_found" }, { status: 404 });
  return new NextResponse(new Uint8Array(pcmToWav(row.audioPcm, row.sampleRate)), {
    headers: { "content-type": "audio/wav", "cache-control": "private, max-age=86400" },
  });
}
