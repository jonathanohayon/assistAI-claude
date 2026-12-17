// Q3 (VP 17/12, items 5 and 9) on the ONE voice module, each with its presence control:
//   5a  one line per preset chip (fr / en / he, no supplier name): the chip's NAME stays its name, the line is its
//       description;
//   5b  the pace slider: five labelled stops, the native range's keys (arrows / Home / End), the value announced as
//       the stop's word (aria-valuetext), « Personnalisé » for an exact speed;
//   5c  with `saved`: the DISCLOSURES' « Modifié » mark (VP 17/12: none on Style) and each changed control's own « Réinitialiser » (to the SAVED
//       value, with the control's own edit kind; the pace keeps its own reset → Normal); reception's adapter turns a
//       reset into the saved voice's values;
//   5d/e a control the engine does not set (VP's post-Q3 rework): its slot collapses to JUST one sentence (a short
//       height transition, none under reduced motion; none on mount); the hidden controls of ONE section share ONE
//       sentence built from the set (1 / 2 / 3 forms, fr / en / he); « Plus de réglages » stays; vox's
//       adapter computes the hidden list from the view; GATE: the sentences render ONLY with capabilities.engineRow
//       (a reception owner on a Grok / Gemini account: none, fr / en / he; vox engineRow off + engineHidden: none;
//       on: the sentence); planted mutant: the gate removed (the section given engineHidden directly) → RED;
//   9   nothing of the « Écouter » player and nothing of the admin chunk loads on mount: the player module arrives on
//       the first « Écouter » (require.cache), the admin loader runs on the developer disclosure's FIRST open only
//       (once), with the module's loading line drawn by the fallback; presence: DisclosurePrimed mounts it → called.
// Mock data only (example ids, /mock/ urls). Run with:  npx tsx scripts/tests/voice-module-q3-style.test.ts
import "./lib/voice-order-harness";

import assert from "node:assert/strict";
import Module from "node:module";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { DOM_ERRORS, fire, installDom, type FakeElement } from "./lib/voice-states-dom";

const ROOT = new URL("../../", import.meta.url).pathname;
const doc = installDom();
const req = Module.createRequire(import.meta.url);

let failed = 0;
async function test(name: string, fn: () => Promise<void> | void) {
  try {
    await fn();
    console.log(`  ✓ ${name}`);
  } catch (e) {
    failed++;
    console.log(`  ✗ ${name}\n    ${e instanceof Error ? e.message.split("\n").join("\n    ") : String(e)}`);
  }
}

const SUPPLIERS = /openai|gemini|google|grok|xai|elevenlabs|cartesia|azure|deepgram|anthropic|gpt/i;

async function main() {
  console.log("voice module × Q3 (items 5 + 9)");
  const React = req("react") as typeof import("react");
  const { act, createElement: h } = React;
  const { createRoot } = req("react-dom/client") as typeof import("react-dom/client");
  const { renderToStaticMarkup } = req("react-dom/server") as typeof import("react-dom/server");
  const { STYLE_MESSAGES } = req("../../components/voice-module/style-messages") as typeof import("../../components/voice-module/style-messages");
  const { StyleSection } = req("../../components/voice-module/StyleSection") as typeof import("../../components/voice-module/StyleSection");
  const { PaceSlider } = req("../../components/voice-module/PaceSlider") as typeof import("../../components/voice-module/PaceSlider");
  const { PACE_VALUE_KEYS } = req("../../components/voice-module/style-edits") as typeof import("../../components/voice-module/style-edits");
  const { PACE_WORD_KEYS } = req("../../components/voice-module/style-messages") as typeof import("../../components/voice-module/style-messages");
  const sd = req("../../components/voice-module/saved-diff") as typeof import("../../components/voice-module/saved-diff");
  const { STYLE_PRESET_IDS } = req("../../components/voice-module/types") as typeof import("../../components/voice-module/types");
  type Caps = import("../../components/voice-module/types").VoiceModuleCapabilities;
  type Draft = import("../../components/voice-module/types").VoiceModuleDraft;
  type Edit = import("../../components/voice-module/types").VoiceModuleEdit;

  const CAPS: Caps = {
    engineRow: false,
    languageRow: false,
    presets: true,
    pace: true,
    fineScales: ["warmth", "emotion"],
    moreSettings: true,
    developer: true,
    admin: true,
    micTest: false,
    patience: true,
    bargeIn: true,
    languageLock: true,
    noise: true,
    keyTerms: true,
    pronunciations: true,
    devLimits: true,
    devSpeed: true,
  };
  const SAVED: Draft = {
    engineId: null,
    language: null,
    voiceId: "v-mock",
    preset: "warm",
    pace: 2,
    scales: { warmth: 2, emotion: 3 },
    patience: 3,
    bargeIn: true,
    languageLock: false,
    noiseReduction: 8,
    keyTerms: ["mock-term"],
    pronunciations: [{ term: "MOCK", sayAs: "mock" }],
    dev: { limits: { minInterruptionMs: 400, idleHangupSec: 20, maxDurationMin: 10 }, speed: null },
  };
  const DEV_DATA = {
    limitRanges: { minInterruptionMs: { min: 100, max: 2000, step: 50, unit: "ms" as const }, idleHangupSec: { min: 5, max: 120, step: 5, unit: "s" as const }, maxDurationMin: { min: 1, max: 60, step: 1, unit: "min" as const } },
    speedRange: { min: 0.5, max: 2 },
  };
  const html = (p: Partial<import("../../components/voice-module/StyleSection").StyleSectionProps>) =>
    renderToStaticMarkup(h(StyleSection, { locale: "fr", capabilities: CAPS, value: SAVED, onChange: () => {}, devFields: DEV_DATA, ...p }));

  // ── 5a ────────────────────────────────────────────────────────────────────────────────────────────────────────
  await test("5a: one line per preset chip, fr / en / he, plain words, no supplier; the chip's name stays its name", () => {
    for (const l of ["fr", "en", "he"] as const) {
      const m = STYLE_MESSAGES[l];
      for (const id of STYLE_PRESET_IDS) {
        const line = m.presetHint[id];
        assert.ok(line && line.length >= 10 && line.length <= 80, `${l} ${id}: one short line (« ${line} »)`);
        assert.doesNotMatch(line, SUPPLIERS, `${l} ${id}: no supplier name`);
        assert.ok(!/\n/.test(line), `${l} ${id}: one line`);
      }
      assert.equal(new Set(Object.values(m.presetHint)).size, 4, `${l}: four different lines`);
      for (const line of Object.values(m.presetHint)) assert.doesNotMatch(line, /client|caller|מתקשר/i, `${l}: no « le client » (wrong on vox, VP 17/12)`);
    }
    assert.deepEqual(STYLE_MESSAGES.fr.presetHint, { warm: "Une voix douce et accueillante.", professional: "Un ton net et courtois, qui va droit au but.", dynamic: "Une voix pleine d'énergie et d'entrain.", calm: "Une voix tranquille, qui prend son temps." }, "VP's wording, verbatim");
    const out = html({});
    for (const id of STYLE_PRESET_IDS) {
      const chip = new RegExp(`<button[^>]*data-id="${id}"[^>]*aria-labelledby="([^"]+)"[^>]*aria-describedby="([^"]+)"`).exec(out);
      assert.ok(chip, `${id}: labelled by its name, described by its line`);
      assert.match(out, new RegExp(`id="${chip[1]}">${STYLE_MESSAGES.fr.preset[id]}</span>`), `${id}: the name span holds the name only`);
      assert.match(out, new RegExp(`id="${chip[2]}"[^>]*>${STYLE_MESSAGES.fr.presetHint[id].replace(/'/g, "&#x27;")}</span>`), `${id}: the line`);
    }
    // Presence: presets off → no line in the markup.
    assert.doesNotMatch(html({ capabilities: { ...CAPS, presets: false } }), /data-vm-preset-hint/, "presets off → no line");
  });

  // ── 5b ────────────────────────────────────────────────────────────────────────────────────────────────────────
  await test("5b: pace — 5 labelled stops, arrows / Home / End are value keys, aria-valuetext = the stop's word (fr / en / he)", () => {
    for (const k of ["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End"]) assert.ok(PACE_VALUE_KEYS.has(k), `${k} moves the slider`);
    assert.ok(!PACE_VALUE_KEYS.has("Tab"), "presence: Tab is not a value key");
    for (const l of ["fr", "en", "he"] as const) {
      const m = STYLE_MESSAGES[l];
      for (let n = 0; n < 5; n++) {
        const out = renderToStaticMarkup(h(PaceSlider, { label: m.paceLabel, words: m.pace, resetLabel: m.paceReset, value: n, onPace: () => {}, onReset: () => {} }));
        const input = /<input[^>]*type="range"[^>]*>/.exec(out)?.[0] ?? "";
        assert.match(input, /min="0"/);
        assert.match(input, /max="4"/);
        assert.match(input, /step="1"/);
        const word = m.pace[PACE_WORD_KEYS[n]];
        assert.ok(input.includes(`aria-valuetext="${word}"`), `${l} notch ${n}: announced « ${word} » (${input})`);
        assert.equal((out.match(/h-3 w-0\.5|h-2 w-px/g) ?? []).length, 5, `${l}: five stops drawn`);
        for (const w of [m.pace.very_slow, m.pace.normal, m.pace.very_fast]) assert.ok(out.includes(`>${w}<`), `${l}: the stop label « ${w} » is written`);
      }
      const custom = renderToStaticMarkup(h(PaceSlider, { label: m.paceLabel, words: m.pace, resetLabel: m.paceReset, value: 3, custom: true, onPace: () => {}, onReset: () => {} }));
      assert.ok(custom.includes(`aria-valuetext="${m.pace.custom}"`), `${l}: an exact speed is announced « ${m.pace.custom} »`);
    }
  });

  // ── 5c ────────────────────────────────────────────────────────────────────────────────────────────────────────
  await test("5c: changed controls → their section's « Modifié » + each one's « Réinitialiser » (to SAVED); none when equal", () => {
    assert.equal(sd.changedControls(SAVED, SAVED, CAPS).size, 0, "draft = saved → nothing changed");
    assert.equal(sd.changedControls({ ...SAVED, preset: "calm" }, undefined, CAPS).size, 0, "no saved → nothing compared");
    const clean = html({ saved: SAVED });
    assert.doesNotMatch(clean, /data-vm-modified|data-vm-reset/, "equal → no mark, no reset");
    // Unset vs shown default: an unset scale / field is its default on screen, not a change.
    assert.equal(sd.changedControls({ ...SAVED, scales: { emotion: 3 } }, SAVED, CAPS).size, 0, "warmth unset = its default stop 2 = saved 2");
    // Style.
    const presetEdit = { ...SAVED, preset: "dynamic" as const };
    const a = html({ saved: SAVED, value: presetEdit });
    assert.match(a, /data-vm-reset="preset"[^>]*aria-label="Réinitialiser Style"/, "the style's own reset, named");
    assert.doesNotMatch(a, /data-vm-modified/, "VP 17/12: NO « Modifié » on Style (its reset already says where); none elsewhere");
    // The pace: keeps its OWN reset only (→ Normal), no second one, no mark.
    const paceEdit = html({ saved: SAVED, value: { ...SAVED, pace: 4 } });
    assert.doesNotMatch(paceEdit, /data-vm-modified/, "no Style mark on a pace change either");
    assert.match(paceEdit, /data-vm-pace-reset/, "the pace's own « Réinitialiser » (today's)");
    assert.doesNotMatch(paceEdit, /data-vm-reset="pace"/, "no saved-value reset on the pace");
    // « Plus de réglages »: a scale and each field.
    const more = html({ saved: SAVED, value: { ...SAVED, scales: { warmth: 4, emotion: 3 }, patience: 1, bargeIn: false, languageLock: true, noiseReduction: 2, keyTerms: [], pronunciations: [] } });
    assert.match(more, /aria-expanded="false"[^>]*>[\s\S]{0,200}Plus de réglages<\/span><span data-vm-modified="more"/, "the mark in the disclosure's button");
    for (const k of ["scale.warmth", "patience", "bargeIn", "languageLock", "noise", "keyTerms", "pronunciations"]) assert.match(more, new RegExp(`data-vm-reset="${k}"`), `${k}: its reset`);
    assert.doesNotMatch(more, /data-vm-reset="scale\.emotion"/, "an unchanged scale: no reset");
    // Developer.
    const dev = html({ saved: SAVED, value: { ...SAVED, dev: { ...SAVED.dev, speed: 1.2 } } });
    assert.match(dev, /data-vm-modified="developer"/, "the developer mark");
    assert.deepEqual([...sd.modifiedSections(sd.changedControls({ ...SAVED, dev: { ...SAVED.dev, speed: 1.2 } }, SAVED, CAPS))], ["developer"]);
  });

  await test("5c: « Réinitialiser » emits the SAVED value with the control's own edit kind; reception's adapter maps it back", () => {
    const edits: Array<[Draft, Edit]> = [];
    const value: Draft = { ...SAVED, preset: "calm", scales: { warmth: 0, emotion: 3 }, patience: 5, keyTerms: ["other"] };
    const tree = StyleSection({ locale: "fr", capabilities: CAPS, value, onChange: (n, e) => edits.push([n, e]), saved: SAVED, devFields: DEV_DATA });
    const buttons: Array<Record<string, unknown>> = [];
    const walk = (n: unknown): void => {
      if (Array.isArray(n)) return n.forEach(walk);
      if (!React.isValidElement(n)) return;
      const el = n as React.ReactElement<Record<string, unknown>>;
      if (typeof el.type === "string") {
        if (el.props["data-vm-reset"]) buttons.push(el.props);
        walk(el.props.children);
      } else if (typeof el.type === "function" && !/Disclosure|CollapseSlot|KeyTermsField|PronunciationsField|RangeField|ToggleField$/.test(el.type.name)) walk((el.type as (p: unknown) => unknown)(el.props));
      else {
        for (const v of Object.values(el.props)) if (React.isValidElement(v)) walk(v);
        walk(typeof el.props.children === "function" ? null : el.props.children);
      }
    };
    walk(tree);
    const ids = buttons.map((b) => b["data-vm-reset"]);
    assert.deepEqual(ids.sort(), ["keyTerms", "patience", "preset", "scale.warmth"], `the changed controls' resets (${ids.join(", ")})`);
    for (const b of buttons) (b.onClick as () => void)();
    const byKind = Object.fromEntries(edits.map(([n, e]) => [e.kind === "scale" ? `scale.${e.key}` : e.kind, n]));
    assert.equal(byKind.preset.preset, "warm");
    assert.equal(byKind["scale.warmth"].scales.warmth, 2);
    assert.equal(byKind.patience.patience, 3);
    assert.deepEqual(byKind.keyTerms.keyTerms, ["mock-term"]);
    // Reception: the reset edit through the real adapter gives the saved voice's own values back.
    const { receptionApply, receptionDraft } = req("../../components/voice-module-adapters/reception") as typeof import("../../components/voice-module-adapters/reception");
    const { CLIENT_DEFAULT_VOICE, mergeClientVoice } = req("../../components/bricks/voice/voice-client") as typeof import("../../components/bricks/voice/voice-client");
    const savedVoice = CLIENT_DEFAULT_VOICE;
    const edited = mergeClientVoice(savedVoice, { patience: 1, style: "dynamic", keyTerms: ["x-mock"] } as never);
    assert.ok(edited.ok, "the edited voice merges");
    const recSaved = receptionDraft(savedVoice);
    let cur = edited.value;
    for (const key of ["patience", "preset", "keyTerms"] as const) {
      const r = sd.resetToSaved(receptionDraft(cur), recSaved, key);
      assert.ok(r, `${key}: a reset`);
      const out = receptionApply(cur, r[0], r[1], {});
      assert.ok(out.ok, `${key}: applied`);
      cur = out.value;
    }
    assert.equal(cur.patience, savedVoice.patience, "patience back to the saved");
    assert.equal(cur.style, savedVoice.style, "style back to the saved");
    assert.deepEqual(cur.keyTerms, savedVoice.keyTerms, "key terms back to the saved");
  });

  // ── 5d / 5e (VP's post-Q3 rework: collapse to the sentence; one sentence per section, built from the hidden set) ──
  await test("5d/e: the hidden controls of a section → ONE sentence built from the set (fr / en / he; 1, 2, 3)", () => {
    const { engineHiddenSentence } = req("../../components/voice-module/style-messages") as typeof import("../../components/voice-module/style-messages");
    for (const l of ["fr", "en", "he"] as const) for (const k of ["pace", "warmth", "emotion"] as const) assert.equal(engineHiddenSentence(l, [k]), STYLE_MESSAGES[l].engineHidden[k], `${l} ${k}: one → its own sentence`);
    // VP's two-control wording, verbatim (order-free input: the module's order).
    assert.equal(engineHiddenSentence("fr", ["emotion", "warmth"]), "Ce moteur ne règle ni la chaleur ni l'expressivité de la voix.");
    assert.equal(engineHiddenSentence("en", ["warmth", "emotion"]), "This engine doesn't adjust the voice's warmth or expressiveness.");
    assert.equal(engineHiddenSentence("he", ["warmth", "emotion"]), "במנוע הזה לא ניתן לכוונן את חום הקול ואת ההבעה שלו.");
    // The three-control form (generated; not reachable today: the pace is in another section).
    assert.equal(engineHiddenSentence("fr", ["pace", "warmth", "emotion"]), "Ce moteur ne règle ni le rythme de parole, ni la chaleur, ni l'expressivité de la voix.");
    assert.equal(engineHiddenSentence("en", ["pace", "warmth", "emotion"]), "This engine doesn't adjust the voice's speaking pace, warmth or expressiveness.");
    assert.equal(engineHiddenSentence("he", ["pace", "warmth", "emotion"]), "במנוע הזה לא ניתן לכוונן את קצב הדיבור, את חום הקול ואת ההבעה שלו.");
    // Built from the set: a planted noun change shows in the sentence (no hard-coded pair).
    const saved = STYLE_MESSAGES.fr.engineHiddenNoun.warmth;
    STYLE_MESSAGES.fr.engineHiddenNoun.warmth = "la tiédeur";
    try {
      assert.equal(engineHiddenSentence("fr", ["warmth", "emotion"]), "Ce moteur ne règle ni la tiédeur ni l'expressivité de la voix.", "presence: the sentence follows the nouns");
    } finally {
      STYLE_MESSAGES.fr.engineHiddenNoun.warmth = saved;
    }
    assert.equal(engineHiddenSentence("fr", []), "", "none → nothing");
  });

  await test("5d/e: the slot holds JUST its sentence (no held height); both scales hidden → ONE sentence; « Plus de réglages » stays", () => {
    const vox: Caps = { ...CAPS, presets: false, patience: false, bargeIn: false, languageLock: false, noise: false, keyTerms: false, pronunciations: false, developer: false };
    const count = (out: string) => (out.match(/data-vm-engine-hidden=/g) ?? []).length;
    const all = html({ capabilities: vox, engineHidden: [] });
    assert.match(all, /data-vm-slot="pace"[\s\S]*data-vm-slot="fine"/, "slots, given engineHidden");
    assert.equal(count(all), 0, "presence: nothing hidden → no sentence");
    const none = html({ capabilities: { ...vox, pace: false, fineScales: [], moreSettings: false }, engineHidden: ["pace", "warmth", "emotion"] });
    assert.match(none, /data-vm-slot="pace" data-vm-slot-state="hidden"><p role="note" data-vm-engine-hidden="pace"[^>]*>Ce moteur ne règle pas le rythme de parole\.<\/p><\/div>/, "the pace slot holds JUST its sentence");
    assert.doesNotMatch(none, /<div data-vm-slot="[^"]*"[^>]*style=|min-height/, "no held height on any slot");
    assert.match(none, /data-vm-disclosure="more"/, "« Plus de réglages » stays while it holds the sentence (no disappearing section)");
    assert.match(none, /data-vm-engine-hidden="warmth emotion"[^>]*>Ce moteur ne règle ni la chaleur ni l&#x27;expressivité de la voix\.</, "ONE combined sentence for the section");
    assert.equal(count(none), 2, "two sentences: one per section (Style: pace; « Plus de réglages »: warmth + emotion)");
    assert.doesNotMatch(none, /data-vm-scale=|data-vm-pace[ >]/, "the controls themselves are absent");
    // Presence for « ONE sentence »: one hidden scale → its own sentence, placed before the shown one.
    const mixed = html({ capabilities: { ...vox, fineScales: ["emotion"] }, engineHidden: ["warmth"] });
    assert.match(mixed, /data-vm-engine-hidden="warmth"[^>]*>Ce moteur ne règle pas la chaleur de la voix\.<[\s\S]*data-vm-scale="emotion"/, "one hidden → the single sentence, in place");
    assert.doesNotMatch(html({ capabilities: vox, engineHidden: ["warmth"] }), /data-vm-engine-hidden/, "shown → no sentence");
    assert.doesNotMatch(html({}), /data-vm-slot/, "reception (no engineHidden): no slot");
  });

  await test("5d: an engine change COLLAPSES the slot to its sentence: a short height transition, none under reduced motion", async () => {
    const { collapseFrames, COLLAPSE_MS } = req("../../components/voice-module/CollapseSlot") as typeof import("../../components/voice-module/CollapseSlot");
    assert.deepEqual(collapseFrames(124, 16, false), { start: "124px", end: "16px" });
    assert.equal(collapseFrames(124, 16, true), null, "reduced motion → no transition");
    assert.equal(collapseFrames(0, 16, false), null, "never measured → none");
    assert.ok(COLLAPSE_MS > 0 && COLLAPSE_MS <= 250, "short");
    const proto = Object.getPrototypeOf(doc.createElement("div")) as { getBoundingClientRect: () => DOMRect };
    const real = proto.getBoundingClientRect;
    // The pace slot's natural height: 124 with the slider, 16 with the sentence.
    proto.getBoundingClientRect = function (this: FakeElement) {
      const slot = this.getAttribute?.("data-vm-slot") === "pace";
      return { ...real.call(this), height: slot ? (this.querySelector("[data-vm-pace]") ? 124 : 16) : 0 } as DOMRect;
    };
    const g = globalThis as unknown as { matchMedia?: (q: string) => { matches: boolean } };
    const mm = g.matchMedia;
    try {
      for (const reduce of [false, true]) {
        g.matchMedia = () => ({ matches: reduce });
        const vox: Caps = { ...CAPS, presets: false, fineScales: [], moreSettings: false, developer: false, patience: false, bargeIn: false, languageLock: false, noise: false, keyTerms: false, pronunciations: false };
        const container = doc.createElement("div");
        doc.body.appendChild(container);
        const root = createRoot(container as never);
        const transitions: string[] = [];
        const draw = (paceOn: boolean) => act(async () => root.render(h(StyleSection, { locale: "fr", capabilities: { ...vox, pace: paceOn }, value: SAVED, onChange: () => {}, engineHidden: paceOn ? [] : ["pace"] })));
        await draw(true);
        const slot = () => container.querySelector('[data-vm-slot="pace"]')!;
        await draw(false);
        // Right after the change: with motion, a height transition 124 → 16 px is running; reduced, none.
        if (slot().style.transition) transitions.push(`${slot().style.transition} ${slot().style.height}`);
        if (reduce) assert.deepEqual(transitions, [], "reduced motion: no transition");
        else assert.ok(transitions.length === 1 && /height/.test(transitions[0]) && /16px/.test(transitions[0]), `a short height transition to the sentence's height (${transitions.join(" | ")})`);
        await act(async () => void (await new Promise((r) => setTimeout(r, COLLAPSE_MS + 100))));
        assert.ok(!slot().style.height && !slot().style.minHeight, "after it: no fixed height (the slot is JUST its sentence)");
        assert.ok(slot().querySelector('[data-vm-engine-hidden="pace"]'), "the sentence");
        await act(async () => root.unmount());
        container.parentNode?.removeChild(container);
      }
      // Presence: on MOUNT nothing transitions (suite 91: no layout shift after first paint).
      g.matchMedia = () => ({ matches: false });
      const container = doc.createElement("div");
      doc.body.appendChild(container);
      const root = createRoot(container as never);
      await act(async () => root.render(h(StyleSection, { locale: "fr", capabilities: { ...CAPS, presets: false, pace: false, fineScales: [], moreSettings: false, developer: false }, value: SAVED, onChange: () => {}, engineHidden: ["pace"] })));
      assert.ok(!container.querySelector('[data-vm-slot="pace"]')!.style.transition, "mount: no transition");
      await act(async () => root.unmount());
      container.parentNode?.removeChild(container);
    } finally {
      proto.getBoundingClientRect = real;
      g.matchMedia = mm;
    }
    assert.deepEqual(DOM_ERRORS.splice(0).map(String), []);
  });

  await test("5d/e: vox's adapter — the controls another engine option sets that the one on screen does not", () => {
    const { voxEngineHidden } = req("../../components/voice-module-adapters/vox") as typeof import("../../components/voice-module-adapters/vox");
    const c = (key: string) => ({ key, inTest: false, stop: 2, isDefault: true, fromPreset: false });
    const entry = (keys: string[]) => ({ controls: keys.map(c) });
    const state = (shown: string[], engine = true) =>
      ({
        view: {
          display: { controls: [c("speed")], languages: [{ code: "fr", isDefault: true }] },
          byLanguage: { fr: entry(["speed"]) },
          engineChoice: engine ? { options: [] } : undefined,
          byOption: engine ? { auto: { byLanguage: { fr: entry(["speed"]) } }, "mock-b": { byLanguage: { fr: entry(["speed", "warmth", "emotion"]) } } } : undefined,
        },
        draft: { language: "fr", languageNote: null, scales: shown.map(c) },
        status: null,
        ...(engine ? { engine: { option: "auto", savedOption: "auto" } } : {}),
      }) as never;
    assert.deepEqual(voxEngineHidden(state(["speed"])), ["warmth", "emotion"], "auto shows speed only; mock-b sets warmth + emotion");
    assert.deepEqual(voxEngineHidden(state(["speed", "warmth", "emotion"])), [], "presence: all shown → none");
    assert.deepEqual(voxEngineHidden(state([])), ["pace", "warmth", "emotion"]);
    assert.deepEqual(voxEngineHidden(state(["speed"], false)), [], "no engine row → none");
  });

  await test("5d/e GATE: the « ce moteur » sentence only where an engine row is visible (module gate + reception owner)", () => {
    const { VoiceModule } = req("../../components/voice-module/VoiceModule") as typeof import("../../components/voice-module/VoiceModule");
    const { receptionModuleProps } = req("../../components/voice-module-adapters/reception") as typeof import("../../components/voice-module-adapters/reception");
    const { CLIENT_DEFAULT_VOICE } = req("../../components/bricks/voice/voice-client") as typeof import("../../components/bricks/voice/voice-client");
    const { tenantVoiceChoice } = req("../../lib/voice/choice") as typeof import("../../lib/voice/choice");
    const { DEFAULT_VOICE } = req("../../lib/voice/contract") as typeof import("../../lib/voice/contract");
    const { engineHiddenSentence } = req("../../components/voice-module/style-messages") as typeof import("../../components/voice-module/style-messages");
    const sentences = (["fr", "en", "he"] as const).flatMap((l) => [...Object.values(STYLE_MESSAGES[l].engineHidden), engineHiddenSentence(l, ["warmth", "emotion"])]);
    const found = (out: string) => sentences.filter((x) => out.includes(x.replace(/'/g, "&#x27;")));
    const mod = (p: Record<string, unknown>) => renderToStaticMarkup(h(VoiceModule, p as never));
    // (1) a reception OWNER on a Grok / Gemini account: no « moteur » sentence, no held slot, fr / en / he — even if
    //     an adapter mistakenly passed engineHidden (reception never does: the module ignores it, engineRow off).
    for (const engine of ["xai", "gemini"] as const) {
      const choice = tenantVoiceChoice({ ...DEFAULT_VOICE, voiceId: "marin" }, engine);
      const p = receptionModuleProps({ value: CLIENT_DEFAULT_VOICE, isAdmin: false, developerMode: false, showPace: true, choice });
      assert.equal(p.capabilities.engineRow, false, "reception: no engine row");
      assert.deepEqual(p.capabilities.fineScales, [], "reception: warmth / emotion not shown");
      for (const locale of ["fr", "en", "he"] as const) {
        const out = mod({ locale, ...p, onChange: () => {}, engineHidden: ["pace", "warmth", "emotion"] });
        assert.deepEqual(found(out), [], `reception owner ${engine} ${locale}: no engine sentence`);
        assert.doesNotMatch(out, /data-vm-engine-hidden|data-vm-slot/, `reception owner ${engine} ${locale}: no held slot`);
      }
    }
    const vox: Caps = { ...CAPS, presets: false, pace: true, fineScales: ["emotion"], developer: false, patience: false, bargeIn: false, languageLock: false, noise: false, keyTerms: false, pronunciations: false };
    const base = { locale: "fr", voices: [], value: SAVED, onChange: () => {}, engines: [{ id: "a", label: "A" }, { id: "b", label: "B" }] };
    // (2) vox, engineRow OFF + engineHidden → nothing (the module's gate).
    const off = mod({ ...base, capabilities: { ...vox, engineRow: false }, engineHidden: ["warmth"] });
    assert.deepEqual(found(off), [], "vox engineRow off: no sentence");
    assert.doesNotMatch(off, /data-vm-slot/, "vox engineRow off: no held slot (a normal absent control)");
    // (3) presence: vox, engineRow ON → the sentence.
    const on = mod({ ...base, capabilities: { ...vox, engineRow: true }, value: { ...SAVED, engineId: "a" }, engineHidden: ["warmth"] });
    assert.deepEqual(found(on), [STYLE_MESSAGES.fr.engineHidden.warmth], "vox engineRow on: the warmth sentence");
    // Planted mutant: the gate removed (engineHidden handed straight to the section, as VoiceModule would without its
    // engineRow check) → case (2) goes RED.
    const mutant = renderToStaticMarkup(h(StyleSection, { locale: "fr", capabilities: { ...vox, engineRow: false }, value: SAVED, onChange: () => {}, engineHidden: ["warmth"] }));
    assert.ok(found(mutant).length > 0, "presence: without the gate the engineRow-off case shows the sentence → RED");
    const src = readFileSync(join(ROOT, "components/voice-module/VoiceModule.tsx"), "utf8");
    assert.match(src, /capabilities\.engineRow && props\.engineHidden \? \{ engineHidden: props\.engineHidden \}/, "the gate is VoiceModule's");
  });

  // ── 9 ─────────────────────────────────────────────────────────────────────────────────────────────────────────
  await test("9: the player module is not in the module's static graph; it loads on the FIRST « Écouter »; the rate is set once, never after play()", async () => {
    const cards = readFileSync(join(ROOT, "components/voice-module/VoiceCards.tsx"), "utf8");
    const staticImports = [...cards.matchAll(/^import (?!type )[^;]*from "([^"]+)";/gm)].map((m) => m[1]);
    assert.ok(!staticImports.includes("./sample-player"), `VoiceCards imports no VALUE from ./sample-player (static: ${staticImports.join(", ")})`);
    assert.match(cards, /import\("\.\/sample-player"\)/, "it loads it with import()");
    const cached = () => Object.keys(req.cache).some((k) => k.endsWith("components/voice-module/sample-player.ts"));
    const { VoiceModule } = req("../../components/voice-module/VoiceModule") as typeof import("../../components/voice-module/VoiceModule");
    assert.equal(cached(), false, "the module graph loaded: the player module is NOT loaded");
    const container = doc.createElement("div");
    doc.body.appendChild(container);
    const root = createRoot(container as never);
    const voices = [
      { id: "v-a", name: "Mock A", gender: "female" as const, sampleUrl: "/mock/a.mp3", featured: true },
      { id: "v-b", name: "Mock B", gender: "male" as const, sampleUrl: "/mock/b.mp3", featured: true },
    ];
    await act(async () => root.render(h(VoiceModule, { locale: "fr", capabilities: { ...CAPS, developer: false }, voices, value: { ...SAVED, voiceId: "v-a" }, onChange: () => {} })));
    assert.equal(cached(), false, "mounted: still not loaded");
    const listen = container.querySelector('[data-voice-listen="v-a"]');
    assert.ok(listen, "« Écouter » on the card");
    const { FakeAudio } = req("./lib/voice-states-dom") as typeof import("./lib/voice-states-dom");
    FakeAudio.played = [];
    await act(async () => fire(listen, "click"));
    for (let i = 0; i < 6; i++) await act(async () => void (await new Promise((r) => setTimeout(r, 0))));
    assert.equal(cached(), true, "the first « Écouter » loaded it");
    assert.deepEqual(FakeAudio.played, ["/mock/a.mp3"], "and played the clicked sample once it arrived");
    await act(async () => root.unmount());
    // The rate: set ONCE when the Audio is made, never re-written after play() (suite 10's presence forces 1 inside
    // play(); Q3's first cut re-applied the rate on each play state and blinded it, CI run 49961768286).
    const made: Array<{ playbackRate: number }> = [];
    const proto = FakeAudio.prototype as unknown as { play: () => Promise<void> };
    const origPlay = proto.play;
    let force = false;
    proto.play = function (this: { playbackRate: number }) {
      if (force) this.playbackRate = 1;
      made.push(this);
      return origPlay.call(this);
    };
    try {
      for (const f of [false, true]) {
        force = false;
        const root3 = createRoot(container as never);
        await act(async () => root3.render(h(VoiceModule, { locale: "fr", capabilities: { ...CAPS, developer: false }, voices, value: { ...SAVED, voiceId: "v-a" }, onChange: () => {}, previewRate: 1.5 })));
        const tap = async () => {
          await act(async () => fire(container.querySelector('[data-voice-listen="v-a"]')!, "click"));
          for (let i = 0; i < 6; i++) await act(async () => void (await new Promise((r) => setTimeout(r, 0))));
        };
        // As suite 10: a first play (the player loaded), stop, then the SAME card again (idle → playing).
        await tap();
        await tap();
        force = f;
        await tap();
        const a = made[made.length - 1];
        assert.equal(a.playbackRate, f ? 1 : 1.5, f ? "presence: a rate forced to 1 inside play() STAYS 1 (the module writes no rate after play)" : "the sample plays at the preview rate 1.5");
        await act(async () => root3.unmount());
      }
    } finally {
      proto.play = origPlay;
    }
    container.parentNode?.removeChild(container);
    assert.deepEqual(DOM_ERRORS.splice(0).map(String), []);
  });

  await test("9: the admin loader runs on the developer disclosure's FIRST open (once), the loading line first; presence: primed → on mount", async () => {
    const { VoiceModule } = req("../../components/voice-module/VoiceModule") as typeof import("../../components/voice-module/VoiceModule");
    const { DisclosurePrimed } = req("../../components/voice-module/Disclosure") as typeof import("../../components/voice-module/Disclosure");
    const { DEV_MESSAGES } = req("../../components/voice-module/dev-fields/dev-messages") as typeof import("../../components/voice-module/dev-fields/dev-messages");
    let calls = 0;
    let resolveLoad: (v: import("../../components/voice-module/types").AdminFieldSet) => void = () => {};
    const load = () => {
      calls++;
      return new Promise<import("../../components/voice-module/types").AdminFieldSet>((r) => (resolveLoad = r));
    };
    const caps: Caps = { ...CAPS, adminEngine: true };
    const settle = async () => {
      for (let i = 0; i < 6; i++) await act(async () => void (await new Promise((r) => setTimeout(r, 0))));
    };
    const container = doc.createElement("div");
    doc.body.appendChild(container);
    const root = createRoot(container as never);
    await act(async () => root.render(h(VoiceModule, { locale: "fr", capabilities: caps, voices: [], value: SAVED, onChange: () => {}, devFields: DEV_DATA, loadAdminFields: load })));
    await settle();
    assert.equal(calls, 0, "mounted (closed): the loader is NOT called");
    assert.equal(container.querySelector("[data-vm-dev-admin]"), null, "no admin block before the first open");
    const button = container.all().find((e) => e.tagName === "button" && e.textContent.trim().startsWith("Réglages développeur"))!;
    await act(async () => fire(button, "click"));
    const loading = container.querySelector("[data-vm-admin-loading]");
    assert.ok(loading && loading.textContent === DEV_MESSAGES.fr.adminLoading, "the first open: the module's loading line at once");
    await settle();
    assert.equal(calls, 1, "the chunk mounted: the loader called once");
    assert.ok(container.querySelector("[data-vm-admin-loading]"), "still loading: the same line");
    await act(async () => resolveLoad({ fields: [{ type: "note", id: "n", text: "N-mock" }] }));
    await settle();
    assert.ok(container.querySelector("[data-vm-admin-described]"), "loaded: the described fields");
    assert.equal(container.querySelector("[data-vm-admin-loading]"), null, "the loading line gone");
    await act(async () => fire(button, "click"));
    await act(async () => fire(button, "click"));
    await settle();
    assert.equal(calls, 1, "closed and reopened: not called again");
    await act(async () => root.unmount());
    // Presence: the same mount primed (as the render units are) calls it without a click → the sensor sees calls.
    calls = 0;
    const root2 = createRoot(container as never);
    await act(async () => root2.render(h(DisclosurePrimed.Provider, { value: true }, h(VoiceModule, { locale: "fr", capabilities: caps, voices: [], value: SAVED, onChange: () => {}, devFields: DEV_DATA, loadAdminFields: load }))));
    await settle();
    assert.equal(calls, 1, "presence: primed → the loader runs on mount, counted");
    await act(async () => root2.unmount());
    container.parentNode?.removeChild(container);
    assert.deepEqual(DOM_ERRORS.splice(0).map(String), []);
  });

  if (failed) {
    console.log(`\n${failed} failed`);
    process.exit(1);
  }
  console.log("\nvoice-module-q3-style: all passed");
}

main().then(
  () => process.exit(0),
  (e) => {
    console.error(e);
    process.exit(1);
  },
);
