// The tones of a vox agent (lib/voice/tones.ts, lib/voice/tones-switch.ts),
// through the REAL view, save and microphone-test edit, in memory:
//   1. the switch: unset / on / account ids, read per request;
//   2. what the screen reads = what the calls send, for every older stored form;
//   3. a save: the tone's text is served, both scales are cleared, the speed
//      stays; "default" sends nothing; null scales accepted;
//   4. a save that names neither tone nor scale keeps both; a scale edit ends the tone;
//   5. refusals: status and body; closed = an unknown key, as before the tones;
//   6. the microphone test: draft and saved tone, the signed marker;
//   7. another site never sees nor saves a tone;
//   8. "admins": the OWNING account's role decides (never the viewer) for the
//      view, the save and the microphone test up to the call config; the role is
//      read for that value only; a failed read = closed, the call served.
// No DB, no network. Mock data only.
// Run with:  npx tsx scripts/tests/voice-tones.test.ts
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { parseVoiceV2, voiceV1ToV2, type VoiceV2 } from "tamara-voice";
import type { OpenedStyles } from "tamara-voice/ui-core/voice-style";

import { defaultEngineLanguages } from "../../lib/engine-languages";
import { parseVoiceTestParam, testMarkerProfile, testVoiceEdit } from "../../lib/live-test/voice-test-profile";
import { voiceTestVoiceSafely, type VoiceTestCallDeps } from "../../lib/live-test/voice-test-call";
import { choiceEngineDeps, type ChoiceAccountRow } from "../../lib/voice/choice-load";
import { DEFAULT_VOICE, parseVoice } from "../../lib/voice/contract";
import { saveConnectorVoice, getConnectorVoice, type ConnectorVoiceDeps } from "../../lib/voice/connector-voice-save";
import { connectorVoiceViewDeps, loadConnectorVoiceView, type BrowserVoiceView } from "../../lib/voice/connector-voice-view";
import { toEngineSettings } from "../../lib/voice/engine";
import { toneOf } from "../../lib/voice/tones";
import { tonesSwitchDeps, voxOpenedTones } from "../../lib/voice/tones-switch";
import { voiceModule } from "../../lib/voice/read";

globalThis.fetch = (async () => {
  throw new Error("test: no network");
}) as typeof fetch;

const USER = "00000000-0000-4000-8000-00000000a001";
const CID = "00000000-0000-4000-8000-00000000c001";
const OPENED = ["default", "professional", "dynamic", "calm"];
const PRO = "Sound composed and businesslike: clear, courteous and to the point, with little small talk.";
const DYN = "Sound upbeat and energetic, with a lively, smiling tone and short sentences.";
const CALM = "Sound calm, soft and reassuring; leave short pauses and never rush."; // tamara-voice 0.7.1's own text

const v2 = (patch: Record<string, unknown> = {}): VoiceV2 => {
  const r = parseVoiceV2({ ...voiceV1ToV2(DEFAULT_VOICE), ...patch });
  assert.ok(r.ok, JSON.stringify(patch));
  return r.value;
};
/** What a call of this stored voice sends: the style line and the pace stop. */
const sent = (stored: VoiceV2) => {
  const v1 = parseVoice(voiceModule.toVoiceV1(stored));
  assert.ok(v1.ok);
  const p = toEngineSettings(v1.value, { defaultModel: "m", stored }).voiceProfile;
  return { style: p.speakingStyle, pace: p.pace };
};

let stored: unknown = null;
let opened: OpenedStyles = {};
const account = { userId: USER, voice: "marin", model: "gpt-realtime-2", speed: 1, realtimeProvider: null, voiceProfile: null, noiseReductionLevel: null, primaryLanguage: "fr", voiceConfig: null } as ChoiceAccountRow;
choiceEngineDeps.decide = async () => ({ decision: { apply: false, engine: "openai", model: "gpt-realtime-2", servedModel: "gpt-realtime-2", source: "default" } });
choiceEngineDeps.languages = async () => defaultEngineLanguages();
choiceEngineDeps.alert = async () => true;

const connector = async () => ({ voiceConfig: stored });
const deps: ConnectorVoiceDeps = {
  connector,
  view: (u, c, viewer, o) => loadConnectorVoiceView(u, c, viewer, { ...connectorVoiceViewDeps, account: async () => account, connector, engineLanguages: async () => defaultEngineLanguages(), opened: () => o }),
  accountVoice: async () => DEFAULT_VOICE,
  opened: async () => opened,
  consume: async () => ({ ok: true }),
  write: async (_u, _c, _e, next) => {
    stored = JSON.parse(JSON.stringify(next));
    return true;
  },
  logError: async (_u, e) => {
    throw e;
  },
};
let viewer: "tenant" | "admin" = "tenant";
const target = (site = "vox") => ({ userId: USER, connectorId: CID, viewer, site });
/** The owning account's role as the database would give it; every read counted. */
let ownerRole: string | Error = new Error("test: no role read expected");
let roleReads = 0;
tonesSwitchDeps.accountRole = async (userId) => {
  assert.equal(userId, USER, "the owning account's role");
  roleReads++;
  if (ownerRole instanceof Error) throw ownerRole;
  return ownerRole;
};
const get = async (site?: string) => (await (await getConnectorVoice(target(site), deps)).json()) as BrowserVoiceView;
const save = async (profile: unknown, site?: string) => {
  const v = await get(site);
  const res = await saveConnectorVoice(new Request("http://x", { method: "PATCH", body: JSON.stringify({ profile, engineTag: v.engineTag, ifMatch: v.ifMatch }) }), target(site), deps);
  return { status: res.status, body: (await res.json()) as BrowserVoiceView & { error?: string; fields?: string[] } };
};
const now = () => stored as VoiceV2;

async function main() {
  // 1. The switch.
  for (const [env, on] of [[undefined, false], ["", false], ["off", false], ["true", false], ["on", true], [" ON ", true], [USER, true], [`x, ${USER.toUpperCase()}`, true], [CID, false]] as const)
    assert.deepEqual(await voxOpenedTones(USER, undefined, { VOX_VOICE_TONES: env }), on ? OPENED : [], `VOX_VOICE_TONES=${env}`);
  assert.deepEqual(await voxOpenedTones("", undefined, { VOX_VOICE_TONES: "," }), [], "no id matches nothing");

  // 2. Older stored forms: the tone read is the text really sent; the speed is untouched by reading.
  const OLDER: [string, VoiceV2, string, string, string][] = [
    ["nothing", v2(), "default", "", "normal"],
    ["sampleStyle warm", v2({ sampleStyle: "warm" }), "default", "", "normal"],
    ["sampleStyle professional", v2({ sampleStyle: "professional" }), "professional", PRO, "normal"],
    ["sampleStyle dynamic (its speed)", v2({ sampleStyle: "dynamic" }), "dynamic", DYN, "fast"],
    ["sampleStyle calm (its speed)", v2({ sampleStyle: "calm" }), "calm", CALM, "slow"],
    ["sampleStyle dynamic + own speed", v2({ sampleStyle: "dynamic", style: { speed: 0 } }), "dynamic", DYN, "very_slow"],
    ["sampleStyle calm + kept pace", v2({ sampleStyle: "calm", pace: "fast" }), "calm", CALM, "fast"],
    ["presetTone professional", v2({ presetTone: "professional" }), "professional", PRO, "normal"],
    ["presetTone dynamic", v2({ presetTone: "dynamic" }), "dynamic", DYN, "normal"],
    ["presetTone calm + presetSpeed", v2({ presetTone: "calm", presetSpeed: "calm" }), "calm", CALM, "slow"],
    ["presetSpeed alone", v2({ presetSpeed: "dynamic" }), "default", "", "fast"],
  ];
  process.env.VOX_VOICE_TONES = USER;
  for (const [name, voice, tone, style, pace] of OLDER) {
    assert.equal(toneOf(voice), tone, name);
    assert.deepEqual(sent(voice), { style, pace }, `${name}: sent`);
    stored = voice;
    const v = await get();
    assert.equal(v.profile?.tone, tone, `${name}: the view`);
    assert.deepEqual(v.tones, OPENED);
    // Choosing any tone keeps the speed the calls had.
    for (const [next, text] of [["default", ""], ["professional", PRO], ["dynamic", DYN], ["calm", CALM]]) {
      stored = voice;
      const r = await save({ tone: next });
      assert.equal(r.status, 200, `${name} → ${next}`);
      assert.equal(r.body.profile?.tone, next);
      assert.deepEqual(sent(now()), { style: text, pace }, `${name} → ${next}: the text, the same speed`);
    }
  }
  // Scales of their own read "default" and are still what the call sends.
  const scales = v2({ style: { speed: 3, warmth: 4, emotion: 1 } });
  assert.equal(toneOf(scales), "default");
  assert.match(sent(scales).style, /^Sound very warm and caring/);
  assert.equal(toneOf(v2({ sampleStyle: "calm", style: { warmth: 4 } })), "default", "a preset whose text the call no longer sends");

  // 3. A tone clears both scales, hidden ones included; null scales accepted; a speed may travel.
  for (const profile of [{ tone: "default" }, { tone: "calm" }, { tone: "calm", style: { warmth: null, emotion: null } }]) {
    stored = scales;
    assert.equal((await save(profile)).status, 200);
    assert.deepEqual(now().style, { speed: 3 }, JSON.stringify(profile));
  }
  stored = scales;
  assert.equal((await save({ tone: "dynamic", style: { warmth: null, emotion: null, speed: 1 }, patience: 2 })).status, 200);
  assert.deepEqual([now().style, now().presetTone, now().patience], [{ speed: 1 }, "dynamic", 2]);
  // Back to "default": nothing of a tone is left, the bytes of a voice that never had one.
  stored = v2();
  await save({ tone: "calm" });
  await save({ tone: "default" });
  assert.equal(JSON.stringify(now()), JSON.stringify(v2()));
  // The first save of an agent without its own voice.
  stored = null;
  assert.equal((await save({ tone: "professional" })).body.profile?.tone, "professional");
  // An admin's own words stay after the tone.
  stored = v2({ advanced: { ...DEFAULT_VOICE.advanced, speakingStyle: "Mock words." } });
  await save({ tone: "dynamic" });
  assert.equal(sent(now()).style, `${DYN} Mock words.`);

  // 4. Unrelated saves; a scale edit ends the tone.
  for (const voice of [scales, v2({ presetTone: "calm" }), v2({ sampleStyle: "dynamic" })]) {
    stored = voice;
    assert.equal((await save({ patience: 5 })).status, 200);
    assert.equal(JSON.stringify(now()), JSON.stringify({ ...voice, patience: 5 }), "only patience moved");
  }
  opened = { openai: ["warmth", "emotion"] };
  stored = v2({ presetTone: "calm" });
  assert.equal((await save({ style: { warmth: 4 } })).body.profile?.tone, "default");
  assert.equal(now().presetTone, undefined);
  opened = {};

  // 5. Refusals; nothing written.
  stored = scales;
  for (const profile of [{ tone: "warm" }, { tone: "welcoming" }, { tone: "Calm" }, { tone: null }, { tone: 1 }, { tone: "calm", style: { warmth: 3 } }, { tone: "default", style: { emotion: 2 } }]) {
    const r = await save(profile);
    assert.deepEqual([r.status, r.body], [400, { error: "invalid_profile", fields: ["voice.style"] }], JSON.stringify(profile));
  }
  delete process.env.VOX_VOICE_TONES;
  assert.deepEqual(await save({ tone: "calm" }).then((r) => [r.status, r.body]), [400, { error: "invalid_profile", fields: [] }], "closed: an unknown key");
  const closed = await get();
  assert.ok(!("tones" in closed) && !("tone" in closed.profile!), "closed: neither key");
  assert.equal(JSON.stringify(stored), JSON.stringify(scales), "nothing written");

  // 6. The microphone test.
  const mic: VoiceTestCallDeps = { connector, accountVoice: deps.accountVoice, opened: deps.opened, // As production's (lib/live-test/voice-test-edit-deps.ts): a view that asks for no tone.
    view: (u, c, o) => loadConnectorVoiceView(u, c, "tenant", { ...connectorVoiceViewDeps, account: async () => account, connector, engineLanguages: async () => defaultEngineLanguages(), opened: () => o, tones: async () => [] }),
  };
  assert.deepEqual(await testVoiceEdit(USER, CID, scales, { tone: "calm" }, mic), { ok: false, reason: "invalid_profile" }, "closed");
  process.env.VOX_VOICE_TONES = "on";
  for (const [profile, text] of [[{ tone: "dynamic", style: { warmth: null } }, DYN], [{ tone: "default" }, ""], [{}, sent(scales).style]] as const) {
    const r = await testVoiceEdit(USER, CID, scales, profile, mic);
    assert.ok(r.ok);
    assert.equal(sent(r.value.v2).style, text);
    // The signed marker → the worker's query parameter → the call config's own edit.
    const marker = parseVoiceTestParam(Buffer.from(JSON.stringify({ connectorId: CID, profile: testMarkerProfile(r.value) })).toString("base64url"));
    assert.ok(marker);
    const call = await voiceTestVoiceSafely({ marker, userId: USER, routedConnectorId: CID, deps: mic });
    assert.equal(call && sent(call.v2).style, text, "the call speaks the draft");
  }
  assert.deepEqual(await testVoiceEdit(USER, CID, scales, { tone: "welcoming" }, mic), { ok: false, reason: "invalid_profile" });

  // 7. Another site.
  const other = await get("reception");
  assert.ok(!("tones" in other) && !("tone" in other.profile!));
  assert.equal((await save({ tone: "calm" }, "reception")).status, 400);
  assert.equal(roleReads, 0, "no role read for unset / on / a list of ids");

  // 8. "admins".
  const wiring = readFileSync(new URL("../../lib/live-test/voice-test-edit-deps.ts", import.meta.url), "utf8");
  assert.match(wiring, /tones: async \(\) => \[\]/, "the microphone test's view asks for no tone in production either");
  const warned: string[] = [];
  const warn = console.warn;
  console.warn = (m: string) => void warned.push(m);
  const isOpen = async () => {
    const v = await get();
    return "tones" in v && "tone" in v.profile!;
  };
  const testCall = async (profile: Record<string, unknown>, role?: string | null) => {
    const marker = parseVoiceTestParam(Buffer.from(JSON.stringify({ connectorId: CID, profile })).toString("base64url"));
    const call = await voiceTestVoiceSafely({ marker: marker!, userId: USER, routedConnectorId: CID, ownerRole: role, deps: mic });
    return call && sent(call.v2).style;
  };
  for (const value of ["admins", " Admins ", `${CID},admins`]) {
    process.env.VOX_VOICE_TONES = value;
    for (const who of ["tenant", "admin"] as const) {
      viewer = who;
      // The owner is an admin: open. An ordinary account: closed, an admin's session on it included.
      for (const [role, on] of [["admin", true], ["user", false], [new Error("mock role read failure"), false]] as const) {
        ownerRole = role;
        stored = scales;
        const label = `${value} | owner ${role} | viewer ${who}`;
        assert.equal(await isOpen(), on, label);
        const r = await save({ tone: "dynamic" });
        assert.deepEqual([r.status, r.body.fields], on ? [200, undefined] : [400, who === "tenant" ? [] : undefined], label);
        assert.equal(JSON.stringify(stored) !== JSON.stringify(scales), on, `${label}: written`);
        stored = scales;
        const draft = await testVoiceEdit(USER, CID, scales, { tone: "dynamic" }, mic);
        assert.equal(draft.ok, on, `${label}: the microphone test`);
        // The call config: the draft tone, or null = the saved voice (the call goes on).
        assert.equal(await testCall({ tone: "dynamic" }), on ? DYN : null, `${label}: the call`);
      }
    }
  }
  viewer = "tenant";
  console.warn = warn;
  assert.ok(warned.length > 0 && warned.every((m) => m === "[tones] account role read failed (Error): closed"), "a failed read is logged, without its text");
  // The call config's own role: nothing read again. No draft tone: nothing read at all.
  roleReads = 0;
  ownerRole = new Error("test: no role read expected");
  process.env.VOX_VOICE_TONES = "admins";
  stored = scales;
  assert.equal(await testCall({ tone: "dynamic" }, "admin"), DYN);
  assert.equal(await testCall({ tone: "dynamic" }, "user"), null);
  assert.equal(await testCall({}), sent(scales).style);
  assert.deepEqual(await voxOpenedTones(USER, null, { VOX_VOICE_TONES: `admins,${USER}` }), OPENED, "listed by id: no read");
  assert.equal(roleReads, 0);
  assert.deepEqual(await voxOpenedTones("not-an-id", "admin"), []);
  console.log("ok: tones, 8 groups");
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});
