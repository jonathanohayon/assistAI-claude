// tamara-voice v0.7.0 adds "openai_live" (OpenAI GPT-Live) to the voice
// engines. The web's v1 contract takes it; SAVES are gated by the site switch
// GPT_LIVE_SERVED (lib/gpt-live-switch.ts) at the ONE v1 merge every
// voiceConfig write runs (lib/voice/store.ts planVoiceWrite, check in
// lib/voice/ungated-engine.ts); READS never are.
//   1. reception save (inboundVoiceConfigUpdates: the PUT /api/dashboard/config
//      and PUT /api/admin/configs/[userId] glue): OFF → a NEW openai_live
//      engine is refused (400 invalid_voice_config, ["voice.engine"]), nothing
//      to write; presence: the same body with "gemini" is written; ON →
//      accepted and stored (voiceConfig + the #671 realtime_provider column);
//   2. re-saving an ALREADY-stored openai_live (other edits) is not a new
//      choice: accepted while OFF (the voiceConfig's, or the #671 column's);
//   3. connector write step (connectorVoiceToStore: patchConnector's, i.e.
//      PATCH /api/dashboard/connectors/[id], the create, and the vox
//      one-request save's agent.voiceConfig) and outbound agents: same rule;
//   4. the v2 « Voix et style » routes (vox /voice, vox /save `voice`, the
//      admin connector voice route): an engine in the body is refused in BOTH
//      states (pre-existing 400 invalid_body, neutral ["voice.engine"] to a
//      tenant), nothing written; presence: a style edit is written;
//   5. reads: a stored openai_live voice parses (read.ts, the browser
//      profile), both states;
//   6. served: a stored openai_live voice is served "openai" while OFF, and
//      openai_live while ON only for the #671 account (#864's rule).
// The network is blocked BEFORE any import: a fetch or socket attempt fails
// the test. Mock data only, no DB, no provider.
// Run with:  npx tsx scripts/tests/voice-engine-openai-live-gate.test.ts

import assert from "node:assert/strict";
import net from "node:net";

const netAttempts: string[] = [];
globalThis.fetch = (async (input: unknown) => {
  netAttempts.push(`fetch ${String(input)}`);
  throw new Error("network blocked in this test");
}) as typeof fetch;
const realConnect = net.Socket.prototype.connect;
net.Socket.prototype.connect = function (...args: unknown[]) {
  netAttempts.push(`socket ${JSON.stringify(args[0])}`);
  throw new Error("network blocked in this test");
} as typeof realConnect;

const LIVE = "openai_live";
const REFUSED = { error: "invalid_voice_config", fields: ["voice.engine"] };

function withSwitch<T>(v: string | undefined, f: () => T): T {
  const saved = process.env.GPT_LIVE_SERVED;
  if (v === undefined) delete process.env.GPT_LIVE_SERVED;
  else process.env.GPT_LIVE_SERVED = v;
  try {
    return f();
  } finally {
    if (saved === undefined) delete process.env.GPT_LIVE_SERVED;
    else process.env.GPT_LIVE_SERVED = saved;
  }
}
async function withSwitchAsync<T>(v: string | undefined, f: () => Promise<T>): Promise<T> {
  const saved = process.env.GPT_LIVE_SERVED;
  if (v === undefined) delete process.env.GPT_LIVE_SERVED;
  else process.env.GPT_LIVE_SERVED = v;
  try {
    return await f();
  } finally {
    if (saved === undefined) delete process.env.GPT_LIVE_SERVED;
    else process.env.GPT_LIVE_SERVED = saved;
  }
}

/** Every section runs (a mutant names each section it turns red); any red fails the run. */
const failed: number[] = [];
async function section(n: number, fn: () => Promise<void> | void) {
  try {
    await fn();
  } catch (e) {
    failed.push(n);
    console.error(`FAIL section ${n}: ${e instanceof Error ? e.message : String(e)}`);
  }
}

async function main() {
  const { setVoiceContractFallbackSink, readStoredVoice } = await import("../../lib/voice/read");
  const { inboundVoiceConfigUpdates, outboundVoiceConfigUpdates } = await import("../../lib/voice/route-writes");
  const { voicesFor } = await import("../../lib/realtime");
  const { connectorVoiceToStore, PATCH_ROLLED_BACK } = await import("../../lib/connectors/write");
  const { DEFAULT_VOICE, VOICE_ENGINES, parseVoice } = await import("../../lib/voice/contract");
  const { voiceV1ToV2, toVoiceV1, parseVoiceV2 } = await import("tamara-voice");
  const { tenantVoiceProfile, engineTagFor, NULL_VOICE_CONFIG_IF_MATCH } = await import("../../lib/voice/connector-voice-view");
  const { saveConnectorVoice, voxConnectorVoice } = await import("../../lib/voice/connector-voice-save");
  const { voxAgentSave } = await import("../../lib/connectors/agent-save");
  const { inboundCallLanguages, inboundServedEngine, inboundServedVoice } = await import("../../lib/agent/inbound-served-engine");
  const { DEFAULT_ENGINE_LANGUAGES } = await import("../../lib/engine-languages");
  const { noEngineOverrides } = await import("../../lib/engine-override");
  type ConnectorVoiceDeps = import("../../lib/voice/connector-voice-save").ConnectorVoiceDeps;
  type ConnectorVoiceView = import("../../lib/voice/connector-voice-view").ConnectorVoiceView;
  type AgentSaveDeps = import("../../lib/connectors/agent-save").AgentSaveDeps;
  type ConnectorActor = import("../../lib/connectors/write").ConnectorActor;
  type AccountConfig = import("../../lib/tenant").ResolvedTenant["config"];
  type DecideDeps = import("../../lib/engine-override-load").DecideDeps;
  type Voice = import("../../lib/voice/contract").Voice;

  // The reader's fallback events stay in the process.
  const fallbacks: string[] = [];
  setVoiceContractFallbackSink((e) => fallbacks.push(`${e.where}:${e.reason}`));

  assert.ok((VOICE_ENGINES as readonly string[]).includes(LIVE), "the web contract lists openai_live");

  // ── The reception rows (agent_configs) ─────────────────────────────────
  type Row = { voice: string; model: string; speed: number; realtimeProvider: string | null; voiceProfile: unknown; noiseReductionLevel: number; voiceConfig: unknown };
  const openaiRow: Row = { voice: "marin", model: "gpt-realtime-2", speed: 1, realtimeProvider: null, voiceProfile: null, noiseReductionLevel: 8, voiceConfig: null };
  const gptLiveColumnRow: Row = { ...openaiRow, realtimeProvider: LIVE };
  const reception = (row: Row, patch: Record<string, unknown>, isAdmin: boolean) => inboundVoiceConfigUpdates({ voiceConfig: patch }, row, isAdmin, voicesFor);
  const engineOf = (vc: unknown) => (vc as { engine?: string } | null)?.engine;

  // ── 1. Reception save: OFF refused / presence / ON stored ───────────────
  await section(1, () => {
    for (const off of [undefined, "off", "true", "1"]) {
      const r = withSwitch(off, () => reception(openaiRow, { engine: LIVE }, true));
      assert.deepEqual(r, { error: { status: 400, body: REFUSED } }, `switch ${off}: a new openai_live is refused, nothing to write`);
      // Presence: the same body with gemini is written.
      const g = withSwitch(off, () => reception(openaiRow, { engine: "gemini" }, true));
      assert.ok(g && "updates" in g, `switch ${off}: gemini accepted ${JSON.stringify(g)}`);
      assert.equal(g.updates.realtimeProvider, "gemini");
      assert.equal(engineOf(g.updates.voiceConfig), "gemini");
    }
    // A tenant never picks an engine (the admin gate answers first, as before).
    const t = withSwitch(undefined, () => reception(openaiRow, { engine: LIVE }, false));
    assert.deepEqual(t, { error: { status: 403, body: { error: "admin_only", fields: ["voice.engine"] } } }, "tenant: admin_only, neutral id");
    // ON: accepted and stored (the v2 voiceConfig + the #671 column).
    const on = withSwitch(" On ", () => reception(openaiRow, { engine: LIVE }, true));
    assert.ok(on && "updates" in on, `ON accepted ${JSON.stringify(on)}`);
    assert.equal(on.updates.realtimeProvider, LIVE, "ON: the #671 column");
    assert.equal(engineOf(on.updates.voiceConfig), LIVE, "ON: the stored voice names openai_live");
    assert.equal((on.updates.voiceConfig as { version: number }).version, 2, "stored as v2");
    console.log("ok: 1. reception save: OFF refused 400 [voice.engine] (gemini written), tenant 403, ON stored");
  });

  // ── 2. Re-saving a stored openai_live is not a new choice ───────────────
  await section(2, () => {
    const stored = withSwitch("on", () => reception(openaiRow, { engine: LIVE }, true));
    assert.ok(stored && "updates" in stored);
    const liveRow: Row = { ...openaiRow, ...(stored.updates as Partial<Row>) };
    for (const [isAdmin, patch] of [
      [true, { patience: 2 }],
      [false, { pace: "fast" }],
      [true, { engine: LIVE, patience: 4 }],
    ] as const) {
      const r = withSwitch(undefined, () => reception(liveRow, patch as Record<string, unknown>, isAdmin));
      assert.ok(r && "updates" in r, `OFF re-save ${JSON.stringify(patch)} accepted: ${JSON.stringify(r)}`);
      const next = { ...liveRow, ...(r.updates as Partial<Row>) };
      assert.equal(engineOf(next.voiceConfig), LIVE, "the stored engine kept");
      assert.equal(next.realtimeProvider, LIVE, "the column kept");
    }
    // The #671 column account (v1 / no voiceConfig): picking openai_live again is not new either.
    const col = withSwitch(undefined, () => reception(gptLiveColumnRow, { engine: LIVE }, true));
    assert.ok(col && "updates" in col, `#671 account re-pick accepted ${JSON.stringify(col)}`);
    // Leaving it is a normal write.
    const away = withSwitch(undefined, () => reception(liveRow, { engine: "xai" }, true));
    assert.ok(away && "updates" in away && away.updates.realtimeProvider === "xai");
    console.log("ok: 2. a stored openai_live (voiceConfig or #671 column) re-saved OFF: accepted, kept");
  });

  // ── 3. Connector write step + outbound: same rule ───────────────────────
  await section(3, () => {
    const step = (patch: Record<string, unknown>) => {
      try {
        return { voice: connectorVoiceToStore(null, patch, true, undefined, "openai") as Voice };
      } catch (e) {
        return { refused: (e as { outcome?: unknown }).outcome };
      }
    };
    const off = withSwitch(undefined, () => step({ engine: LIVE }));
    assert.deepEqual(off, { refused: { ok: false, status: 400, body: REFUSED } }, "connector: OFF refused");
    const g = withSwitch(undefined, () => step({ engine: "gemini" }));
    assert.equal(g.voice?.engine, "gemini", "connector presence: gemini stored");
    const on = withSwitch("on", () => step({ engine: LIVE }));
    assert.equal(on.voice?.engine, LIVE, "connector: ON stored");
    // A stored openai_live connector voice re-saved with another edit: accepted OFF.
    const storedV1 = withSwitch("on", () => connectorVoiceToStore(null, { engine: LIVE }, true, undefined, "openai")) as Voice;
    const re = withSwitch(undefined, () => {
      try {
        return connectorVoiceToStore(storedV1, { patience: 2 }, true, undefined, "openai") as Voice;
      } catch (e) {
        return (e as { outcome?: unknown }).outcome;
      }
    });
    assert.equal((re as Voice).engine, LIVE, `connector re-save OFF accepted ${JSON.stringify(re)}`);

    const oRow = { voice: "marin", personality: {}, noiseReductionLevel: 8, voiceConfig: null };
    assert.deepEqual(withSwitch(undefined, () => outboundVoiceConfigUpdates({ voiceConfig: { engine: LIVE } }, oRow, true)), { error: { status: 400, body: REFUSED } }, "outbound: OFF refused");
    const og = withSwitch(undefined, () => outboundVoiceConfigUpdates({ voiceConfig: { engine: "gemini" } }, oRow, true));
    assert.ok(og && "updates" in og && engineOf(og.updates.voiceConfig) === "gemini", "outbound presence");
    const oon = withSwitch("on", () => outboundVoiceConfigUpdates({ voiceConfig: { engine: LIVE } }, oRow, true));
    assert.ok(oon && "updates" in oon && engineOf(oon.updates.voiceConfig) === LIVE, "outbound: ON stored");
    console.log("ok: 3. connector write step + outbound: OFF refused, gemini stored, ON stored, re-save OFF kept");
  });

  // ── 4. The v2 « Voix et style » routes: no engine from a body, both states ──
  await section(4, async () => {
    const UID = "00000000-0000-4000-8000-00000000a001";
    const CID = "00000000-0000-4000-8000-00000000c001";
    const TAG = engineTagFor("openai", "mock-model-1");
    const accountVoice: unknown = { ...DEFAULT_VOICE, engine: "openai", advanced: { ...DEFAULT_VOICE.advanced, model: "gpt-realtime" } };
    type CRow = { userId: string; name: string; enabled: boolean; voiceConfig: unknown };
    const world = (actor: ConnectorActor) => {
      const s = { rows: new Map<string, CRow>([[CID, { userId: UID, name: "Mock agent", enabled: true, voiceConfig: null }]]), writes: 0 };
      const view = (u: string, c: string): ConnectorVoiceView | null => {
        const row = s.rows.get(c);
        if (!row || row.userId !== u) return null;
        const ifMatch = row.voiceConfig == null ? NULL_VOICE_CONFIG_IF_MATCH : "x";
        return { profile: null, engine: "openai", model: "mock-model-1", ifMatch, display: { controls: [], languages: [] } } as unknown as ConnectorVoiceView;
      };
      const write = async (u: string, c: string, expected: unknown, next: unknown) => {
        const row = s.rows.get(c);
        if (!row || row.userId !== u || JSON.stringify(row.voiceConfig ?? null) !== JSON.stringify(expected ?? null)) return false;
        s.writes++;
        row.voiceConfig = JSON.parse(JSON.stringify(next));
        return true;
      };
      const voice: ConnectorVoiceDeps & { session(): Promise<{ userId: string }>; accountSite(u: string): Promise<string> } = {
        connector: async (u, c) => {
          const row = s.rows.get(c);
          return row && row.userId === u ? { voiceConfig: row.voiceConfig } : null;
        },
        view: async (u, c) => view(u, c),
        accountVoice: async () => accountVoice,
        opened: async () => ({}),
        consume: async () => ({ ok: true }),
        write,
        logError: async () => {},
        engineChoiceOn: () => false,
        session: async () => ({ userId: UID }),
        accountSite: async () => "vox",
      };
      const deps: AgentSaveDeps = {
        gate: async () => ({ ok: true, actor }),
        siteRefusal: async () => null,
        patch: async (a, id, p, step) => {
          if (step && ((await step.prepare()) === "rollback" || (await step.write({} as never, id)) === "rollback")) return PATCH_ROLLED_BACK;
          return { ok: true, status: 200, body: { connector: { id, name: s.rows.get(id)!.name }, page: { connectors: [] } } };
        },
        accountSite: async () => "vox",
        voice,
        writeIn: async (_tx, u, c, expected, next) => write(u, c, expected, next),
      };
      return { s, voice, deps };
    };
    const tenant: ConnectorActor = { userId: UID, sessionIsAdmin: false, viaAsUserId: false };
    const body = (profile: Record<string, unknown>) => ({ profile, engineTag: TAG, ifMatch: NULL_VOICE_CONFIG_IF_MATCH });
    const vreq = (b: unknown) => new Request("http://localhost/api/vox/connectors/x/voice", { method: "PATCH", body: JSON.stringify(b), headers: { "content-type": "application/json" } });
    const { NextRequest } = await import("next/server");
    const sreq = (b: unknown) => new NextRequest("http://localhost/api/vox/connectors/x/save", { method: "PATCH", body: JSON.stringify(b), headers: { "content-type": "application/json" } });
    const answer = async (r: Response) => ({ status: r.status, body: r.headers.get("content-type")?.includes("json") ? await r.json() : await r.text() });

    for (const sw of [undefined, "on"]) {
      await withSwitchAsync(sw, async () => {
        // vox /voice (tenant)
        const a = world(tenant);
        assert.deepEqual(await answer(await voxConnectorVoice(vreq(body({ engine: LIVE })), "PATCH", CID, a.voice)), { status: 400, body: { error: "invalid_body", fields: ["voice.engine"] } }, `vox /voice ${sw}`);
        assert.equal(a.s.writes, 0, `vox /voice ${sw}: nothing written`);
        // admin connector voice route (viewer admin: today's body, no fields)
        const b = world(tenant);
        assert.deepEqual(await answer(await saveConnectorVoice(vreq(body({ engine: LIVE })), { userId: UID, connectorId: CID, viewer: "admin" }, b.voice)), { status: 400, body: { error: "invalid_body" } }, `admin voice ${sw}`);
        assert.equal(b.s.writes, 0, `admin voice ${sw}: nothing written`);
        // vox /save with `voice`
        const c = world(tenant);
        const rs = await answer(await voxAgentSave(sreq({ agent: {}, voice: body({ engine: LIVE }) }), CID, c.deps));
        assert.equal(rs.status, 400, `vox /save ${sw}`);
        assert.deepEqual((rs.body as { fields?: string[] }).fields, ["voice.engine"], `vox /save ${sw}: neutral id`);
        assert.equal(c.s.writes, 0, `vox /save ${sw}: nothing written`);
        // Presence: a style edit on the same routes is written.
        const p = world(tenant);
        assert.equal((await voxConnectorVoice(vreq(body({ style: { speed: 3 } })), "PATCH", CID, p.voice)).status, 200, `presence vox /voice ${sw}`);
        assert.equal(p.s.writes, 1);
        const q = world(tenant);
        assert.equal((await voxAgentSave(sreq({ agent: {}, voice: body({ style: { speed: 3 } }) }), CID, q.deps)).status, 200, `presence vox /save ${sw}`);
        assert.equal(q.s.writes, 1);
        const r = world(tenant);
        assert.equal((await saveConnectorVoice(vreq(body({ style: { speed: 3 } })), { userId: UID, connectorId: CID, viewer: "admin" }, r.voice)).status, 200, `presence admin ${sw}`);
        assert.equal(r.s.writes, 1);
      });
    }
    console.log("ok: 4. vox /voice, vox /save voice, admin connector voice: an engine in the body → 400, nothing written, both states; a style edit written");
  });

  // ── 5. Reads: a stored openai_live parses, both states ──────────────────
  const storedV2 = voiceV1ToV2({ ...DEFAULT_VOICE, engine: LIVE });
  await section(5, () => {
    for (const sw of [undefined, "on"]) {
      withSwitch(sw, () => {
        fallbacks.length = 0;
        const read = readStoredVoice(JSON.parse(JSON.stringify(storedV2)), "test_read");
        assert.equal(read.version, 2, `${sw}: read as v2`);
        assert.equal(read.v1?.engine, LIVE, `${sw}: the v1 view names openai_live`);
        assert.equal(read.v2?.engine, LIVE);
        assert.deepEqual(fallbacks, [], `${sw}: no fallback event`);
        assert.ok(parseVoiceV2(storedV2).ok && parseVoice(toVoiceV1(storedV2)).ok, "library + web parse");
        const v1Stored = readStoredVoice({ ...DEFAULT_VOICE, engine: LIVE }, "test_read_v1");
        assert.equal(v1Stored.v1?.engine, LIVE, `${sw}: a stored v1 openai_live parses`);
        const profile = tenantVoiceProfile(storedV2);
        assert.ok(profile, `${sw}: the browser profile reads it`);
      });
    }
    console.log("ok: 5. a stored openai_live (v2 and v1) reads, no fallback, both states; the browser profile reads it");
  });

  // ── 6. Served: "openai" while OFF (#864) ───────────────────────────────
  await section(6, async () => {
    const USER = "00000000-0000-4000-8000-0000000000c7";
    const account = (realtimeProvider: string | null, voiceConfig: unknown): AccountConfig =>
      ({ userId: USER, voice: "marin", model: "gpt-realtime-2", speed: 1, realtimeProvider, voiceProfile: null, noiseReductionLevel: null, primaryLanguage: "fr", personaConfig: null, voiceConfig }) as unknown as AccountConfig;
    const deps: DecideDeps = {
      overrides: async () => noEngineOverrides(),
      entitled: async () => ["reception"],
      languages: async () => DEFAULT_ENGINE_LANGUAGES,
      clientSalesOverride: async () => null,
    };
    const served = async (config: AccountConfig) => {
      const { callLanguage, callSpoken } = inboundCallLanguages(config, null);
      const { voice, languages } = await inboundServedVoice({ userId: USER, config, voiceRow: config, connectorVoice: null, agentVoiceV2: null, alert: async () => true, deps });
      return inboundServedEngine(voice, { config, callLanguage, callSpoken, route: "account", stored: { stored: null }, table: languages }).servedEngine;
    };
    // What the reception save stores while ON: the v2 voice + the #671 column.
    const live = account(LIVE, storedV2);
    const openai = account(null, null);
    for (const off of [undefined, "off"]) {
      const s = await withSwitchAsync(off, () => served(live));
      assert.equal(s.realtimeProvider, "openai", `switch ${off}: served openai`);
      const o = await withSwitchAsync(off, () => served(openai));
      assert.equal(JSON.stringify(s), JSON.stringify(o), `switch ${off}: the OpenAI account's bytes`);
    }
    const on = await withSwitchAsync("on", () => served(live));
    assert.equal(on.realtimeProvider, LIVE, "ON: openai_live (#671 account)");
    // The voice alone (no #671 column) is never GPT-Live: OpenAI in both states.
    for (const sw of [undefined, "on"]) {
      const v = await withSwitchAsync(sw, () => served(account(null, storedV2)));
      assert.equal(v.realtimeProvider, "openai", `voice-only openai_live, switch ${sw}: openai`);
    }
    console.log("ok: 6. served: OFF → openai (= the OpenAI account's bytes); ON → openai_live for the #671 account only");
  });

  assert.deepEqual(netAttempts, [], "no network attempt");
  if (failed.length) {
    console.error(`FAILED sections: ${failed.join(", ")}`);
    process.exit(1);
  }
  console.log("ALL VOICE-ENGINE-OPENAI-LIVE-GATE TESTS PASSED");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
