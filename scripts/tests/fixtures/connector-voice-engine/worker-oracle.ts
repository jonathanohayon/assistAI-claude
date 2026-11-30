// TEST ORACLE: the voice the voice worker speaks for a session-config
// payload, re-written from the worker's code (repo assistAI-claude-agent,
// nothing imported from it), with no GEMINI_VOICE / GROK_VOICE env override:
//   - engine: payload.realtimeProvider (agent.ts:436-442, resolveRealtimeProvider);
//   - OpenAI: voiceProfile.voiceOverrides.openai ?? voice (agent.ts:571);
//   - Gemini: voiceOverrides.gemini when set (agent.ts:558, "override"), else
//     geminiLiveOptions (src/realtime-provider.ts:120-135): a Gemini voice
//     name kept; marin→Sulafat, cedar→Achird, coral→Aoede; else male →
//     Charon / female → Kore ("fallback");
//   - Grok: voiceOverrides.xai when set (agent.ts:564, "override"), else
//     grokOptions (src/realtime-provider.ts:160-182): a Grok voice name kept;
//     marin→eve, cedar→rex, coral→ara; else male → rex / female → eve.
// `branch` says which path was taken: "voice-column" (OpenAI), "override",
// "fallback" (the worker's own mapping / gender default).

export type WorkerPayload = {
  realtimeProvider?: string | null;
  voice: string;
  voiceProfile?: { voiceOverrides?: Partial<Record<"openai" | "gemini" | "xai", string>> };
};
export type Spoken = { engine: "openai" | "gemini" | "xai"; voice: string; branch: "voice-column" | "override" | "fallback" };

const GEMINI_VOICES = new Set([
  "Achernar", "Achird", "Algenib", "Algieba", "Alnilam", "Aoede", "Autonoe",
  "Callirrhoe", "Charon", "Despina", "Enceladus", "Erinome", "Fenrir", "Gacrux",
  "Iapetus", "Kore", "Laomedeia", "Leda", "Orus", "Pulcherrima", "Puck",
  "Rasalgethi", "Sadachbia", "Sadaltager", "Schedar", "Sulafat", "Umbriel",
  "Vindemiatrix", "Zephyr", "Zubenelgenubi",
]);
const GROK_VOICES = new Set([
  "altair", "ara", "atlas", "aurora", "carina", "castor", "celeste", "cosmo",
  "eve", "helios", "helix", "iris", "kepler", "leo", "liora", "lumen", "luna",
  "lux", "naksh", "orion", "perseus", "rex", "rigel", "sal", "sirius", "ursa",
  "zagan", "zenith",
]);
const OPENAI_MALE_VOICES = new Set(["ballad", "verse", "alloy", "echo", "fable", "onyx", "ash"]);
const OPENAI_TO_GEMINI: Record<string, string> = { marin: "Sulafat", cedar: "Achird", coral: "Aoede" };
const OPENAI_TO_GROK: Record<string, string> = { marin: "eve", cedar: "rex", coral: "ara" };

export function workerSpeaks(p: WorkerPayload): Spoken {
  const engine = p.realtimeProvider === "gemini" || p.realtimeProvider === "xai" ? p.realtimeProvider : "openai";
  const o = p.voiceProfile?.voiceOverrides ?? {};
  if (engine === "openai") return { engine, voice: o.openai ?? p.voice, branch: o.openai ? "override" : "voice-column" };
  if (o[engine]) return { engine, voice: o[engine]!, branch: "override" };
  const tenant = p.voice.trim();
  if (engine === "gemini") {
    const voice = GEMINI_VOICES.has(tenant) ? tenant : OPENAI_TO_GEMINI[tenant] ?? (OPENAI_MALE_VOICES.has(tenant) ? "Charon" : "Kore");
    return { engine, voice, branch: "fallback" };
  }
  const t = tenant.toLowerCase();
  const voice = GROK_VOICES.has(t) ? t : OPENAI_TO_GROK[t] ?? (OPENAI_MALE_VOICES.has(t) ? "rex" : "eve");
  return { engine, voice, branch: "fallback" };
}
