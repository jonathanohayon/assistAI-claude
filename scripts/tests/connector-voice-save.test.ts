// The « Voix et style » save, without a database:
//   1. THE shared tenant edit (lib/voice/voice-edit.ts) ⇔ the microphone
//      test's validator: for a table of saved voices × profiles × engines,
//      the core accepts exactly what applyTestProfile accepts, with the same
//      stored bytes (applyTestProfile is copied below as the reference);
//   2. the viewer / opened rule: an admin edits warmth / emotion « en test »
//      on every engine; a tenant only where opened; a hidden stored stop is
//      kept byte-for-byte when a tenant edits another control;
//   3. the handler's contract with fake deps: every code (400 invalid_body
//      incl. > 4 KB and unknown / missing keys, 400 invalid_profile, 401,
//      404 empty, 409 { error, view } = a fresh GET, 429 + Retry-After,
//      503 on an injected throw), NOTHING written on any non-200; a vox
//      account only; the tenant never sends `opened`;
//   4. the limiter policy at FIXED instants (30 saves / 10 min per account).
// Run with:  npx tsx scripts/tests/connector-voice-save.test.ts

import assert from "node:assert/strict";

import type { VoiceV2 } from "tamara-voice";
import type { OpenedStyles, StyleViewer } from "tamara-voice/ui-core/voice-style";

import { decideRateLimit } from "../../lib/rate-limit-db-core";
import type { RealtimeProvider } from "../../lib/realtime-provider";
import { parseVoice, DEFAULT_VOICE, type Voice } from "../../lib/voice/contract";
import {
  CONNECTOR_VOICE_MAX_BODY_BYTES,
  SAVE_LIMIT,
  getConnectorVoice,
  saveConnectorVoice,
  voxConnectorVoice,
  type ConnectorVoiceDeps,
  type VoxConnectorVoiceDeps,
} from "../../lib/voice/connector-voice-save";
import { engineTagFor, NULL_VOICE_CONFIG_IF_MATCH, voiceConfigIfMatch, type ConnectorVoiceView } from "../../lib/voice/connector-voice-view";
import { engineVoices } from "../../lib/voice/catalogue";
import { applyConnectorVoiceEdit, resolveProfileVoice } from "../../lib/voice/voice-edit";

globalThis.fetch = (async () => {
  throw new Error("test: no network");
}) as typeof fetch;

// ── The reference: applyTestProfile, copied VERBATIM (but its name and the
// dynamic imports' paths) from the microphone test's branch
// (origin/fe/vox-mic-session lib/live-test/voice-test-profile.ts:89, 07/12).
// When the mic PR lands it imports lib/voice/voice-edit.ts instead, and this
// copy keeps proving the two never drifted.
type AppliedTestProfile = { v2: VoiceV2; v1: Voice; tenantKeys: Record<string, unknown> };
const voiceModule = () => import("tamara-voice");
const uiCoreModule = () => import("tamara-voice/ui-core/voice-style");
// ONE documented divergence (#598, VP 08/12): when the saved voice is pinned
// to an engine the call is NOT served on (the language fallback) and the edit
// keeps that pin, the controls are those of the SERVED engine (`servedEngine`),
// as the view shows them. The verbatim copy takes it as an extra argument,
// passed ONLY in that case (fallbackDivergence below).
async function referenceApplyTestProfile(saved: unknown, profile: unknown, accountEngine: RealtimeProvider, servedEngine?: RealtimeProvider): Promise<AppliedTestProfile | null> {
  if (!profile || typeof profile !== "object" || Array.isArray(profile)) return null;
  const { applyTenantVoiceEdit, toVoiceV1, TENANT_VOICE_KEYS } = await voiceModule();
  const { styleControls } = await uiCoreModule();
  // The edit's engine: the one the result names, "auto" = the account's.
  const draft = applyTenantVoiceEdit(saved, profile);
  if (!draft.ok) return null;
  const engine: RealtimeProvider = servedEngine ?? (draft.value.engine === "auto" ? accountEngine : draft.value.engine === "openai_live" ? "openai" : draft.value.engine);
  const visibleControls = styleControls(engine, "tenant").map((c) => c.key);
  const r = applyTenantVoiceEdit(saved, profile, { visibleControls });
  if (!r.ok) return null;
  const v1 = parseVoice(toVoiceV1(r.value));
  if (!v1.ok) return null;
  const tenantKeys: Record<string, unknown> = {};
  const p = profile as Record<string, unknown>;
  for (const k of TENANT_VOICE_KEYS) {
    if (k in p && p[k] !== undefined) tenantKeys[k] = JSON.parse(JSON.stringify(p[k]));
  }
  return { v2: r.value, v1: v1.value, tenantKeys };
}

const ENGINES: RealtimeProvider[] = ["openai", "gemini", "xai"];

/** The documented divergence: a pin the edit keeps, the call served on another engine. */
async function fallbackDivergence(saved: unknown, profile: unknown, served: RealtimeProvider): Promise<boolean> {
  if (!profile || typeof profile !== "object" || Array.isArray(profile)) return false;
  const { applyTenantVoiceEdit, parseVoiceV2 } = await voiceModule();
  const before = parseVoiceV2(saved);
  const draft = applyTenantVoiceEdit(saved, profile);
  if (!before.ok || !draft.ok) return false;
  return draft.value.engine !== "auto" && draft.value.engine === before.value.engine && draft.value.engine !== served;
}
const UID = "00000000-0000-4000-8000-00000000a001";
const CID = "00000000-0000-4000-8000-00000000c001";

async function main() {
  const { applyTenantVoiceEdit, DEFAULT_VOICE_V2 } = await import("tamara-voice");
  const v2 = (patch: Record<string, unknown>) => {
    const r = applyTenantVoiceEdit(DEFAULT_VOICE_V2, {});
    assert.ok(r.ok);
    return { ...r.value, ...patch };
  };

  // ── 1. The core ⇔ the microphone validator (tenant, nothing opened) ─────
  const SAVED: Array<[string, unknown]> = [
    ["v1 default", DEFAULT_VOICE],
    ["v1 dynamic preset + fast pace", { ...DEFAULT_VOICE, style: "dynamic", pace: "fast" }],
    ["v1 calm preset", { ...DEFAULT_VOICE, style: "calm" }],
    ["v1 pinned gemini", { ...DEFAULT_VOICE, engine: "gemini" }],
    ["v1 admin speakingStyle", { ...DEFAULT_VOICE, advanced: { ...DEFAULT_VOICE.advanced, speakingStyle: "Mock admin style." } }],
    ["v2 warmth + emotion stops", v2({ style: { warmth: 3, emotion: 1 } })],
    ["v2 speed stop + he", v2({ style: { speed: 4 }, language: { preferred: "he" } })],
    ["v2 pinned xai", v2({ engine: "xai" })],
    ["unreadable", { mock: true }],
  ];
  const PROFILES: unknown[] = [
    {},
    { style: { speed: 3 } },
    { style: { speed: 2 } },
    { style: { warmth: 3 } },
    { style: { emotion: 1 } },
    { style: { speed: 0, warmth: 4 } },
    { voiceId: "cedar" },
    { voiceId: "mock-not-a-voice" },
    { language: { preferred: "he" } },
    { language: { preferred: "en" }, style: { speed: 1 } },
    { language: { preferred: "xx" } },
    { engine: "gemini" },
    { engine: "gemini", style: { speed: 3 } },
    { engine: "auto" },
    { model: null },
    { model: "mock-model" },
    { patience: 2 },
    { sampleStyle: "calm" },
    { advanced: { speakingStyle: "free text" } },
    { language: { adapt: true } },
    { mock: 1 },
    { style: { speed: 9 } },
    { style: { speed: "3" } },
    { voiceId: 7 },
    null,
    [],
    "style",
  ];
  // The core = the voice-choice resolution (the connector PATCH's, below) +
  // the microphone validator. Without a voiceId the resolution is the
  // identity, so the core IS the validator; with one, the validator runs on
  // the resolved (saved, profile).
  let n = 0;
  let accepted = 0;
  let direct = 0;
  let divergent = 0;
  for (const [label, saved] of SAVED)
    for (const profile of [...PROFILES, { voiceId: "voice-102" }, { voiceId: "voice-302" }, { voiceId: "voice-206", style: { speed: 3 } }, { voiceId: "voice-999" }])
      for (const engine of ENGINES) {
        const what = `${label} × ${JSON.stringify(profile)} × ${engine}`;
        const p = profile && typeof profile === "object" && !Array.isArray(profile) ? (profile as Record<string, unknown>) : null;
        const resolved = p ? await resolveProfileVoice(saved, p, engine, "tenant") : null;
        const diverges = resolved ? await fallbackDivergence(resolved.saved, resolved.profile, engine) : false;
        if (diverges) divergent++;
        const ref = resolved ? await referenceApplyTestProfile(resolved.saved, resolved.profile, engine, diverges ? engine : undefined) : null;
        const core = await applyConnectorVoiceEdit(saved, profile, engine, "tenant", {});
        assert.equal(core.ok, ref !== null, `${what}: accept ⇔ the microphone test accepts (after the resolution)`);
        if (p && !("voiceId" in p)) {
          assert.equal(resolved?.saved, saved, `${what}: no voiceId → no resolution`);
          const plain = await referenceApplyTestProfile(saved, profile, engine, diverges ? engine : undefined);
          assert.equal(core.ok, plain !== null, `${what}: no voiceId → exactly the microphone validator`);
          if (core.ok && plain) assert.equal(JSON.stringify(core.value.v2), JSON.stringify(plain.v2), `${what}: no voiceId → the same bytes`);
          direct++;
        }
        if (core.ok && ref) {
          assert.equal(JSON.stringify(core.value.v2), JSON.stringify(ref.v2), `${what}: the same stored bytes`);
          assert.deepEqual(core.value.v1, ref.v1, `${what}: the same v1 reading`);
          assert.deepEqual(core.value.tenantKeys, { ...ref.tenantKeys, ...(p && "voiceId" in p ? { voiceId: p.voiceId } : {}) }, `${what}: the tenant keys as sent`);
          accepted++;
        }
        n++;
      }
  assert.ok(accepted > 50 && accepted < n && direct > 300, `both accepts and refusals are covered (${accepted}/${n}, ${direct} without a voiceId)`);
  assert.ok(divergent > 0 && divergent < n / 4, `the documented divergence is exercised, and only it (${divergent}/${n})`);
  // Today's microphone validator does NOT resolve our catalogue ids (it refuses
  // them); the core does: once the mic imports the core, both accept them.
  for (const engine of ENGINES) {
    const offered = engineVoices(engine).find((v) => v.available && v.engine === engine && v.name !== "marin")!.id;
    if (engine !== "openai") assert.equal(await referenceApplyTestProfile(DEFAULT_VOICE, { voiceId: offered }, engine), null, `${engine}: the mic today refuses a catalogue id`);
    assert.ok((await applyConnectorVoiceEdit(DEFAULT_VOICE, { voiceId: offered }, engine, "tenant", {})).ok, `${engine}: the core accepts it`);
  }
  console.log(`ok: 1. the save's core ⇔ the microphone validator, ${n} cases (${accepted} accepted, ${direct} without a voiceId: byte-identical)`);

  // ── 1b. A chosen voice is stored as the connector PATCH stores it ───────
  {
    const { connectorVoiceToStore } = await import("../../lib/connectors/write");
    const { toVoiceV1 } = await import("tamara-voice");
    const { VOICE_CATALOGUE, voiceSpeakableLive } = await import("../../lib/voice/catalogue");
    const { tenantVoiceChoice } = await import("../../lib/voice/choice");
    // Every catalogue id + OpenAI names × 3 engines × 3 bases: an OFFERED voice
    // (the picker's options for that engine) is stored as the connector PATCH
    // stores it; any other is refused (VP 07/12: only what the call can speak).
    const ids = [...VOICE_CATALOGUE.map((v) => v.id), "marin", "cedar", "ash"];
    let m = 0;
    let refusedN = 0;
    for (const base of [DEFAULT_VOICE, { ...DEFAULT_VOICE, voiceId: "cedar" }, { ...DEFAULT_VOICE, advanced: { ...DEFAULT_VOICE.advanced, voiceOverrides: { gemini: "Puck" } } }])
      for (const engine of ENGINES) {
        const offeredIds = new Set(tenantVoiceChoice(base, engine).options.map((o) => o.id));
        for (const voiceId of ids) {
          const mine = await applyConnectorVoiceEdit(base, { voiceId }, engine, "tenant", {});
          assert.equal(voiceSpeakableLive(voiceId, engine), offeredIds.has(voiceId), `${engine} ${voiceId}: ONE predicate = the picker's list`);
          if (!offeredIds.has(voiceId)) {
            assert.equal(mine.ok, false, `${engine} ${voiceId}: not offered → refused`);
            refusedN++;
            continue;
          }
          const theirs = connectorVoiceToStore(base, { voiceId }, false, undefined, engine);
          assert.ok(mine.ok, `${engine} ${voiceId}: offered → accepted`);
          const read = parseVoice(toVoiceV1(mine.value.v2));
          assert.ok(read.ok);
          assert.equal(JSON.stringify(read.value), JSON.stringify(theirs), `${engine} ${voiceId}: byte-for-byte the connector PATCH's voice`);
          m++;
        }
      }
    assert.ok(m > 100 && refusedN > 100, `${m} offered accepted, ${refusedN} not offered refused`);
    for (const engine of ENGINES) {
      for (const bad of ["voice-999", "voice-0", "Puck", "mock-voice"]) {
        assert.equal((await applyConnectorVoiceEdit(DEFAULT_VOICE, { voiceId: bad }, engine, "tenant", {})).ok, false, `${engine} ${bad}: refused`);
      }
    }
    console.log(`ok: 1b. every voice the screen offers is accepted (${m}, the connector PATCH's bytes); every voice it does not offer is refused (${refusedN})`);
  }

  // ── 2. viewer / opened ──────────────────────────────────────────────────
  for (const engine of ENGINES) {
    for (const key of ["warmth", "emotion"] as const) {
      const profile = { style: { [key]: 4 } };
      const admin = await applyConnectorVoiceEdit(DEFAULT_VOICE, profile, engine, "admin", {});
      assert.ok(admin.ok, `${engine} ${key}: an admin saves it « en test »`);
      assert.equal(admin.value.v2.style?.[key], 4);
      assert.equal((await applyConnectorVoiceEdit(DEFAULT_VOICE, profile, engine, "tenant", {})).ok, false, `${engine} ${key}: a tenant refused while closed`);
      const other = key === "warmth" ? "emotion" : "warmth";
      assert.equal(
        (await applyConnectorVoiceEdit(DEFAULT_VOICE, profile, engine, "tenant", { [engine]: [other] } as OpenedStyles)).ok,
        false,
        `${engine} ${key}: opening the OTHER key does not open it`,
      );
      const otherEngine = ENGINES.find((e) => e !== engine)!;
      assert.equal(
        (await applyConnectorVoiceEdit(DEFAULT_VOICE, profile, engine, "tenant", { [otherEngine]: [key] } as OpenedStyles)).ok,
        false,
        `${engine} ${key}: opening it on ANOTHER engine does not open it`,
      );
      const opened = await applyConnectorVoiceEdit(DEFAULT_VOICE, profile, engine, "tenant", { [engine]: [key] } as OpenedStyles);
      assert.ok(opened.ok, `${engine} ${key}: a tenant accepted once opened on that engine × key`);
      assert.equal(JSON.stringify(opened.value.v2), JSON.stringify(admin.value.v2), `${engine} ${key}: the same voice as the admin's`);
    }
  }
  // An unknown viewer never edits.
  assert.equal((await applyConnectorVoiceEdit(DEFAULT_VOICE, {}, "openai", "mock" as StyleViewer, {})).ok, false);
  // CLOSE: a stored warmth stop (an admin's) is kept byte-for-byte when a tenant edits another control.
  const withWarmth = await applyConnectorVoiceEdit(DEFAULT_VOICE, { style: { warmth: 4 } }, "openai", "admin", {});
  assert.ok(withWarmth.ok);
  const speedEdit = await applyConnectorVoiceEdit(withWarmth.value.v2, { style: { speed: 3 } }, "openai", "tenant", {});
  assert.ok(speedEdit.ok, "a tenant edits the speed (warmth hidden)");
  assert.equal(speedEdit.value.v2.style?.warmth, withWarmth.value.v2.style?.warmth, "the hidden warmth stop kept");
  assert.equal(speedEdit.value.v2.style?.emotion, withWarmth.value.v2.style?.emotion, "the hidden emotion kept as stored");
  // The tenant sending the hidden stop's CURRENT value is accepted (unchanged); another value refused.
  assert.equal((await applyConnectorVoiceEdit(withWarmth.value.v2, { style: { warmth: 1 } }, "openai", "tenant", {})).ok, false, "a hidden stop: another value refused");
  // THE rule: an unedited control stays ABSENT.
  const only = await applyConnectorVoiceEdit(DEFAULT_VOICE, { style: { speed: 3 } }, "openai", "tenant", {});
  assert.ok(only.ok);
  assert.deepEqual(only.value.v2.style, { speed: 3 }, "only the edited control is stored");
  const voiceOnly = await applyConnectorVoiceEdit(DEFAULT_VOICE, { voiceId: "voice-102" }, "openai", "tenant", {});
  assert.ok(voiceOnly.ok);
  assert.equal(voiceOnly.value.v2.style, undefined, "a voice-only save stores no style stop");
  // Voice v2 (tamara-voice 0.6.0): the speed is honoured on every engine (Grok natively, Gemini by a pacing
  // sentence), so an "auto" voice on xai / gemini edits it like on openai: the same stored stop.
  for (const e of ["xai", "gemini"] as const) {
    const t = await applyConnectorVoiceEdit(DEFAULT_VOICE, { style: { speed: 3 } }, e, "tenant", {});
    assert.ok(t.ok, `auto on ${e}: the speed is editable`);
    assert.deepEqual(t.value.v2.style, only.value.v2.style, `auto on ${e}: the same stop as on openai`);
  }
  // Presence control: a hidden setting (warmth, closed) is still refused to a tenant on xai.
  assert.equal((await applyConnectorVoiceEdit(DEFAULT_VOICE, { style: { warmth: 3 } }, "xai", "tenant", {})).ok, false, "a closed key on xai: refused");
  console.log("ok: 2. viewer / opened per engine × key; hidden stops kept; unedited controls absent");

  // ── 3. The handler with fake deps ───────────────────────────────────────
  type Row = { voiceConfig: unknown; deleted?: boolean; enabled: boolean };
  // The account's voice names the account's engine (as the receptionist's does).
  const accountVoice: unknown = { ...DEFAULT_VOICE, engine: "openai", advanced: { ...DEFAULT_VOICE.advanced, model: "gpt-realtime" } };
  const state = {
    rows: new Map<string, Row>(),
    engine: "openai" as RealtimeProvider | null,
    model: "mock-model-1",
    writes: 0,
    consumed: 0,
    limited: null as null | number,
    throwAt: null as null | "connector" | "view" | "write" | "consume",
    site: "vox" as string | null,
    session: UID as string | null,
    openedReads: 0,
    errors: 0,
    viewers: [] as StyleViewer[],
  };
  const key = (u: string, c: string) => `${u}/${c}`;
  const fakeView = (userId: string, connectorId: string, viewer: StyleViewer, opened: OpenedStyles): ConnectorVoiceView | null => {
    state.viewers.push(viewer);
    void opened;
    const row = state.rows.get(key(userId, connectorId));
    if (!row || row.deleted) return null;
    const ifMatch = row.voiceConfig == null ? NULL_VOICE_CONFIG_IF_MATCH : voiceConfigIfMatch(row.voiceConfig);
    // The fake view names the viewer / opened it was given (the real one is DB-tested).
    return { profile: null, engine: state.engine, model: state.engine ? state.model : null, ifMatch, display: { controls: [], languages: [] } };
  };
  const deps: VoxConnectorVoiceDeps = {
    session: async () => (state.session ? { userId: state.session } : null),
    accountSite: async () => state.site,
    connector: async (u, c) => {
      if (state.throwAt === "connector") throw new Error("mock db down");
      const row = state.rows.get(key(u, c));
      return row && !row.deleted ? { voiceConfig: row.voiceConfig } : null;
    },
    view: async (u, c, viewer, opened) => {
      if (state.throwAt === "view") throw new Error("mock db down");
      return fakeView(u, c, viewer, opened);
    },
    accountVoice: async () => accountVoice,
    opened: async () => {
      state.openedReads++;
      return {};
    },
    consume: async () => {
      if (state.throwAt === "consume") throw new Error("mock limiter down");
      state.consumed++;
      return state.limited === null ? { ok: true } : { ok: false, scope: "account", retryAfterSec: state.limited };
    },
    write: async (u, c, expected, next) => {
      if (state.throwAt === "write") throw new Error("mock db down");
      const row = state.rows.get(key(u, c));
      if (!row || row.deleted || JSON.stringify(row.voiceConfig ?? null) !== JSON.stringify(expected ?? null)) return false;
      row.voiceConfig = JSON.parse(JSON.stringify(next));
      state.writes++;
      return true;
    },
    logError: async () => {
      state.errors++;
    },
  };
  const reset = (voiceConfig: unknown = null) => {
    state.rows = new Map([[key(UID, CID), { voiceConfig, enabled: true }]]);
    Object.assign(state, { engine: "openai", model: "mock-model-1", writes: 0, consumed: 0, limited: null, throwAt: null, site: "vox", session: UID, openedReads: 0, errors: 0, viewers: [] });
  };
  const req = (body: unknown, raw?: string) =>
    new Request("http://localhost/api/vox/connectors/x/voice", { method: "PATCH", body: raw ?? JSON.stringify(body), headers: { "content-type": "application/json" } });
  const patch = (body: unknown, raw?: string) => voxConnectorVoice(req(body, raw), "PATCH", CID, deps);
  const get = () => voxConnectorVoice(new Request("http://localhost/x"), "GET", CID, deps);
  const stored = () => JSON.stringify(state.rows.get(key(UID, CID))!.voiceConfig);
  const TAG = engineTagFor("openai", "mock-model-1");
  const ok = (profile: unknown = { style: { speed: 3 } }) => ({ profile, engineTag: TAG, ifMatch: NULL_VOICE_CONFIG_IF_MATCH });

  // 200: the first save creates the agent's own whole voice = the account's + the edit.
  reset();
  let res = await patch(ok());
  assert.equal(res.status, 200);
  const saved1 = state.rows.get(key(UID, CID))!.voiceConfig as VoiceV2;
  assert.equal(saved1.version, 2);
  assert.deepEqual(saved1.style, { speed: 3 });
  assert.equal(saved1.voiceId, DEFAULT_VOICE.voiceId, "the account's voice kept");
  assert.equal(saved1.engine, "auto", "the agent keeps FOLLOWING the account's engine (never pinned by a tenant save)");
  assert.equal(saved1.advanced.model, null, "... and the account's model");
  const body200 = (await res.json()) as { ifMatch: string };
  assert.equal(body200.ifMatch, voiceConfigIfMatch(saved1), "200 = the saved state's view");
  assert.equal(state.writes, 1);
  assert.equal(state.openedReads, 1, "the opened styles read ONCE on the server");
  assert.deepEqual([...new Set(state.viewers)], ["tenant"], "the vox route is the tenant viewer");

  // #666: the browser sends the voice's SLUG; the route maps it to our id. The same bytes as the id (an old tab's,
  // still taken for one release); an unknown slug is refused like an unknown id (400 invalid_profile), nothing written.
  {
    reset();
    assert.equal((await patch(ok({ voiceId: "noam" }))).status, 200, "a slug is saved");
    const bySlug = stored();
    reset();
    assert.equal((await patch(ok({ voiceId: "voice-102" }))).status, 200, "the old id is still saved (one release)");
    assert.equal(stored(), bySlug, "slug and id: byte-identical stored voice");
    assert.ok(!bySlug.includes('"noam"'), "the slug itself is never stored");
    reset();
    const unknown = await patch(ok({ voiceId: "nobody" }));
    assert.equal(unknown.status, 400);
    assert.equal(((await unknown.json()) as { error: string }).error, "invalid_profile", "an unknown slug: 400, as an unknown id");
    assert.equal(state.writes, 0, "nothing written");
    reset();
  }

  // Nothing written on any refusal: one helper.
  const refused = async (label: string, r: Response, status: number, error: string | null) => {
    assert.equal(r.status, status, `${label}: status`);
    if (error === null) assert.equal(await r.text(), "", `${label}: empty body`);
    else assert.equal(((await r.json()) as { error: string }).error, error, `${label}: code`);
    assert.equal(state.writes, 0, `${label}: nothing written`);
  };
  // 400 invalid_body
  for (const [label, raw] of [
    ["not JSON", "{nope"],
    ["an array", "[]"],
    ["missing ifMatch", JSON.stringify({ profile: {}, engineTag: TAG })],
    ["the old `engine` key", JSON.stringify({ profile: {}, engine: "openai", ifMatch: NULL_VOICE_CONFIG_IF_MATCH })],
    ["profile.engine", JSON.stringify(ok({ engine: "auto" }))],
    ["profile.model", JSON.stringify(ok({ model: null }))],
    ["an unknown key", JSON.stringify({ ...ok(), opened: { openai: ["warmth"] } })],
    ["profile not an object", JSON.stringify({ ...ok(), profile: "x" })],
    ["profile an array", JSON.stringify({ ...ok(), profile: [] })],
    ["engineTag not a string", JSON.stringify({ ...ok(), engineTag: 1 })],
    ["ifMatch not a string", JSON.stringify({ ...ok(), ifMatch: null })],
    ["over 4 KB", JSON.stringify({ ...ok({ voiceId: "x".repeat(CONNECTOR_VOICE_MAX_BODY_BYTES) }) })],
  ] as const) {
    reset();
    await refused(`invalid_body: ${label}`, await patch(null, raw), 400, "invalid_body");
    assert.equal(state.consumed, 0, `${label}: not counted`);
  }
  // Exactly 4 KB of JSON passes the size check.
  reset();
  const pad = JSON.stringify(ok({ voiceId: "" }));
  const exact = JSON.stringify(ok({ voiceId: "x".repeat(CONNECTOR_VOICE_MAX_BODY_BYTES - pad.length) }));
  assert.equal(Buffer.byteLength(exact), CONNECTOR_VOICE_MAX_BODY_BYTES);
  await refused("4 KB exactly: past the size check (an unknown voice)", await patch(null, exact), 400, "invalid_profile");
  // The tenant never sends `opened`: an `opened` inside the profile is refused too.
  reset();
  await refused("opened in the profile", await patch(ok({ opened: { openai: ["warmth"] } })), 400, "invalid_profile");
  // 400 invalid_profile: a hidden control (warmth closed for a tenant), an admin key.
  reset();
  await refused("tenant warmth while closed", await patch(ok({ style: { warmth: 4 } })), 400, "invalid_profile");
  reset();
  // patience is an owner key since the vox more settings (VP 17/12); an engine (admin) key stays refused.
  await refused("an admin key", await patch(ok({ advanced: { fillers: false } })), 400, "invalid_profile");
  // 401 / 404 site / 404 not the tenant's / deleted
  reset();
  state.session = null;
  await refused("no session", await patch(ok()), 401, "Unauthorized");
  assert.equal((await get()).status, 401);
  reset();
  state.site = "reception";
  await refused("a reception account", await patch(ok()), 404, null);
  assert.equal((await get()).status, 404);
  reset();
  state.session = "00000000-0000-4000-8000-00000000a002";
  await refused("another account's agent", await patch(ok()), 404, null);
  reset();
  state.rows.get(key(UID, CID))!.deleted = true;
  await refused("deleted", await patch(ok()), 404, null);
  assert.equal((await get()).status, 404);
  reset();
  await refused("not a uuid", await voxConnectorVoice(req(ok()), "PATCH", "legacy", deps), 404, null);
  // A switched-OFF agent saves (VP 07/12).
  reset();
  state.rows.get(key(UID, CID))!.enabled = false;
  assert.equal((await patch(ok())).status, 200, "an off agent: 200");
  assert.equal(state.writes, 1);
  // 409 { error, view } = a fresh GET, nothing written.
  const conflict = async (label: string, r: Response, error: string) => {
    assert.equal(r.status, 409, `${label}: 409`);
    const b = (await r.json()) as { error: string; view: unknown };
    assert.equal(b.error, error, `${label}: code`);
    assert.deepEqual(b.view, await (await get()).json(), `${label}: view = a fresh GET`);
    assert.equal(state.writes, 0, `${label}: nothing written`);
  };
  reset();
  await conflict("engine changed", await patch({ ...ok(), engineTag: engineTagFor("gemini", "mock-model-1") }), "engine_changed");
  reset();
  state.model = "mock-model-2";
  await conflict("the engine's MODEL changed (an admin)", await patch(ok()), "engine_changed");
  reset();
  state.engine = null;
  await conflict("engine unresolved", await patch(ok()), "engine_unresolved");
  reset();
  await conflict("stale ifMatch", await patch({ ...ok(), ifMatch: "0000000000000000" }), "stale");
  // Two tabs: both read the NULL constant; the first saves, the second is stale.
  reset();
  assert.equal((await patch(ok({ style: { speed: 1 } }))).status, 200, "tab 1 saves");
  const afterTab1 = stored();
  state.writes = 0;
  await conflict("tab 2", await patch(ok({ style: { speed: 4 } })), "stale");
  assert.equal(stored(), afterTab1, "tab 1's voice stands");
  // A race lost at the compare-and-set (the row changed between the read and the write) → stale.
  reset();
  const realWrite = deps.write;
  deps.write = async (u, c, expected, next) => {
    state.rows.get(key(u, c))!.voiceConfig = { ...DEFAULT_VOICE, voiceId: "cedar" };
    return realWrite(u, c, expected, next);
  };
  await conflict("race at the write", await patch(ok()), "stale");
  deps.write = realWrite;
  // A stored own voice that cannot be read (garbage, a future version): 409 unreadable, never overwritten.
  for (const [label, bad] of [
    ["garbage", { mock: true }],
    ["a future version", { ...DEFAULT_VOICE, version: 3 }],
    ["a v2 failing its contract", { version: 2, voiceId: "marin", mock: 1 }],
  ] as const) {
    reset(bad);
    const before409 = stored();
    await conflict(`unreadable: ${label}`, await patch({ ...ok(), ifMatch: voiceConfigIfMatch(bad) }), "unreadable");
    assert.equal(stored(), before409, `${label}: the row untouched`);
  }
  // 429 + Retry-After, nothing written.
  reset();
  state.limited = 42;
  res = await patch(ok());
  assert.equal(res.headers.get("Retry-After"), "42");
  await refused("rate limited", res, 429, "rate_limited");
  // 503 on an injected throw, at each I/O, nothing written.
  for (const at of ["connector", "consume", "view", "write"] as const) {
    reset();
    state.throwAt = at;
    await refused(`throw at ${at}`, await patch(ok()), 503, "unavailable");
    assert.equal(state.errors, 1, `${at}: logged`);
  }
  reset();
  state.throwAt = "view";
  assert.equal((await get()).status, 503, "GET: 503 when the read throws");
  // The admin entry: viewer "admin" (an admin saves warmth « en test »), same contract.
  reset();
  const adminRes = await saveConnectorVoice(req(ok({ style: { warmth: 4 } })), { userId: UID, connectorId: CID, viewer: "admin" }, deps as ConnectorVoiceDeps);
  assert.equal(adminRes.status, 200, "admin: warmth « en test » saved");
  assert.equal((state.rows.get(key(UID, CID))!.voiceConfig as VoiceV2).style?.warmth, 4);
  reset();
  const adminGet = await getConnectorVoice({ userId: UID, connectorId: CID, viewer: "admin" }, deps);
  assert.equal(adminGet.status, 200);
  assert.deepEqual([...new Set(state.viewers)], ["admin"], "the admin route is the admin viewer");
  console.log("ok: 3. the handler: every code, 409 with a fresh view, nothing written on a refusal");

  // Every body the browser got here went through #583's toBrowserView: no engine / model keys.
  reset();
  await patch(ok());
  const browser = (await (await get()).json()) as Record<string, unknown>;
  assert.equal("engine" in browser || "model" in browser, false, "the browser's view: no engine, no model");
  assert.equal(browser.engineTag, TAG, "the opaque tag instead");

  // ── 4. The limiter policy at fixed instants ─────────────────────────────
  const T0 = Date.UTC(2026, 11, 7, 10, 0, 0);
  let ledger: Record<string, number[]> = {};
  for (let i = 0; i < SAVE_LIMIT.perAccount; i++) {
    const { result, next } = decideRateLimit(ledger, UID, T0 + i * 1000, SAVE_LIMIT);
    assert.ok(result.ok, `save ${i + 1} allowed`);
    ledger = next;
  }
  const over = decideRateLimit(ledger, UID, T0 + 60_000, SAVE_LIMIT);
  assert.deepEqual(over.result, { ok: false, scope: "account", retryAfterSec: (SAVE_LIMIT.windowMs - 60_000) / 1000 }, "the 31st within 10 min refused, retry when the first leaves");
  assert.ok(decideRateLimit(ledger, "00000000-0000-4000-8000-00000000a002", T0 + 60_000, SAVE_LIMIT).result.ok, "another account unaffected");
  assert.ok(decideRateLimit(ledger, UID, T0 + SAVE_LIMIT.windowMs, SAVE_LIMIT).result.ok, "the first leaves the window: allowed again");
  assert.equal(SAVE_LIMIT.perAccount, 30);
  assert.equal(SAVE_LIMIT.windowMs, 10 * 60_000);
  console.log("ok: 4. the save limit (30 / 10 min per account) at fixed instants");

  // ── 5. The route tables ─────────────────────────────────────────────────
  const { ALLOW_LISTED, GATED } = await import("../../lib/api/write-route-table");
  assert.deepEqual(
    GATED.filter((r) => r.path === "/api/vox/connectors/[id]/voice").map((r) => [r.methods, r.gate]),
    [[["PATCH"], "verifiedWriteGate"]],
    "the vox save is behind the verified gate (verified-gate-routes.test.ts drives it: unverified → 403, nothing read)",
  );
  assert.deepEqual(
    ALLOW_LISTED.filter((r) => r.path === "/api/admin/users/[userId]/connectors/[id]/voice").map((r) => r.methods),
    [["PATCH"]],
    "the admin save is role-gated (requireAdmin)",
  );
  console.log("ok: 5. the write-route table names both routes");

  // ── 6. ONE engine per edit: the save and the microphone test (#598) ─────
  // The same view + profile → the same engine, through the save handler (its
  // tag check) and the microphone's testVoiceEdit (the engine it hands the
  // core), the fallback cases included. Expected engines written out by hand.
  {
    const { engineForEdit } = await import("../../lib/voice/voice-edit");
    const { testVoiceEdit } = await import("../../lib/live-test/voice-test-profile");
    type V = Pick<ConnectorVoiceView, "engine" | "model" | "served">;
    const MODEL: Record<RealtimeProvider, string> = { openai: "gpt-realtime-2", gemini: "gemini-3.8-live", xai: "grok-voice-3.0" };
    const at = (e: RealtimeProvider) => ({ engine: e, model: MODEL[e] });
    // As the view builds it: the call-start languages + "auto" only (es / ar / ru resolve to "auto").
    const all = (fr: RealtimeProvider, en: RealtimeProvider, he: RealtimeProvider, auto: RealtimeProvider) => ({ fr: at(fr), en: at(en), he: at(he), auto: at(auto) });
    const PROFILES: Array<[string, unknown]> = [
      ["no key", {}],
      ["style", { style: { speed: 3 } }],
      ["voice", { voiceId: "voice-102" }],
      ["fr", { language: { preferred: "fr" } }],
      ["en", { language: { preferred: "en" } }],
      ["he", { language: { preferred: "he" }, voiceId: "voice-102" }],
      ["es (not a start language)", { language: { preferred: "es" } }],
      ["auto", { language: { preferred: "auto" } }],
      ["xx (outside the list)", { language: { preferred: "xx" } }],
      ["language without preferred", { language: {} }],
    ];
    // Per view: [its label, the view, the expected engine per profile, in PROFILES order].
    const ROWS: Array<[string, V, RealtimeProvider[]]> = [
      ["OpenAI, every language", { ...at("openai"), served: all("openai", "openai", "openai", "openai") }, Array(10).fill("openai")],
      ["Grok account in fr (he → OpenAI)", { ...at("xai"), served: all("xai", "xai", "openai", "xai") },
        ["xai", "xai", "xai", "xai", "xai", "openai", "xai", "xai", "xai", "xai"]],
      ["Hebrew agent pinned to Grok (served on OpenAI)", { ...at("openai"), served: all("xai", "xai", "openai", "xai") },
        // xx: not a call-start language → "auto" (the core then refuses the value itself).
        ["openai", "openai", "openai", "xai", "xai", "openai", "xai", "xai", "xai", "openai"]],
      ["a view without served", { ...at("gemini") }, Array(10).fill("gemini")],
    ];
    let checked = 0;
    for (const [vl, v, want] of ROWS) {
      for (const [i, [pl, profile]] of PROFILES.entries()) {
        const what = `${vl} × ${pl}`;
        const expected = want[i];
        assert.equal(engineForEdit(v, profile)?.engine, expected, `${what}: engineForEdit`);
        // The save: the tag of `expected` passes the engine check; any other engine's → 409 engine_changed.
        const saveDeps: ConnectorVoiceDeps = {
          connector: async () => ({ voiceConfig: null }),
          view: async () => ({ ...v, profile: null, ifMatch: NULL_VOICE_CONFIG_IF_MATCH, display: { controls: [], languages: [] } }),
          accountVoice: async () => DEFAULT_VOICE,
          opened: async () => ({}),
          consume: async () => ({ ok: true }),
          write: async () => false,
          logError: async () => {},
        };
        const t = { userId: UID, connectorId: CID, viewer: "tenant" as const };
        const body = (e: RealtimeProvider) => req({ profile, engineTag: engineTagFor(e, MODEL[e]), ifMatch: NULL_VOICE_CONFIG_IF_MATCH });
        const right = await saveConnectorVoice(body(expected), t, saveDeps);
        assert.notEqual(right.status === 409 ? ((await right.json()) as { error: string }).error : "", "engine_changed", `${what}: the save takes ${expected}`);
        for (const other of ENGINES.filter((e) => e !== expected)) {
          const wrong = await saveConnectorVoice(body(other), t, saveDeps);
          assert.equal(wrong.status, 409, `${what}: the save refuses ${other}'s tag`);
          assert.equal(((await wrong.json()) as { error: string }).error, "engine_changed");
        }
        // The microphone: the engine it hands the shared core.
        let micEngine: RealtimeProvider | null = null;
        await testVoiceEdit(UID, CID, null, profile, {
          view: async () => v,
          accountVoice: async () => DEFAULT_VOICE,
          opened: async () => ({}),
          edit: async (_saved, _profile, engine) => {
            micEngine = engine;
            return { ok: false, fields: [] };
          },
        });
        assert.equal(micEngine, expected, `${what}: the microphone test gets the save's engine`);
        checked++;
      }
    }
    // An unresolved view: neither tests (the save 409 engine_unresolved; the mic not testable).
    assert.equal(engineForEdit({ engine: null, model: null }, {}), null);
    assert.deepEqual(await testVoiceEdit(UID, CID, null, {}, { view: async () => ({ engine: null, model: null }), accountVoice: async () => DEFAULT_VOICE, opened: async () => ({}) }), { ok: false, reason: "not_testable" });
    console.log(`ok: 6. one engine per edit: the save and the microphone test agree on ${checked} (view, profile) pairs, the fallback cases included`);
  }

  console.log("ALL CONNECTOR-VOICE-SAVE TESTS PASSED");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
