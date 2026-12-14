import { NextRequest, NextResponse } from "next/server";

import { requireAdmin } from "@/lib/api/auth-guards";
import { getEngineLanguages } from "@/lib/engine-languages-storage";
import { VOICE_STYLES, type VoiceStyle } from "@/lib/voice/public";
import { sampleKeyStatus } from "@/lib/voice/sample-engines";
import { generateMissingEngineSamples, generateMissingSamples, type GenerateResult } from "@/lib/voice/samples-store";
import { failuresForBrowser } from "@/lib/voice/voice-slugs";

// #666: the failures go to the browser by slug + OUR name (failuresForBrowser), never the stored key.
const forBrowser = (r: GenerateResult) => ({ ...r, failed: failuresForBrowser(r.failed) });

export const maxDuration = 300;

// POST /api/admin/voice-samples/generate?limit=6[&engine=gemini|xai][&styles=warm] (admin)
// — renders up to `limit` missing samples. Idempotent: call again until
// `remaining` is 0. Every plan = the 6 recommended voices × the languages OUR
// engine language table says the engine speaks (the stored table, else the
// defaults: the call path's read). Default table: default engine 72 (6 voices
// × 4 styles × fr/he/en); engine=gemini: 12 (6 voices × warm × fr/en);
// engine=xai: 12 (6 voices × warm × fr/en). `styles` (comma-separated, e.g.
// "warm") renders only those styles; absent = every style. Calls the
// provider's paid TTS API (through sampleRenderDeps).
export async function POST(req: NextRequest) {
  const guard = await requireAdmin();
  if (!guard.ok) return guard.response;
  const limit = Math.min(Math.max(Number(req.nextUrl.searchParams.get("limit")) || 6, 1), 12);
  const raw = req.nextUrl.searchParams.get("engine");
  if (raw && raw !== "gemini" && raw !== "xai") return NextResponse.json({ error: "unknown_engine" }, { status: 400 });
  const engine = raw as "gemini" | "xai" | null;
  const rawStyles = req.nextUrl.searchParams.get("styles");
  let styles: VoiceStyle[] | undefined;
  if (rawStyles !== null) {
    const list = rawStyles.split(",").map((s) => s.trim());
    if (!list.length || !list.every((s) => (VOICE_STYLES as readonly string[]).includes(s))) return NextResponse.json({ error: "unknown_style" }, { status: 400 });
    styles = list as VoiceStyle[];
  }
  // A missing key is said up front, by variable NAME (never a value).
  const key = sampleKeyStatus(engine ?? "openai");
  if (!key.keySet) return NextResponse.json({ error: "missing_key", env: key.env }, { status: 400 });
  const scope = { table: await getEngineLanguages(), styles };
  if (engine === "gemini" || engine === "xai") return NextResponse.json(forBrowser(await generateMissingEngineSamples(engine, limit, scope)));
  return NextResponse.json(forBrowser(await generateMissingSamples(limit, scope)));
}
