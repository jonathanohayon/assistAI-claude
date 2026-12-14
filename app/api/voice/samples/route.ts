import { NextResponse } from "next/server";

import { requireSession, sessionIsAdmin } from "@/lib/api/auth-guards";
import { getEngineLanguages } from "@/lib/engine-languages-storage";
import { sampleVisible, versionedSampleUrl } from "@/lib/voice/samples";
import { sampleEngineStatus, sampleIsStale, servableSamples } from "@/lib/voice/sample-engines";
import { sampleRenderModel } from "@/lib/voice/sample-model";
import { availableSampleKeys } from "@/lib/voice/samples-store";
import { slugForSampleKey } from "@/lib/voice/voice-slugs";

// GET /api/voice/samples → { samples: [{ voiceId, style, language, url }] }
// `voiceId` is the voice's SLUG (« liat », issue #666), as the screen knows it;
// never the store key (an OpenAI voice name, our id).
// `url` is versioned (?v=…) so a re-rendered sample bypasses the 24 h cache.
// Only samples that exist (the Listen button renders only for those) AND
// whose (engine, language) pair OUR engine language table allows: a sample
// stored for a pair the table now refuses is never served (an "orphan",
// counted in the admin status, never deleted).
// Tenants see the styles they can pick (just "warm" until V6 is heard).
// No supplier name in the tenant JSON or the URLs. Admins also get
// `admin.engines.{openai,gemini,xai}: { keySet, env, ready, total, orphaned, unrenderable, stale }`,
// and each listed row a sample rendered on another (or an unknown) model
// carries `stale: true` (admins only): a stale sample still plays for every
// viewer (no silence) until the admin's generate run replaces it.
export async function GET(req: Request) {
  const guard = await requireSession(req);
  if (!guard.ok) return guard.response;
  const isAdmin = await sessionIsAdmin();
  const all = await availableSampleKeys();
  const table = await getEngineLanguages();
  const model = sampleRenderModel();
  const samples = servableSamples(all, table, model)
    .filter((k) => sampleVisible(k, isAdmin))
    .map((k) => ({
      voiceId: slugForSampleKey(k.voiceId) ?? k.voiceId,
      style: k.style,
      language: k.language,
      url: versionedSampleUrl(k, k.createdAt),
      ...(isAdmin && sampleIsStale(k, model) ? { stale: true } : {}),
    }));
  // Admins only: per engine, is the renderer's key set (the env var NAME to
  // set — never a value) and how many samples are ready / stale (V8c).
  return NextResponse.json({ samples, ...(isAdmin ? { admin: { engines: sampleEngineStatus(all, table, process.env, model) } } : {}) });
}
