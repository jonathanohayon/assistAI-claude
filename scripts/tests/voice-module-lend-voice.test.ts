// The lend-voice stopgap (VP 16/12): in vox's agent role « Tamara prête sa voix » (ConnectorMode "voice") the worker
// speaks every line with ONE fixed voice, so nothing of the voice section is audible. Driven by capabilities:
//   - the vox adapter's capability table per role ("lead" = unchanged; "voice" = voiceChoice / engineRow / presets /
//     pace / fineScales / moreSettings / developer off; languageRow, micTest, admin kept);
//   - the ONE module rendered per role: engine row, cards + « Écouter », pace, fine scales, the developer panel
//     present in lead and ABSENT in lend-voice; the call language and the mic test in both; the module's own line
//     (fr / en / he) only in lend-voice; reception's listening settings kept when a site shows them;
//   - the stored voice round-trip: lend-voice → save → the PATCH body carries no voice key (voiceId, style,
//     engineOption), a voice edit made before the flip included; back to lead → the cards show the stored voice;
//     a role flip alone writes nothing.
// Mock data only (example ids), no DB, no network. Run with:  npx tsx scripts/tests/voice-module-lend-voice.test.ts
import "./lib/site-render-harness";

import assert from "node:assert/strict";

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { DEFAULT_VOICE_V2, parseVoiceV2 } from "tamara-voice";
import { scaleState, styleControls, type StyleViewer } from "tamara-voice/ui-core/voice-style";

import type { VoiceModuleCapabilities, VoiceModuleDraft, VoiceModuleEdit, VoiceModuleLocale, VoiceModuleProps, VoiceTestSession } from "../../components/voice-module/types";
import {
  lendsVoice,
  saveVoxVoice,
  stateAfterSave,
  stateForView,
  voxAcceptsEdit,
  voxApply,
  voxCapabilities,
  voxDraft,
  voxModuleProps,
  voxSaveBody,
  type VoiceStyleState,
} from "../../components/voice-module-adapters/vox";
import type { VoiceStyleIO } from "../../components/vox/voice-style-client";
import { draftFromView } from "../../components/vox/voice-style-draft";
import type { VoxVoiceChoice } from "../../components/vox/voices";
import type { ConnectorMode } from "../../lib/connectors/types";
import type { RealtimeProvider } from "../../lib/realtime-provider";
import { tenantVoiceProfile, toBrowserView, type BrowserVoiceView } from "../../lib/voice/connector-voice-view";
import { MOCK_BY_OPTION, MOCK_ENGINE_CHOICE, OPT_A, OPT_B } from "./fixtures/engine-choice-mock";

let passed = 0;
async function test(name: string, fn: () => void | Promise<void>) {
  await fn();
  passed++;
  console.log(`  ✓ ${name}`);
}

const stored = (over: Record<string, unknown> = {}) => {
  const r = parseVoiceV2({ ...DEFAULT_VOICE_V2, ...over });
  assert.ok(r.ok);
  return r.value;
};
const LANGS = [
  { code: "fr" as const, isDefault: true },
  { code: "en" as const, isDefault: false },
  { code: "he" as const, isDefault: false },
];
let tag = 0;
function viewOf(voice: unknown, engine: RealtimeProvider, viewer: StyleViewer): BrowserVoiceView {
  const controls = styleControls(engine, viewer, {}).flatMap((c) => {
    const s = scaleState(voice, c.key);
    return s ? [{ key: c.key, inTest: c.inTest, stop: s.stop, isDefault: s.isDefault, fromPreset: s.fromPreset }] : [];
  });
  return toBrowserView({ profile: tenantVoiceProfile(voice), engine, model: "mock-model-1", ifMatch: `00000000000000${String(++tag).padStart(2, "0")}`, display: { controls, languages: LANGS } });
}
const CHOICE: VoxVoiceChoice = {
  current: "liat",
  options: [
    { slug: "liat", label: "Liat", gender: "f", recommended: true },
    { slug: "noam", label: "Noam", gender: "m", recommended: true },
  ],
};
const SAMPLES = { liat: { fr: "/api/voice/samples/liat/mock/fr", en: "/api/voice/samples/liat/mock/en" }, noam: { fr: "/api/voice/samples/noam/mock/fr" } };
const LABELS = { autoEngine: "AUTO-MOCK", language: (code: string) => `LANG-${code}` };
const OPENAI = stored({ engine: "openai", style: { speed: 3, warmth: 4 } });
const stateOf = (view: BrowserVoiceView, pick = "liat"): VoiceStyleState => ({ view, draft: draftFromView(view, pick), status: null });
/** The admin's view with the engine choice (every control the module has on in lead). */
const engineState = () => stateForView({ ...viewOf(OPENAI, "openai", "admin"), engineChoice: MOCK_ENGINE_CHOICE, byOption: MOCK_BY_OPTION, byLanguage: MOCK_BY_OPTION[OPT_A].byLanguage as BrowserVoiceView["byLanguage"] }, "liat", true);
const edit = (s: VoiceStyleState, over: Partial<VoiceModuleDraft>, e: VoiceModuleEdit, role: ConnectorMode = "lead") => voxApply(s, { ...voxDraft(s), ...over }, e, role);

const fakeSession: VoiceTestSession = { limitMs: null, onLine: () => () => {}, onState: () => () => {}, stop: () => {} };

async function main() {
  console.log("voice module × lend-voice (« Tamara prête sa voix »)");
  const { VoiceModule } = await import("../../components/voice-module/VoiceModule");
  const render = (props: Omit<VoiceModuleProps, "onChange" | "locale"> & { locale?: VoiceModuleLocale }) =>
    renderToStaticMarkup(createElement(VoiceModule, { locale: "fr", onChange: () => {}, startTest: async () => fakeSession, ...props }));
  const renderRole = (state: VoiceStyleState, role: ConnectorMode, locale: VoiceModuleLocale = "fr") => {
    const p = voxModuleProps(state, CHOICE, SAMPLES, { admin: true, micTest: true, labels: LABELS }, role);
    return render({ ...p, locale });
  };

  await test("the role: only « voice » lends the voice", () => {
    assert.equal(lendsVoice("voice"), true);
    assert.equal(lendsVoice("lead"), false);
    assert.equal(lendsVoice(null), false);
    assert.equal(lendsVoice(undefined), false);
  });

  await test("the vox adapter's capability table per role", () => {
    // DECLARED CHANGE (VP 18/12): « Plus de réglages » + « Réglages développeur » now STAY on in lend-voice (the
    // listening fields + the limits still matter); only pronunciations and the exact speed go off with the voice.
    const LEND_OFF = { voiceChoice: false, engineRow: false, presets: false, pace: false, fineScales: [], pronunciations: false, devSpeed: false };
    const cases: [string, VoiceStyleState, { admin: boolean; micTest: boolean }][] = [
      ["tenant, no engine row, no mic", stateOf(viewOf(OPENAI, "openai", "tenant")), { admin: false, micTest: false }],
      ["admin, fine scales, mic", stateOf(viewOf(OPENAI, "openai", "admin")), { admin: true, micTest: true }],
      ["admin, the engine row", engineState(), { admin: true, micTest: true }],
    ];
    for (const [name, st, viewer] of cases) {
      const lead = voxCapabilities(st, viewer, "lead");
      assert.deepEqual(lead, voxCapabilities(st, viewer), `${name}: "lead" = the adapter's table unchanged (the default)`);
      assert.equal("voiceChoice" in lead, false, `${name}: lead never sets voiceChoice (absent = on)`);
      const lend = voxCapabilities(st, viewer, "voice");
      // The two sections show in lend-voice iff the view carries their values (vox-more.ts), whatever lead shows.
      const sections = { moreSettings: !!st.more, developer: !!st.more };
      assert.deepEqual(lend, { ...lead, ...LEND_OFF, ...sections }, `${name}: lend-voice = lead with the voice controls off, nothing else changed`);
      assert.equal(lend.languageRow, true, `${name}: the call language stays`);
      assert.equal(lend.micTest, viewer.micTest, `${name}: the mic test follows the page's rule in both roles`);
    }
    // Presence control: the lead table really has the controls on (else the lend table proves nothing).
    const lead = voxCapabilities(engineState(), { admin: true, micTest: true }, "lead");
    assert.deepEqual([lead.engineRow, lead.pace, lead.developer], [true, true, true]);
    const fine = voxCapabilities(stateOf(viewOf(OPENAI, "openai", "admin")), { admin: true, micTest: true }, "lead");
    assert.deepEqual([fine.fineScales.length > 0, fine.moreSettings], [true, true]);
  });

  await test("the module per role: lead shows every voice control; lend-voice only the language, the mic and its line", async () => {
    // Two states between them turn every vox control on in lead: the engine row (the engine choice) and the fine
    // scales (the admin's openai view); each role's HTML is both renders.
    const states = [engineState(), stateOf(viewOf(OPENAI, "openai", "admin"))];
    const st = states[0];
    const markers: Record<string, RegExp> = {
      engine: /data-voice-engine(?!-)/,
      cards: /data-voice-id="/,
      listen: /data-voice-listen="/,
      listenHint: /data-voice-listen-hint/,
      pace: /data-vm-pace(?!-)/,
      moreSettings: /data-vm-disclosure="more"/,
      developer: /data-vm-disclosure="developer"/,
    };
    const lead = states.map((x) => renderRole(x, "lead")).join("");
    const lend = states.map((x) => renderRole(x, "voice")).join("");
    // DECLARED CHANGE (VP 18/12): « Plus de réglages » + « Réglages développeur » STAY in lend-voice when the view
    // carries their values (the listening fields + the limits); every voice control still goes.
    const KEPT_IN_LEND = new Set(["moreSettings", "developer"]);
    const lendKeeps = states.some((x) => !!x.more);
    for (const [k, re] of Object.entries(markers)) {
      assert.match(lead, re, `lead: ${k} present`);
      if (KEPT_IN_LEND.has(k) && lendKeeps) assert.match(lend, re, `lend-voice: ${k} kept (VP 18/12)`);
      else assert.doesNotMatch(lend, re, `lend-voice: ${k} absent`);
    }
    if (lendKeeps) {
      // Inside them, lend-voice still hides pronunciations and the exact speed. A server render can't open a
      // disclosure, so DisclosurePrimed mounts their content (closed) for these checks.
      const { DisclosurePrimed } = await import("../../components/voice-module/Disclosure");
      const { voxDevFields } = await import("../../components/voice-module-adapters/vox-more");
      const primedRole = (x: VoiceStyleState, role: ConnectorMode) => {
        const p = voxModuleProps(x, CHOICE, SAMPLES, { admin: true, micTest: true, labels: LABELS }, role);
        return renderToStaticMarkup(
          createElement(DisclosurePrimed.Provider, { value: true }, createElement(VoiceModule, { locale: "fr", onChange: () => {}, startTest: async () => fakeSession, ...p, devFields: voxDevFields(p.speedKind) })),
        );
      };
      const withMore = states.find((x) => !!x.more)!;
      const lead = primedRole(withMore, "lead");
      const lend = primedRole(withMore, "voice");
      assert.doesNotMatch(lend, /data-vm-field="pronunciations"/, "lend-voice: no pronunciations");
      assert.doesNotMatch(lend, /data-vm-dev="speed"/, "lend-voice: no exact speed");
      assert.match(lend, /data-vm-dev="limit"/, "presence: lend-voice DOES draw the limits (so the speed check reads a drawn panel)");
      assert.match(lead, /data-vm-dev="speed"/, "presence: lead draws the exact speed");
    }
    assert.doesNotMatch(lead, /data-vm-presets/, "presets: vox has none in either role (step 2)");
    for (const [name, html] of [["lead", lead], ["lend-voice", lend]] as const) {
      assert.match(html, /data-voice-language(?!-)/, `${name}: the call-language row`);
      assert.match(html, /data-vm-test(?!-)/, `${name}: the mic test card`);
    }
    assert.doesNotMatch(lead, /data-voice-choice-note/, "lead: no lend-voice line");
    assert.match(lend, /data-voice-choice-note="lendVoice"/, "lend-voice: the line");
    // VP: the line is the panel's only content: body text (--vm-text, text-sm) in a bordered box, role="note",
    // never the muted footnote style.
    const box = /<p role="note" data-voice-choice-note="lendVoice" class="([^"]+)">/.exec(lend);
    assert.ok(box, "the line is a role=note paragraph");
    for (const c of ["border", "border-[var(--vm-border)]", "bg-[var(--vm-surface)]", "rounded-2xl", "text-sm", "text-[var(--vm-text)]"]) assert.ok(box![1].split(" ").includes(c), `the box carries ${c}`);
    assert.ok(!box![1].includes("--vm-muted") && !box![1].split(" ").includes("text-xs"), "not the muted footnote style");
    assert.ok(lend.includes("Dans ce rôle, Tamara lit les réponses de votre agent avec une voix unique. Le choix de la voix arrive bientôt."), "fr");
    assert.ok(renderRole(st, "voice", "en").includes("In this role, Tamara reads your agent&#x27;s replies with a single voice. Voice choice is coming soon."), "en");
    const he = renderRole(st, "voice", "he");
    assert.ok(he.includes("בתפקיד זה, Tamara מקריאה את התשובות של הסוכן שלכם בקול אחד. בחירת הקול תגיע בקרוב."), "he (Latin « Tamara »)");
    // Nothing of the engine's lines either.
    assert.doesNotMatch(lend, /data-voice-engine-status|data-voice-auto-means|data-voice-note/, "lend-voice: no engine / voice line");
  });

  await test("the module: voiceChoice false keeps a site's LISTENING settings (patience, barge-in, noise) and the mic", () => {
    const caps: VoiceModuleCapabilities = { engineRow: false, languageRow: false, presets: false, pace: false, fineScales: [], moreSettings: false, developer: false, admin: false, micTest: true, voiceChoice: false, patience: true, bargeIn: true, noise: true };
    const value: VoiceModuleDraft = { engineId: null, language: null, voiceId: "liat", preset: null, pace: null, scales: {}, patience: 3, bargeIn: true, noiseReduction: 5 };
    const voices = [{ id: "liat", name: "Liat", gender: "female" as const, featured: true, sampleUrl: "/s/liat" }];
    const html = render({ capabilities: caps, voices, value, voiceChoiceNote: "lendVoice" });
    assert.match(html, /data-vm-disclosure="more"/, "« Plus de réglages » holds the listening settings");
    assert.match(html, /data-vm-test(?!-)/, "the mic");
    assert.doesNotMatch(html, /data-voice-id=|data-voice-listen=/, "no card, no « Écouter »");
    // Presence control: the same props with voiceChoice absent → the cards (reception's default).
    const { voiceChoice: _off, ...on } = caps;
    void _off;
    const shown = render({ capabilities: on, voices, value, voiceChoiceNote: "lendVoice" });
    assert.match(shown, /data-voice-id="liat"/, "absent voiceChoice = the cards");
    assert.doesNotMatch(shown, /data-voice-choice-note/, "and no lend line, even if a note is passed");
  });

  await test("lend-voice edits: only the language applies; the pick is kept; a hidden control is refused", () => {
    const st = stateOf(viewOf(OPENAI, "openai", "tenant"));
    for (const e of [{ kind: "voice" }, { kind: "pace" }, { kind: "paceReset" }, { kind: "engine" }, { kind: "scale", key: "warmth" }] as VoiceModuleEdit[]) {
      assert.equal(voxAcceptsEdit("voice", e), false, `lend-voice refuses ${e.kind}`);
      assert.equal(voxAcceptsEdit("lead", e), true, `lead accepts ${e.kind}`);
    }
    assert.equal(voxAcceptsEdit("voice", { kind: "language" }), true);
    assert.equal(edit(st, { voiceId: "noam" }, { kind: "voice" }, "voice"), st, "a voice edit in lend-voice: the state unchanged");
    assert.equal(edit(st, { pace: 4 }, { kind: "pace" }, "voice"), st, "a pace edit in lend-voice: the state unchanged");
    const en = edit(st, { language: "en" }, { kind: "language" }, "voice");
    assert.equal(en.draft.language, "en", "the language applies");
    assert.equal(en.draft.pick, "liat", "the pick is kept (no equivalent pre-selected)");
  });

  await test("round-trip: lend-voice → save → no voice key in the PATCH; back to lead → the stored voice selected", async () => {
    const v = viewOf(OPENAI, "openai", "tenant");
    const start = stateOf(v);
    // A role flip alone writes nothing, in either role.
    assert.equal(voxSaveBody(start, start.draft, [], "voice"), null);
    assert.equal(voxSaveBody(start, start.draft, [], "lead"), null);
    // In lead the owner picks another voice and moves the pace (unsaved), then flips the role to lend-voice.
    let s = edit(start, { voiceId: "noam" }, { kind: "voice" });
    s = edit(s, { pace: 4 }, { kind: "pace" });
    const leadEdits: VoiceModuleEdit[] = [{ kind: "voice" }, { kind: "pace" }];
    assert.deepEqual(Object.keys(voxSaveBody(s, s.draft, leadEdits, "lead")!.profile).sort(), ["style", "voiceId"], "presence control: lead would send them");
    assert.equal(voxSaveBody(s, s.draft, leadEdits, "voice"), null, "lend-voice: the lead edits alone → nothing to send");
    // In lend-voice the owner changes the call language, then saves.
    s = edit(s, { language: "en" }, { kind: "language" }, "voice");
    const edits: VoiceModuleEdit[] = [...leadEdits, { kind: "language" }];
    const sent: Record<string, unknown>[] = [];
    const answer = viewOf(stored({ engine: "openai", style: { speed: 3, warmth: 4 }, language: { preferred: "en" } }), "openai", "tenant");
    const io: VoiceStyleIO = { saveVoice: async (_id, b) => (sent.push(b as Record<string, unknown>), { status: 200, body: answer }), fetchVoiceView: async () => assert.fail("no GET") };
    const after = await saveVoxVoice(s, edits, { io, connectorId: "c-mock", role: "voice" });
    assert.equal(sent.length, 1, "one PATCH");
    assert.deepEqual(sent[0], { profile: { language: { preferred: "en" } }, engineTag: v.engineTag, ifMatch: v.ifMatch }, "the language only");
    const flat = JSON.stringify(sent[0]);
    for (const k of ["voiceId", "style", "engineOption", "noam"]) assert.ok(!flat.includes(k), `no ${k} in the body`);
    // Back to lead: the stored voice (liat) is the selected card; the pace / fine scales are the stored ones.
    assert.ok(after);
    const lead = voxModuleProps(after!, CHOICE, SAMPLES, { admin: false, micTest: false, labels: LABELS }, "lead");
    assert.equal(lead.value.voiceId, "liat", "the stored voice");
    assert.equal(lead.value.pace, 3, "the stored pace");
    const { VoiceModule } = await import("../../components/voice-module/VoiceModule");
    const html = renderToStaticMarkup(createElement(VoiceModule, { locale: "fr", onChange: () => {}, ...lead }));
    assert.match(html, /aria-checked="true" aria-label="Liat, Féminine" data-voice-id="liat"/, "the card of the stored voice is checked");
    assert.match(html, /aria-checked="false" aria-label="Noam, Masculine" data-voice-id="noam"/, "the voice picked before the flip is not");
  });

  await test("lend-voice after an UNSAVED lead engine change: the body is the STORED engine's (its engineTag, no engineOption, the language only)", async () => {
    const st = engineState();
    assert.equal(st.engine!.savedOption, "auto", "fixture: the stored option");
    const storedTag = MOCK_BY_OPTION[OPT_A].byLanguage.en!.engineTag;
    const unsavedTag = MOCK_BY_OPTION[OPT_B].byLanguage.en!.engineTag;
    assert.notEqual(storedTag, unsavedTag, "fixture: the two engines' tags differ (else the test proves nothing)");
    // Lead: the owner picks the other engine (unsaved), then flips the role to lend-voice.
    let s = edit(st, { engineId: OPT_B }, { kind: "engine" });
    assert.equal(s.engine!.option, OPT_B);
    // Lend-voice shows the STORED engine's call languages (OPT_B speaks no he; the stored engine does).
    const lendProps = voxModuleProps(s, CHOICE, SAMPLES, { admin: true, micTest: true, labels: LABELS }, "voice");
    assert.deepEqual(lendProps.languages!.map((l) => l.id), ["fr", "en", "he"], "the stored engine's languages");
    assert.equal(lendProps.engines, undefined, "no engine row");
    // Lend-voice: the language to en, then the editor's save.
    s = edit(s, { language: "en" }, { kind: "language" }, "voice");
    assert.equal(s.draft.language, "en");
    const edits: VoiceModuleEdit[] = [{ kind: "engine" }, { kind: "language" }];
    // Presence control: in lead the same state would send the unsaved engine (its option and its tag).
    const leadBody = voxSaveBody(s, s.draft, edits, "lead");
    assert.ok(leadBody && "engineOption" in leadBody && leadBody.engineOption === OPT_B && leadBody.engineTag === unsavedTag, "lead: the unsaved engine travels");
    const sent: Record<string, unknown>[] = [];
    const io: VoiceStyleIO = { saveVoice: async (_id, b) => (sent.push(b as Record<string, unknown>), { status: 200, body: st.view }), fetchVoiceView: async () => assert.fail("no GET") };
    const after = await saveVoxVoice(s, edits, { io, connectorId: "c-mock", role: "voice" });
    assert.equal(sent.length, 1, "one PATCH");
    assert.deepEqual(sent[0], { profile: { language: { preferred: "en" } }, engineTag: storedTag, ifMatch: st.view.ifMatch }, "the stored engine's tag, the language only");
    assert.ok(!("engineOption" in sent[0]), "no engineOption");
    // The answer: the engine state rebuilt on the stored option.
    assert.equal(after!.engine!.option, "auto", "the unsaved engine choice is gone after the save");
  });

  await test("a role flip without a save: back to lead, the controls show again with the draft as it was", () => {
    const st = stateOf(viewOf(OPENAI, "openai", "tenant"));
    const p = (role: ConnectorMode) => voxModuleProps(st, CHOICE, SAMPLES, { admin: false, micTest: false, labels: LABELS }, role);
    assert.deepEqual(p("voice").voices, [], "lend-voice: no card");
    assert.deepEqual(p("lead").value, p("voice").value, "the same draft under both roles (nothing reset, nothing written)");
    assert.equal(p("lead").value.voiceId, "liat");
    assert.ok(p("lead").voices.length > 0, "lead: the cards again");
  });

  console.log(`\n${passed} lend-voice tests passed`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
