// #666 MAIN-vs-BRANCH DIFFERENTIAL, one side. Copied as is into a tree (this branch, or a
// throwaway origin/main checkout) and run THERE (cwd = that tree, so its own "@/..." modules
// load): every seeded row × request goes through THAT tree's save code, and the FULL stored
// tuple is printed as JSON. The browser's wire value differs by side for the same voice: MAIN
// sent the stored name / our id, #666 sends the slug (SIDE=main | branch). Pure: no database
// (the save functions the routes call, with in-memory deps). Mock values only.
// Driver: scripts/voice-save-differential.mjs.
/* eslint-disable @typescript-eslint/no-explicit-any */
export {};
const SIDE = process.env.SIDE === "main" ? "main" : "branch";
const lib = (p: string) => import(`${process.cwd()}/lib/${p}`);

type Out = Record<string, unknown>;
const results: Record<string, unknown> = {};
const record = (key: string, value: unknown) => (results[key] = value);

// The wire value of one voice per side: MAIN = what its picker sent; #666 = the slug.
const SLUG: Record<string, string> = { "voice-112": "dana", "voice-101": "liat", "voice-102": "noam", "voice-206": "mila", "voice-302": "zoe", coral: "dana", cedar: "noam", marin: "liat" };
const wire = (mainValue: string) => (SIDE === "main" ? mainValue : SLUG[mainValue] ?? mainValue);

async function main() {
  const rw: any = await lib("voice/route-writes.ts");
  const realtime: any = await lib("realtime.ts");
  const adapters: any = await lib("voice/adapters.ts");
  const outboundPatch: any = await lib("outbound-agents/patch.ts");
  const cvs: any = await lib("voice/connector-voice-save.ts");
  const cvv: any = await lib("voice/connector-voice-view.ts");
  const contract: any = await lib("voice/contract.ts");
  const tv: any = await import("tamara-voice");

  // ── Reception (PUT /api/dashboard/config: inboundVoiceConfigUpdates, else inboundLegacyVoiceUpdates) ──
  for (const engine of [null, "gemini", "xai"]) {
    const columns = { voice: "coral", model: "gpt-realtime-2", speed: 1, realtimeProvider: engine, voiceProfile: engine === "gemini" ? { voiceOverrides: { gemini: "Aoede" } } : null, noiseReductionLevel: 8 };
    const seeds: Record<string, unknown> = { "voice_config NULL": null, "voice_config stored": adapters.fromInboundColumns(columns) };
    for (const [seedName, voiceConfig] of Object.entries(seeds)) {
      const row = { ...columns, voiceConfig };
      const requests: Record<string, Out> = {
        "another field only": { instructions: "Mock other field" },
        "the voice re-sent unchanged": { voiceConfig: { voiceId: wire("coral") } },
        "another voice field (bargeIn)": { voiceConfig: { bargeIn: false } },
        "a picked voice": { voiceConfig: { voiceId: wire(engine === "gemini" ? "voice-206" : engine === "xai" ? "voice-302" : "voice-102") } },
      };
      for (const [reqName, body] of Object.entries(requests)) {
        const w = rw.inboundVoiceConfigUpdates(body, row, false, realtime.voicesFor);
        const updates = w ? ("error" in w ? { error: w.error } : w.updates) : rw.inboundLegacyVoiceUpdates(row, {});
        // The receptionist panel now stores its voice as v2 (lib/voice/reception-v2-write.ts): the
        // stored voice is compared by its v1 view (lossless: toVoiceV1(voiceV1ToV2(v)) = v); the
        // columns stay byte for byte.
        const stored: any = { ...row, ...updates };
        if (stored.voiceConfig?.version === 2) stored.voiceConfig = tv.toVoiceV1(stored.voiceConfig);
        record(`reception ${engine ?? "openai"} | ${seedName} | ${reqName}`, stored);
      }
    }
  }

  // ── Outbound (PATCH: planOutboundAgentPatch; OpenAI only by rule) ──
  {
    const base = { id: "00000000-0000-4000-8000-0000000000a1", userId: "00000000-0000-4000-8000-0000000000b1", name: "Agent exemple", agentName: "Agent exemple", voice: "cedar", language: "fr", instructions: "", greeting: "", knowledge: "", knowledgeSources: [], notifications: {}, channels: { phone: true }, personality: { vitesse: 5, creativite: 5, reactivite: 5 }, noiseReductionLevel: 8, personaConfig: null, mission: null, toolsConfig: null };
    const seeds: Record<string, unknown> = { "voice_config NULL": null, "voice_config stored": adapters.fromOutboundColumns ? adapters.fromOutboundColumns(base) : null };
    for (const [seedName, voiceConfig] of Object.entries(seeds)) {
      const agent = { ...base, voiceConfig };
      const requests: Record<string, Out> = {
        "another field only": { agentName: "Mock other" },
        "the voice re-sent unchanged": { voiceConfig: { voiceId: wire("cedar") } },
        "a picked voice": { voiceConfig: { voiceId: wire("coral") } },
      };
      for (const [reqName, body] of Object.entries(requests)) {
        const plan = outboundPatch.planOutboundAgentPatch(body, agent, false);
        record(`outbound openai | ${seedName} | ${reqName}`, "error" in plan ? { error: plan.error } : { ...agent, ...plan.set });
      }
    }
  }

  // ── Vox connector (« Voix et style » PATCH: saveConnectorVoice, in-memory deps) ──
  for (const engine of ["openai", "gemini", "xai"]) {
    const accountVoice = { ...contract.DEFAULT_VOICE, voiceId: "coral" };
    const own = tv.voiceV1ToV2({ ...contract.DEFAULT_VOICE, voiceId: "coral" });
    const seeds: Record<string, unknown> = { "own voice NULL (follows the account)": null, "own voice stored": own };
    for (const [seedName, seed] of Object.entries(seeds)) {
      const pick = engine === "gemini" ? "voice-206" : engine === "xai" ? "voice-302" : "voice-102";
      const requests: Record<string, Out> = { "a style edit only": { style: { speed: 3 } }, "a picked voice": { voiceId: wire(pick) } };
      for (const [reqName, profile] of Object.entries(requests)) {
        let row: unknown = seed;
        const model = "mock-model";
        const ifMatch = row === null ? cvv.NULL_VOICE_CONFIG_IF_MATCH : cvv.voiceConfigIfMatch(row);
        const deps = {
          connector: async () => ({ voiceConfig: row }),
          view: async () => ({ profile: null, engine, model, ifMatch: row === null ? cvv.NULL_VOICE_CONFIG_IF_MATCH : cvv.voiceConfigIfMatch(row), display: { controls: [], languages: [] } }),
          accountVoice: async () => accountVoice,
          opened: async () => ({}),
          consume: async () => ({ ok: true }),
          write: async (_u: string, _c: string, _e: unknown, next: unknown) => ((row = JSON.parse(JSON.stringify(next))), true),
          logError: async () => {},
          engineChoiceOn: () => false,
        };
        const req = new Request("http://localhost/x", { method: "PATCH", body: JSON.stringify({ profile, engineTag: cvv.engineTagFor(engine, model), ifMatch }) });
        const res = await cvs.saveConnectorVoice(req, { userId: "00000000-0000-4000-8000-0000000000c1", connectorId: "00000000-0000-4000-8000-0000000000c2", viewer: "tenant", site: "vox" }, deps);
        record(`vox ${engine} | ${seedName} | ${reqName}`, { status: res.status, stored: row });
      }
    }
  }
  process.stdout.write(JSON.stringify(results));
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});
