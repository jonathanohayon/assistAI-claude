// M3 (the developer picks the ENGINE of an agent, vox only), the pure parts:
//   1. the switch: ONE reader, VOX_ENGINE_CHOICE, "on" only;
//   2. option / group keys are opaque (no supplier word), stable per pair;
//   3. the served display: MODEL_DISPLAY's row, else the raw id + known false
//      + the unknown-model sink; the deduped admin-only event (one per model
//      id per UTC day, a fake store, fixed instants);
//   4. DRIFT (PM): the web's served xai model == the worker's default,
//      DEFAULT_GROK_VOICE_MODEL imported from tamara-voice/catalogue;
//   5. the body: engineOption accepted only when allowed (switch on + vox);
//   6. toBrowserView: the M3 fields on vox only; reception / leads / unknown
//      drop them; a view without them is byte-identical whatever the site;
//   7. engineOptionEdit: unknown key, decision 6, decision 7, auto, explicit;
//   8. THE bundle allow-list (scripts/tenant-bundle-match.mjs): component AND
//      field path; every other place still gives words.
// Mock data only. Run with:  npx tsx scripts/tests/engine-choice.test.ts

import { LEGACY_DEFAULT_OPENAI_MODEL, latestOpenaiModel } from "../../lib/openai-latest-model";
import assert from "node:assert/strict";

import { DEFAULT_GROK_VOICE_MODEL, MODEL_DISPLAY, OFFERED_MODELS, offeredModels } from "tamara-voice/catalogue";

import { ADMIN_ENGINE_OPTIONS, REALTIME_PROVIDER_MODEL } from "../../lib/realtime-provider";
import { engineOptionEdit, readVoiceSaveBody, type VoiceSaveBody } from "../../lib/voice/connector-voice-save";
import { engineTagFor, toBrowserView, type ConnectorVoiceView } from "../../lib/voice/connector-voice-view";
import { adminEnginePairs, editModels, GPT_LIVE_PAIR, groupKeyFor, isOfferedPair, isOfferedPairIn, offeredEnginePairs, optionKeyFor, PAUSED_ENGINES, servedDisplay, setUnknownModelSink } from "../../lib/voice/engine-choice";
import { agentChoiceDecision, precedenceHooks, setPrecedenceFailureSink } from "../../lib/voice/agent-choice-precedence";
import { testMarkerProfile, testVoiceEdit, type TestEditDeps } from "../../lib/live-test/voice-test-profile";
import type { Voice } from "../../lib/voice/contract";
import { applyConnectorVoiceEdit } from "../../lib/voice/voice-edit";
import { voxEngineChoiceEnabled } from "../../lib/voice/engine-choice-switch";
import type { FallbackRecord, FallbackStore } from "../../lib/voice/fallback-event";
import { recordUnknownModel, resetUnknownModelMemo, UNKNOWN_MODEL_EVENT } from "../../lib/voice/unknown-model-event";
import { isAdminOnlyEvent } from "../../lib/engine-visibility";
import {
  ENGINE_DISPLAY_COMPONENT,
  ENGINE_DISPLAY_ROOT_ATTR,
  engineDisplayAllowed,
  hits,
  outsideEngineSelect,
  payloadHits,
} from "../tenant-bundle-match.mjs";

const words = (m: Map<string, string[]>) => [...m.keys()].sort();
// Model ids are READ from the catalogue / the code, never typed (v0.4.4 moved the offered OpenAI model).
/** The offered OpenAI model (tamara-voice OFFERED_MODELS). */
const OAI = offeredModels("openai")[0];
/** The account's default OpenAI model (the code's own: REALTIME_PROVIDER_MODEL.openai), what "auto" serves. */
const ACCT = REALTIME_PROVIDER_MODEL.openai;
/** The display MODEL_DISPLAY gives a model id. */
const shown = (m: string) => ({ supplier: MODEL_DISPLAY[m].supplier, name: MODEL_DISPLAY[m].name, version: MODEL_DISPLAY[m].version, known: true, raw: m });

async function main() {
  // ── 1. The switch ──────────────────────────────────────────────────────
  assert.deepEqual(
    ["on", " On ", "ON", "off", "", undefined, "true", "1", "admin", "yes"].map((v) => voxEngineChoiceEnabled({ VOX_ENGINE_CHOICE: v })),
    [true, true, true, false, false, false, false, false, false, false],
  );
  assert.equal(voxEngineChoiceEnabled({}), false, "unset = off");
  {
    const prev = process.env.VOX_ENGINE_CHOICE;
    process.env.VOX_ENGINE_CHOICE = "on";
    assert.equal(voxEngineChoiceEnabled(), true, "read at request time from process.env");
    delete process.env.VOX_ENGINE_CHOICE;
    assert.equal(voxEngineChoiceEnabled(), false, "unset again → off, no captured value");
    if (prev !== undefined) process.env.VOX_ENGINE_CHOICE = prev;
  }
  console.log("ok: 1. the switch: VOX_ENGINE_CHOICE=on only, read per call");

  // ── 2. Opaque keys ─────────────────────────────────────────────────────
  const pairs = offeredEnginePairs();
  // Gemini stays in the catalogue (tamara-voice OFFERED_MODELS) but is withdrawn from new choices (PAUSED_ENGINES).
  assert.ok(offeredModels("gemini").length > 0, "presence: the catalogue still offers gemini");
  assert.deepEqual(PAUSED_ENGINES, ["gemini", "openai_live"], "the withdrawn engines, pinned");
  assert.deepEqual(pairs.map((p) => p.engine), ["openai", "xai"], "new choices: openai, xai");
  assert.ok(!offeredEnginePairs({ GPT_LIVE_SERVED: "on" }).some((p) => p.engine === "gemini"), "withdrawn whatever the GPT-Live switch");
  assert.equal(isOfferedPair({ engine: "gemini", model: REALTIME_PROVIDER_MODEL.gemini }), true, "an agent that stores it is never flagged « admin setting »");
  // GPT-Live is withdrawn from new choices (PAUSED_ENGINES), the switch on included; the agent that stores it keeps it.
  const LIVE_ON = { GPT_LIVE_SERVED: "on" };
  assert.deepEqual(offeredEnginePairs(LIVE_ON), offeredEnginePairs({}), "switch on: GPT-Live is not a new choice");
  assert.equal(isOfferedPairIn(GPT_LIVE_PAIR, LIVE_ON), true, "switch on: an agent that stores it is never flagged « admin setting »");
  assert.deepEqual(adminEnginePairs(LIVE_ON), [...adminEnginePairs({}), GPT_LIVE_PAIR], "switch on: an admin keeps it, last");
  assert.ok(!adminEnginePairs({}).some((p) => p.engine === "openai_live"), "switch off: not even for an admin");
  for (const viewer of ["tenant", "admin"]) {
    assert.deepEqual(editModels(viewer, LIVE_ON).openai_live, [GPT_LIVE_PAIR.model], `${viewer}: the edit knows its model while the switch is on`);
    assert.equal(editModels(viewer, {}).openai_live?.length ?? 0, 0, `${viewer}: not while off`);
  }
  const keys = pairs.map((p) => optionKeyFor(p.engine, p.model));
  for (const k of keys) {
    assert.match(k, /^o[0-9a-f]{12}$/);
    assert.deepEqual(words(hits(k)), [], `option key names no supplier: ${k}`);
  }
  assert.equal(new Set(keys).size, keys.length, "one key per pair");
  assert.equal(optionKeyFor("openai", "mock-model-a"), optionKeyFor("openai", "mock-model-a"), "stable");
  assert.notEqual(optionKeyFor("openai", "mock-model-a"), optionKeyFor("openai", "mock-model-b"), "per model");
  assert.notEqual(optionKeyFor("openai", "x"), engineTagFor("openai", "x"), "never the engine tag");
  for (const e of ["openai", "gemini", "xai"] as const) {
    assert.match(groupKeyFor(e), /^g[0-9a-f]{12}$/);
    assert.deepEqual(words(hits(groupKeyFor(e))), []);
  }
  console.log("ok: 2. option / group keys: opaque, stable, per (engine, model) / engine");

  // ── 3. The served display + the deduped warning ────────────────────────
  const seen: string[] = [];
  const restore = setUnknownModelSink((m) => seen.push(m));
  for (const m of Object.keys(MODEL_DISPLAY)) assert.deepEqual(servedDisplay(m), shown(m), `${m}: the catalogue row`);
  assert.deepEqual(seen, [], "a known model raises nothing");
  assert.deepEqual(servedDisplay("mock-model-9"), { supplier: "", name: "", version: "", known: false, raw: "mock-model-9" }, "unknown: raw, never a guessed name");
  assert.deepEqual(seen, ["mock-model-9"], "unknown: one report to the sink");
  restore();
  {
    const written: FallbackRecord[] = [];
    const store: FallbackStore = {
      async recordOnce(r) {
        if (written.some((w) => w.key === r.key)) return false;
        written.push(r);
        return true;
      },
    };
    let now = new Date("2026-12-07T08:00:00.000Z");
    const deps = { now: () => now, store };
    resetUnknownModelMemo();
    assert.equal(await recordUnknownModel("mock-model-9", deps), true, "the first of the day is written");
    assert.equal(await recordUnknownModel("mock-model-9", deps), false, "the same model the same UTC day: memo");
    resetUnknownModelMemo();
    assert.equal(await recordUnknownModel("mock-model-9", deps), false, "another replica the same day: the store refuses");
    assert.equal(await recordUnknownModel("mock-model-8", deps), true, "another model id: its own event");
    now = new Date("2026-12-08T00:00:01.000Z");
    assert.equal(await recordUnknownModel("mock-model-9", deps), true, "the next UTC day: one more");
    assert.equal(written.length, 3);
    assert.deepEqual(written.map((w) => w.event), [UNKNOWN_MODEL_EVENT, UNKNOWN_MODEL_EVENT, UNKNOWN_MODEL_EVENT]);
    assert.deepEqual(written[0].metadata, { dedupKey: "unknown_model:mock-model-9:2026-12-07", day: "2026-12-07", model: "mock-model-9" });
    assert.equal(written[0].userId, null);
    assert.ok(isAdminOnlyEvent(UNKNOWN_MODEL_EVENT), "admin-only (engine-visibility prefix)");
    const failing: FallbackStore = { recordOnce: async () => { throw new Error("mock db down"); } };
    resetUnknownModelMemo();
    assert.equal(await recordUnknownModel("mock-model-7", { now: () => now, store: failing }), false, "never throws");
    resetUnknownModelMemo();
  }
  console.log("ok: 3. served display: catalogue row, else raw + known false + ONE admin-only event per model per UTC day");

  // ── 4. DRIFT ───────────────────────────────────────────────────────────
  assert.equal(REALTIME_PROVIDER_MODEL.xai, DEFAULT_GROK_VOICE_MODEL, "the web serves the worker's default Grok model");
  const xai = pairs.find((p) => p.engine === "xai")!;
  assert.equal(xai.model, DEFAULT_GROK_VOICE_MODEL, "the offered xai option is the worker's default");
  assert.equal(servedDisplay(REALTIME_PROVIDER_MODEL.xai).known, true, "and it has a display row");
  console.log("ok: 4. drift: web xai model == tamara-voice DEFAULT_GROK_VOICE_MODEL");

  // ── 5. The body ────────────────────────────────────────────────────────
  const req = (b: unknown) => new Request("http://localhost/x", { method: "PATCH", body: JSON.stringify(b) });
  const base = { profile: { style: { speed: 3 } }, engineTag: "000000000000", ifMatch: "0000000000000000" };
  assert.deepEqual(await readVoiceSaveBody(req(base)), base, "3 keys: as today");
  assert.deepEqual(await readVoiceSaveBody(req(base), true), base, "3 keys with the option allowed: unchanged");
  assert.equal(await readVoiceSaveBody(req({ ...base, engineOption: "auto" })), null, "switch off (default): a 4th key → invalid_body");
  assert.deepEqual(await readVoiceSaveBody(req({ ...base, engineOption: "auto" }), true), { ...base, engineOption: "auto" });
  for (const bad of [null, 3, "", "x".repeat(65), ["auto"]]) assert.equal(await readVoiceSaveBody(req({ ...base, engineOption: bad }), true), null, `engineOption ${JSON.stringify(bad)}`);
  assert.equal(await readVoiceSaveBody(req({ ...base, engineOption: "auto", extra: 1 }), true), null, "a 5th key");
  assert.equal(await readVoiceSaveBody(req({ ...base, profile: { engine: "xai" }, engineOption: "auto" }), true), null, "profile.engine still refused");
  console.log("ok: 5. the body: engineOption only when allowed, 1..64 chars; engine / model never in the profile");

  // ── 6. toBrowserView: vox only ─────────────────────────────────────────
  const entry = { engineTag: "aaaaaaaaaaaa", voices: [], controls: [], equivalentOf: {} };
  const disp = servedDisplay(ACCT);
  const K = optionKeyFor("openai", OAI);
  const X = optionKeyFor("xai", DEFAULT_GROK_VOICE_MODEL);
  const plain: ConnectorVoiceView = {
    profile: { voiceId: "marin", engine: "auto", model: null },
    engine: "openai",
    model: ACCT,
    ifMatch: "0000000000000000",
    display: { controls: [], languages: [{ code: "fr", isDefault: true }] },
    byLanguage: { fr: entry },
    served: { fr: { engine: "openai", model: ACCT }, auto: { engine: "openai", model: ACCT } },
  };
  const m3: ConnectorVoiceView = {
    ...plain,
    engineChoice: {
      current: "auto",
      autoMeans: K,
      options: [
        { key: K, group: groupKeyFor("openai"), ...servedDisplay(OAI), languages: ["fr", "he", "en"] },
        { key: X, group: groupKeyFor("xai"), ...servedDisplay(DEFAULT_GROK_VOICE_MODEL), languages: ["fr", "en"] },
      ],
      storedMismatch: null,
    },
    byOption: { auto: { byLanguage: { fr: { ...entry, served: disp } } }, [K]: { byLanguage: { fr: { ...entry, served: disp } } } },
    servedByOption: {
      auto: { fr: { engine: "openai", model: ACCT }, auto: { engine: "openai", model: ACCT } },
      [K]: { fr: { engine: "openai", model: OAI }, he: { engine: "openai", model: OAI }, auto: { engine: "openai", model: OAI } },
      [X]: { fr: { engine: "xai", model: DEFAULT_GROK_VOICE_MODEL }, auto: { engine: "xai", model: DEFAULT_GROK_VOICE_MODEL } },
    },
    optionPairs: { [K]: { engine: "openai", model: OAI }, [X]: { engine: "xai", model: DEFAULT_GROK_VOICE_MODEL } },
  };
  const today = JSON.stringify(toBrowserView(plain));
  for (const site of [undefined, null, "vox", "reception", "leads"]) assert.equal(JSON.stringify(toBrowserView(plain, site)), today, `no M3 fields: identical on ${site}`);
  const vox = toBrowserView(m3, "vox");
  assert.deepEqual(vox.engineChoice, m3.engineChoice, "vox: engineChoice");
  assert.deepEqual(vox.byOption, m3.byOption, "vox: byOption");
  assert.ok(!("servedByOption" in vox) && !("optionPairs" in vox) && !("served" in vox) && !("engine" in vox) && !("model" in vox), "vox: the server-only fields never leave");
  for (const site of [undefined, null, "reception", "leads", "VOX"]) {
    const b = toBrowserView(m3, site);
    assert.equal(JSON.stringify(b), today, `${site}: the M3 fields dropped, today's bytes`);
    assert.deepEqual(words(payloadHits(b)), [], `${site}: no supplier word`);
  }
  assert.deepEqual(words(payloadHits(vox)), ["gpt-r", "grok", "openai", "realtime", "xai"], "vox, no component: the display words are hits");
  assert.deepEqual(words(payloadHits(vox, { component: ENGINE_DISPLAY_COMPONENT })), [], "vox, for the engine select: allowed in the listed fields only");
  console.log("ok: 6. toBrowserView: engineChoice / byOption on vox only; elsewhere today's bytes");

  // ── 7. engineOptionEdit ────────────────────────────────────────────────
  const body = (over: Partial<VoiceSaveBody>): VoiceSaveBody => ({ profile: {}, engineTag: "t", ifMatch: "i", ...over });
  assert.deepEqual(engineOptionEdit(plain, body({})), { ok: true, post: null, keys: {} }, "switch-off view, no option: today");
  assert.deepEqual(engineOptionEdit(plain, body({ engineOption: "auto" })), { ok: false, error: "engine_changed" }, "an option on a view without the choice");
  assert.deepEqual(engineOptionEdit(m3, body({ engineOption: "o000000000000" })), { ok: false, error: "engine_changed" }, "an unknown key (stale screen)");
  // decision 6: xai can't speak he.
  assert.deepEqual(engineOptionEdit(m3, body({ engineOption: X, profile: { voiceId: "voice-101", language: { preferred: "he" } } })), { ok: false, error: "language_unsupported_by_engine" });
  // decision 7: a change to an explicit option without a voice.
  assert.deepEqual(engineOptionEdit(m3, body({ engineOption: X, profile: { language: { preferred: "fr" } } })), { ok: false, error: "invalid_profile" });
  assert.deepEqual(
    engineOptionEdit(m3, body({ engineOption: X, profile: { voiceId: "voice-101", language: { preferred: "fr" } } })),
    { ok: true, post: { engine: "xai", model: DEFAULT_GROK_VOICE_MODEL }, keys: { engine: "xai", model: DEFAULT_GROK_VOICE_MODEL } },
    "explicit xai + fr: its engine + model stored, the tag is xai's",
  );
  assert.deepEqual(engineOptionEdit(m3, body({ engineOption: "auto" })), { ok: true, post: { engine: "openai", model: ACCT }, keys: {} }, "auto on an auto agent: nothing added");
  const explicitNow: ConnectorVoiceView = { ...m3, engineChoice: { ...m3.engineChoice!, current: X } };
  assert.deepEqual(engineOptionEdit(explicitNow, body({ engineOption: "auto" })), { ok: true, post: { engine: "openai", model: ACCT }, keys: { engine: "auto", model: null } }, "back to auto: follows the account");
  assert.deepEqual(engineOptionEdit(explicitNow, body({ profile: { language: { preferred: "he" } } })), { ok: false, error: "language_unsupported_by_engine" }, "no option, a language edit an explicit engine can't speak: refused");
  assert.deepEqual(engineOptionEdit(explicitNow, body({ profile: { style: { speed: 1 } } })), { ok: true, post: null, keys: {} }, "no option, no language edit: today's path");
  console.log("ok: 7. engineOptionEdit: stale key, decision 6, decision 7, explicit, auto");

  // ── 8. THE allow-list ──────────────────────────────────────────────────
  const F = ["supplier", "name", "version", "raw"];
  for (const f of F) {
    for (const p of [`engineChoice.options[0].${f}`, `byOption.${K}.byLanguage.fr.served.${f}`, `byOption.auto.byLanguage.he.served.${f}`, `engineChoice.storedMismatch.served.${f}`, `view.engineChoice.options[3].${f}`]) {
      assert.equal(engineDisplayAllowed(ENGINE_DISPLAY_COMPONENT, p), true, p);
      assert.equal(engineDisplayAllowed("components/vox/VoiceStyleBlock.tsx", p), false, `another component: ${p}`);
      assert.equal(engineDisplayAllowed(null, p), false, `no component: ${p}`);
    }
  }
  for (const p of [
    "engineChoice.options[0].key",
    "engineChoice.options[0].group",
    "engineChoice.current",
    "engineChoice.autoMeans",
    "byLanguage.fr.served.supplier", // the top-level byLanguage never carries the names
    "byOption.auto.byLanguage.fr.engineTag",
    "byOption.auto.byLanguage.fr.voices[0].id",
    "profile.voiceId",
    "display.languages[0].code",
    "error",
    "x.engineChoice.options[0].supplier",
    "engineChoice.options.supplier",
  ]) {
    assert.equal(engineDisplayAllowed(ENGINE_DISPLAY_COMPONENT, p), false, `not allowed: ${p}`);
  }
  const leak = { engineChoice: { current: "auto", options: [{ key: "openai", supplier: "OpenAI" }] }, profile: { voiceId: "xai" } };
  assert.deepEqual(words(payloadHits(leak, { component: ENGINE_DISPLAY_COMPONENT })), ["openai", "xai"], "a supplier word in a key / an id is caught even for the engine select");
  assert.deepEqual(words(payloadHits({ conflict: { error: "engine_changed", view: vox } }, { component: ENGINE_DISPLAY_COMPONENT })), ["gpt-r", "grok", "openai", "realtime", "xai"], "only the listed paths (a nested `view` under another key is not)");
  assert.deepEqual(words(payloadHits({ error: "engine_changed", view: vox }, { component: ENGINE_DISPLAY_COMPONENT })), [], "a 409 body: the same fields under view.");
  const html = `<main><p>Moteur vocal</p><div class="vx-row" ${ENGINE_DISPLAY_ROOT_ATTR}><select><option>OpenAI · GPT Realtime 2</option><option>xAI · Grok Voice 3.0</option></select><div>nested</div></div><p>after</p></main>`;
  assert.deepEqual(words(hits(outsideEngineSelect(html, { component: ENGINE_DISPLAY_COMPONENT }))), [], "the select's subtree is the only exemption");
  assert.deepEqual(words(hits(outsideEngineSelect(html))), ["grok", "openai", "realtime", "xai"], "no component: every word counts");
  assert.ok(outsideEngineSelect(html, { component: ENGINE_DISPLAY_COMPONENT }).includes("<p>after</p>"), "the rest of the page is kept");
  const outside = html.replace("<p>after</p>", "<p>via xAI</p>");
  assert.deepEqual(words(hits(outsideEngineSelect(outside, { component: ENGINE_DISPLAY_COMPONENT }))), ["xai"], "a word OUTSIDE the select is caught");
  // VP 16/12: the voice module's engine <select data-voice-engine> is cut out too (EngineSelect's root still is).
  const mod = `<main><div data-voice-row="engine"><label>Moteur vocal</label><select id="e" data-voice-engine=""><option>OpenAI · GPT Realtime 2</option><option>xAI · Grok Voice 3.0</option></select></div><p>after</p></main>`;
  assert.deepEqual(words(hits(outsideEngineSelect(mod, { component: ENGINE_DISPLAY_COMPONENT }))), [], "the module's select subtree is exempt");
  assert.deepEqual(words(hits(outsideEngineSelect(html + mod, { component: ENGINE_DISPLAY_COMPONENT }))), [], "both subtrees on one page");
  assert.deepEqual(words(hits(outsideEngineSelect(mod.replace("<p>after</p>", "<p>via xAI</p>"), { component: ENGINE_DISPLAY_COMPONENT }))), ["xai"], "presence control: a name OUTSIDE the module's select still fails");
  assert.deepEqual(words(hits(outsideEngineSelect(mod.replace("<label>Moteur vocal</label>", "<label>OpenAI</label>"), { component: ENGINE_DISPLAY_COMPONENT }))), ["openai"], "presence control: a name in the row but outside the select still fails");
  // …and its engine-status lines (data-voice-engine-status), with a name inside: exempt; a name after them: caught.
  const status = mod.replace("<p>after</p>", `<div data-voice-engine-status=""><p>Avec cette langue, les appels utilisent actuellement <span>xAI · Grok Voice 3.0</span>.</p></div><p>after</p>`);
  assert.deepEqual(words(hits(outsideEngineSelect(status, { component: ENGINE_DISPLAY_COMPONENT }))), [], "the module's engine-status lines are exempt");
  assert.deepEqual(words(hits(outsideEngineSelect(status.replace("<p>after</p>", "<p>OpenAI</p>"), { component: ENGINE_DISPLAY_COMPONENT }))), ["openai"], "presence control: a name after the status lines still fails");
  console.log("ok: 8. the allow-list: component AND field path; everything else still gives words");

  // ── 9. Decision 5: agent choice > product override (behind the switch) ──
  {
    const decision = { apply: true, engine: "gemini" as const, servedModel: ACCT };
    const explicit = { engine: "openai" } as unknown as Voice;
    const auto = { engine: "auto" } as unknown as Voice;
    const ON = { VOX_ENGINE_CHOICE: "on" };
    assert.equal(agentChoiceDecision(decision, explicit, "u1", {}), decision, "switch unset: the SAME decision object (no code path)");
    assert.equal(agentChoiceDecision(decision, auto, "u1", ON), decision, "on, an agent on auto: unchanged");
    assert.equal(agentChoiceDecision(decision, null, "u1", ON), decision, "on, the account's voice: unchanged");
    assert.deepEqual(agentChoiceDecision(decision, explicit, "u1", ON), { ...decision, apply: false }, "on, an explicit agent: the override yields");
    const noApply = { ...decision, apply: false };
    assert.equal(agentChoiceDecision(noApply, explicit, "u1", ON), noApply, "no override applying: unchanged");
    const failures: string[] = [];
    const restoreSink = setPrecedenceFailureSink((u) => failures.push(u));
    const real = precedenceHooks.explicitChoice;
    precedenceHooks.explicitChoice = () => {
      throw new Error("mock precedence failure");
    };
    try {
      assert.equal(agentChoiceDecision(decision, explicit, "u1", ON), decision, "a throw → today's decision");
      assert.equal(agentChoiceDecision(decision, explicit, "u1", {}), decision, "switch off: the hook is never reached");
      assert.deepEqual(failures, ["u1"], "one failure reported (the sink dedups per account per day)");
    } finally {
      precedenceHooks.explicitChoice = real;
      restoreSink();
    }
  }
  console.log("ok: 9. decision 5: off → same object; no explicit choice → unchanged; explicit → override yields; a throw → today + one report");

  // ── 10. The microphone: the draft engine option, one resolution with the save ──
  {
    const edits: Array<{ profile: unknown; engine: string }> = [];
    const editDeps = (view: Awaited<ReturnType<TestEditDeps["view"]>>): TestEditDeps => ({
      view: async () => view,
      accountVoice: async () => ({ version: 2 }),
      opened: async () => ({}),
      edit: async (_saved, profile, engine) => {
        edits.push({ profile, engine });
        return { ok: true, value: { v2: {} as never, v1: {} as never, tenantKeys: { ...(profile as Record<string, unknown>) } } };
      },
    });
    const prev = process.env.VOX_ENGINE_CHOICE;
    delete process.env.VOX_ENGINE_CHOICE;
    const draft = { voiceId: "voice-301", language: { preferred: "fr" }, engineOption: X };
    // Switch off: the key goes to the shared edit unchanged (which refuses an unknown key); the engine is today's.
    await testVoiceEdit("u", "c", null, draft, editDeps(m3));
    assert.deepEqual(edits.pop(), { profile: draft, engine: "openai" }, "off: no option resolution");
    process.env.VOX_ENGINE_CHOICE = "on";
    const r = await testVoiceEdit("u", "c", null, draft, editDeps(m3));
    assert.ok(r.ok);
    assert.deepEqual(edits.pop(), { profile: { voiceId: "voice-301", language: { preferred: "fr" }, engine: "xai", model: DEFAULT_GROK_VOICE_MODEL }, engine: "xai" }, "on: the save's keys, on xai");
    assert.deepEqual(testMarkerProfile(r.value), { voiceId: "voice-301", language: { preferred: "fr" }, engineOption: X }, "the minted marker: the option, never engine / model");
    const a = await testVoiceEdit("u", "c", null, { language: { preferred: "fr" }, engineOption: "auto" }, editDeps(m3));
    assert.ok(a.ok);
    assert.deepEqual(edits.pop(), { profile: { language: { preferred: "fr" } }, engine: "openai" }, "draft auto on an auto agent: today's");
    assert.deepEqual(await testVoiceEdit("u", "c", null, { voiceId: "voice-301", language: { preferred: "he" }, engineOption: X }, editDeps(m3)), { ok: false, reason: "invalid_profile" }, "decision 6 in the mic");
    assert.deepEqual(await testVoiceEdit("u", "c", null, { language: { preferred: "fr" }, engineOption: 3 }, editDeps(m3)), { ok: false, reason: "invalid_profile" });
    assert.deepEqual(await testVoiceEdit("u", "c", null, { engineOption: "o000000000000" }, editDeps(m3)), { ok: false, reason: "not_testable" }, "a stale option key");
    if (prev === undefined) delete process.env.VOX_ENGINE_CHOICE;
    else process.env.VOX_ENGINE_CHOICE = prev;
    const plainApplied = { v2: {} as never, v1: {} as never, tenantKeys: { voiceId: "voice-1" } };
    assert.equal(testMarkerProfile(plainApplied), plainApplied.tenantKeys, "no option: today's tenant keys, same object");
  }
  console.log("ok: 10. the mic: draft engineOption → the save's engine + keys; the marker carries the option only");

  // ── 11. Admin pairs ────────────────────────────────────────────────────
  {
    const admin = adminEnginePairs();
    // OpenAI's default option (model null) is the model the call sends: the latest offered
    // (lib/openai-latest-model.ts), never the legacy id; an equal pair is listed once.
    const want: Array<{ engine: string; model: string }> = [];
    for (const o of ADMIN_ENGINE_OPTIONS) {
      const engine = o.realtimeProvider ?? "openai";
      const model = o.model ?? (engine === "openai" ? latestOpenaiModel() : REALTIME_PROVIDER_MODEL[engine]);
      if (!want.some((p) => p.engine === engine && p.model === model)) want.push({ engine, model });
    }
    assert.deepEqual(admin, want, "the admin picker's pairs, in its order");
    assert.ok(!admin.some((p) => p.engine === "openai" && p.model === LEGACY_DEFAULT_OPENAI_MODEL), "no admin pair names the legacy default id");
    assert.ok(admin.some((p) => p.engine === "openai" && p.model === latestOpenaiModel()), "OpenAI's default pair = the latest offered");
    // PINNED: exactly these pairs, in this order, no duplicate (a wider removal, or the legacy id coming back, fails).
    // OpenAI's id is read from the catalogue; Gemini / Grok = the worker's models (REALTIME_PROVIDER_MODEL).
    assert.deepEqual(
      admin,
      [
        { engine: "openai", model: offeredModels("openai")[0] },
        { engine: "gemini", model: REALTIME_PROVIDER_MODEL.gemini },
        { engine: "xai", model: REALTIME_PROVIDER_MODEL.xai },
      ],
      "the vox admin pairs, pinned",
    );
    assert.equal(new Set(admin.map((p) => `${p.engine}|${p.model}`)).size, admin.length, "no duplicate pair");
    assert.ok(!admin.some((p) => p.model === LEGACY_DEFAULT_OPENAI_MODEL), "never the legacy default id");
    assert.deepEqual(admin.map(isOfferedPair), admin.map((p) => offeredModels(p.engine).includes(p.model)), "offered = OFFERED_MODELS, the rest admin-only");
    assert.equal(isOfferedPair({ engine: "openai", model: OAI }), true, "the offered OpenAI model is NOT admin-only");
    // DECLARED (Jonathan 20/12, tamara-voice 0.6.1): Gemini is offered, so today EVERY admin pair is offered (none
    // admin-only); the rule itself (offered = OFFERED_MODELS, the rest admin-only) stays pinned by the line above.
    assert.equal(admin.some((p) => !isOfferedPair(p)), false, "every admin pair is offered (gemini included)");
    assert.deepEqual(editModels("tenant"), OFFERED_MODELS, "a tenant: exactly the offered models");
    for (const p of admin) assert.ok(editModels("admin")[p.engine]!.includes(p.model) || p.model === (REALTIME_PROVIDER_MODEL as Record<string, string>)[p.engine], `admin may set ${p.engine}`);
    for (const m of OFFERED_MODELS.openai) assert.ok(editModels("admin").openai!.includes(m), "admin keeps the offered models");
  }
  console.log("ok: 11. admin pairs: the admin picker's, the non-offered ones admin-only; the edit's models per viewer");

  // ── 12. THE TRAP (v0.4.4): a stored, no-longer-offered OpenAI model ────
  // applyTenantVoiceEdit accepts for openai only the models passed; a TENANT
  // re-save of an agent with a STORED non-offered model (an admin-only pin)
  // must stay accepted (VP (c)): the re-save sends no model, so the stored one
  // is kept; picking it fresh stays refused; an admin can still set it.
  {
    const { DEFAULT_VOICE_V2, applyTenantVoiceEdit } = await import("tamara-voice");
    // A stored non-offered OpenAI pin: an admin option's when one exists, else one stored through the
    // admin raw model select (gpt-realtime-2 is no longer a pin: it means the default, VP 2026-12-08).
    const pinnedModel = adminEnginePairs().find((p) => p.engine === "openai" && !isOfferedPair(p))?.model ?? "gpt-realtime-mini";
    assert.equal(isOfferedPair({ engine: "openai", model: pinnedModel }), false, "the pin is not offered");
    const base = applyTenantVoiceEdit(DEFAULT_VOICE_V2, {});
    assert.ok(base.ok);
    const stored = { ...base.value, engine: "openai", advanced: { ...base.value.advanced, model: pinnedModel } };
    // engineOptionEdit: the current (admin-only) option, re-saved → nothing added to the profile.
    const Kp = optionKeyFor("openai", pinnedModel);
    const pinView: ConnectorVoiceView = {
      ...m3,
      engineChoice: { ...m3.engineChoice!, current: Kp, options: [...m3.engineChoice!.options, { key: Kp, group: groupKeyFor("openai"), ...servedDisplay(pinnedModel), languages: ["fr"], adminOnly: true }] },
      servedByOption: { ...m3.servedByOption!, [Kp]: { fr: { engine: "openai", model: pinnedModel }, auto: { engine: "openai", model: pinnedModel } } },
      optionPairs: { ...m3.optionPairs!, [Kp]: { engine: "openai", model: pinnedModel } },
    };
    for (const engineOption of [Kp, undefined]) {
      const c = engineOptionEdit(pinView, body({ engineOption, profile: { style: { speed: 1 } } }));
      assert.ok(c.ok && Object.keys(c.keys).length === 0, `re-save on the pin (${engineOption ?? "omitted"}): no engine / model sent`);
      const e = await applyConnectorVoiceEdit(stored, { style: { speed: 1 }, ...(c.ok ? c.keys : {}) }, "openai", "tenant", {});
      assert.ok(e.ok, "the tenant's re-save is ACCEPTED");
      assert.equal(e.ok && e.value.v2.advanced.model, pinnedModel, "the stored pin kept");
    }
    // Picking it fresh (a tenant): the option is not in a tenant's list → engine_changed; the model itself → refused.
    assert.deepEqual(engineOptionEdit(m3, body({ engineOption: Kp, profile: { voiceId: "voice-101" } })), { ok: false, error: "engine_changed" });
    const fresh = await applyConnectorVoiceEdit(base.value, { engine: "openai", model: pinnedModel }, "openai", "tenant", {});
    assert.equal(fresh.ok, false, "a tenant naming the non-offered model: refused");
    const admin = await applyConnectorVoiceEdit(base.value, { engine: "openai", model: pinnedModel }, "openai", "admin", {});
    // An admin sets it fresh only when an admin option names it (the vox admin twin's pairs).
    assert.equal(admin.ok, editModels("admin").openai!.includes(pinnedModel), "an admin can set it iff an admin option names it");
  }
  console.log("ok: 12. the trap: a stored non-offered OpenAI pin re-saves (tenant), is refused fresh (tenant), settable (admin)");

  console.log("ALL ENGINE-CHOICE TESTS PASSED");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
