// The tones change NOTHING while nobody picks one: for every stored voice
// below, on every engine and language, the engine part of the call config
// (settings, voice profile, language rule and block), the browser's view and
// the stored result of today's saves equal scripts/fixtures/voice-tones-before.json,
// written by this file's own code on the commit BEFORE the tones (WRITE_FIXTURE=1).
// The fixture holds the sha256 of each case's bytes.
// No DB, no network. Mock data only.
// Run with:  npx tsx scripts/tests/voice-tones-bytes.test.ts
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";

globalThis.fetch = (async () => {
  throw new Error("test: no network");
}) as typeof fetch;

console.warn = () => {}; // the language guard's fallback line, once per case
const FIXTURE = new URL("../fixtures/voice-tones-before.json", import.meta.url);
const USER = "00000000-0000-4000-8000-0000000000c8";
const CONNECTOR = "00000000-0000-4000-8000-0000000000e1";

async function compute(): Promise<Record<string, string>> {
  const { inboundCallLanguages, inboundServedEngine, inboundServedVoice } = await import("../../lib/agent/inbound-served-engine");
  const { connectorServing } = await import("../../lib/connectors/route");
  const { DEFAULT_ENGINE_LANGUAGES } = await import("../../lib/engine-languages");
  const { noEngineOverrides } = await import("../../lib/engine-override");
  const { inboundLanguageDirective } = await import("../../lib/persona/languages");
  const { DEFAULT_VOICE } = await import("../../lib/voice/contract");
  const { applyConnectorVoiceEdit } = await import("../../lib/voice/voice-edit");
  const { tenantVoiceProfile, toBrowserView } = await import("../../lib/voice/connector-voice-view");
  const { voiceV1ToV2, parseVoiceV2 } = await import("tamara-voice");

  const v2 = (patch: Record<string, unknown>) => {
    const r = parseVoiceV2({ ...voiceV1ToV2(DEFAULT_VOICE), ...patch });
    assert.ok(r.ok, JSON.stringify(patch));
    return r.value;
  };
  const words = { advanced: { ...DEFAULT_VOICE.advanced, speakingStyle: "Mock words." } };
  const STORED: Record<string, unknown> = {
    none: null,
    "v1 warm": DEFAULT_VOICE,
    "v1 professional": { ...DEFAULT_VOICE, style: "professional" },
    "v1 dynamic": { ...DEFAULT_VOICE, style: "dynamic" },
    "v1 calm + words": { ...DEFAULT_VOICE, style: "calm", ...words },
    "v2 warm": v2({}),
    "v2 warm + words": v2(words),
    "v2 speed": v2({ style: { speed: 4 } }),
    "v2 scales": v2({ style: { warmth: 4, emotion: 1 } }),
    "v2 sample dynamic": v2({ sampleStyle: "dynamic" }),
    "v2 kept calm": v2({ presetTone: "calm", presetSpeed: "calm" }),
    "v2 kept professional": v2({ presetTone: "professional" }),
  };
  const deps = { overrides: async () => noEngineOverrides(), entitled: async () => ["reception"], languages: async () => DEFAULT_ENGINE_LANGUAGES, clientSalesOverride: async () => null };
  process.env.GPT_LIVE_SERVED = "on";
  const out: Record<string, string> = {};
  for (const [name, base] of Object.entries(STORED))
    for (const engine of ["openai", "openai_live", "xai", "gemini"])
      for (const lang of ["fr", "en", "he"]) {
        const stored = base ? { ...(base as object), engine } : null;
        const config = { userId: USER, voice: "marin", model: "gpt-realtime-2", speed: 1, realtimeProvider: stored ? null : engine, voiceProfile: null, noiseReductionLevel: null, primaryLanguage: lang, personaConfig: null, voiceConfig: null } as never;
        const s = connectorServing({ id: CONNECTOR, userId: USER, mode: "lead", url: "https://agent.example.test/hook", secret: null, voiceConfig: stored } as never);
        const own = s.voice ? (s.voiceV2 ?? null) : null;
        const { callLanguage, callSpoken } = inboundCallLanguages(config, own);
        const { voice, languages } = await inboundServedVoice({ userId: USER, config, voiceRow: config, connectorVoice: s.voice, agentVoiceV2: own, alert: async () => true, deps } as never);
        const { servedEngine, rule } = inboundServedEngine(voice, { config, callLanguage, callSpoken, route: "connector", stored: { stored: own, storedRow: { kind: "connector", id: CONNECTOR, userId: USER } }, table: languages } as never);
        out[`call | ${name} | ${engine} | ${lang}`] = JSON.stringify({ voice, servedEngine, rule, block: inboundLanguageDirective(callLanguage.language, callSpoken as never, rule) });
      }
  for (const [name, base] of Object.entries(STORED)) {
    if (!base) continue;
    const profile = tenantVoiceProfile(base);
    out[`view | ${name}`] = JSON.stringify(toBrowserView({ profile, engine: "openai", model: "m", ifMatch: "x", display: { controls: [], languages: [] } }, "vox"));
    for (const edit of [{}, { style: { speed: 3 } }, { style: { warmth: 3 } }, { tone: "calm" }, { voiceId: "voice-102" }])
      for (const viewer of ["tenant", "admin"] as const) {
        const r = await applyConnectorVoiceEdit(base, edit, "openai", viewer, {});
        out[`edit | ${name} | ${JSON.stringify(edit)} | ${viewer}`] = JSON.stringify(r);
      }
  }
  return Object.fromEntries(Object.entries(out).map(([k, v]) => [k, createHash("sha256").update(v).digest("hex")]));
}

async function main() {
  const now = await compute();
  if (process.env.WRITE_FIXTURE === "1") {
    writeFileSync(FIXTURE, `${JSON.stringify(now, null, 1)}\n`);
    console.log(`fixture written: ${Object.keys(now).length} cases`);
    return;
  }
  const before = JSON.parse(readFileSync(FIXTURE, "utf8")) as Record<string, string>;
  // "admins", for an ordinary account.
  const { tonesSwitchDeps } = await import("../../lib/voice/tones-switch");
  tonesSwitchDeps.accountRole = async () => "user";
  const VALUES = [undefined, "off", "on", USER, "admins"];
  for (const v of VALUES) {
    if (v === undefined) delete process.env.VOX_VOICE_TONES;
    else process.env.VOX_VOICE_TONES = v;
    assert.deepEqual(await compute(), before, `VOX_VOICE_TONES=${v}`);
  }
  console.log(`ok: ${Object.keys(before).length} cases x ${VALUES.length} switch values = the bytes before the tones`);
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});
