// M3 (MOCK, unmounted): the vox « Moteur vocal » row (components/vox/EngineSelect.tsx)
// and what an engine change does to « Voix et style » (components/vox/engine-change.ts).
//   - the select: « Comme le compte (recommandé) » FIRST, then the options
//     grouped by engine (one option = one row; several = listed together);
//     Gemini hidden (absent from options); the « Actuellement : … » line;
//     known:false → the label as is;
//   - supplier / model words ONLY through the engineChoice prop: none in the
//     component's source, and a render with renamed labels shows the renamed ones;
//   - decision 7 through the block's OWN rule (mapVoiceTo): the equivalent
//     pre-selected (« Voix équivalente… »), else cleared; the controls swap;
//   - decision 6: a language the option doesn't speak is CLEARED (« Choisissez
//     une langue pour ce moteur. »), nothing savable;
//   - the PATCH body with engineOption + that option's engineTag.
// Mock data only. Run with:  npx tsx scripts/tests/vox-engine-select.test.ts
import "./lib/site-render-harness";

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";

import { createElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { changeEngine, engineSaveBody, viewForOption, type EngineState } from "../../components/vox/engine-change";
import { engineGroups, MOCK_BY_OPTION, MOCK_ENGINE_CHOICE, optionText, type EngineChoice } from "../../components/vox/engine-choice";
import { EngineSelect } from "../../components/vox/EngineSelect";
import { voxMessages } from "../../components/vox/i18n";
import type { VoxLocale } from "../../components/vox/locales";
import { changeLanguage, draftDirty, draftFromView, editDraftScale, mapVoiceTo } from "../../components/vox/voice-style-draft";
import { VoiceStyleBlockView } from "../../components/vox/VoiceStyleBlock";
import { VoxIntlProvider } from "../../components/vox/VoxIntlProvider";
import type { BrowserVoiceView } from "../../lib/voice/connector-voice-view";
import { PATTERN as INTERNAL_WORDS } from "../tenant-bundle-match.mjs";

const ROOT = path.resolve(__dirname, "..", "..");
const h = createElement as unknown as (type: unknown, props?: object | null, ...children: ReactNode[]) => ReactElement;
const wrap = (locale: VoxLocale, node: ReactNode) => renderToStaticMarkup(h(VoxIntlProvider, { locale, messages: voxMessages(locale) }, node));
const text = (html: string) => html.replace(/<\/?span[^>]*>/g, "").replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/&amp;/g, "&").replace(/[ \t\n\r]+/g, " ");
const select = (locale: VoxLocale, choice: EngineChoice, value = "auto") => wrap(locale, h(EngineSelect, { engineChoice: choice, value, onChange() {} }));

let passed = 0;
function test(name: string, fn: () => void) {
  fn();
  passed++;
  console.log(`  ✓ ${name}`);
}

const BASE: BrowserVoiceView = {
  profile: { voiceId: "marin" },
  engineTag: "tag-a1",
  ifMatch: "0123456789abcdef",
  display: { controls: [{ key: "speed", inTest: false, stop: 2, isDefault: true, fromPreset: false }], languages: (["fr", "en", "he"] as const).map((code) => ({ code, isDefault: code === "fr" })) },
  byLanguage: MOCK_BY_OPTION.auto.byLanguage as BrowserVoiceView["byLanguage"],
};
const start = (language: "fr" | "he" = "fr"): EngineState => {
  const d = draftFromView(BASE, "voice-101");
  return { option: "auto", savedOption: "auto", draft: language === "fr" ? d : changeLanguage(BASE, d, language) };
};

console.log("vox engine row (M3 mock)");

test("the options: « Comme le compte (recommandé) » FIRST, then one per option; Gemini absent; the « Actuellement » line", () => {
  for (const [l, auto, now] of [["fr", "Comme le compte (recommandé)", "Le compte utilise actuellement OpenAI gpt-realtime-2 (2026-11)."], ["en", "As the account (recommended)", "The account currently uses OpenAI gpt-realtime-2 (2026-11)."]] as const) {
    const html = select(l, MOCK_ENGINE_CHOICE);
    const opts = [...html.matchAll(/<option value="([^"]+)"[^>]*>([^<]*)<\/option>/g)].map((m) => [m[1], m[2]]);
    assert.deepEqual(opts, [["auto", auto], ["opt-a1", "OpenAI gpt-realtime-2 (2026-11)"], ["opt-b1", "xAI grok-voice-2 (2026-10)"]], `${l}: order`);
    assert.ok(text(html).includes(now), `${l}: ${now}`);
    assert.ok(!/gemini/i.test(html), `${l}: Gemini hidden`);
  }
  const unknown: EngineChoice = { ...MOCK_ENGINE_CHOICE, options: [{ ...MOCK_ENGINE_CHOICE.options[0], known: false, label: "model-raw-id-7" }] };
  assert.ok(select("fr", unknown).includes(">model-raw-id-7</option>"), "known:false → the label as is");
});

test("the engine's name in the hint never breaks inside itself (a nowrap span, the vox class)", () => {
  const html = select("fr", MOCK_ENGINE_CHOICE, "auto");
  assert.match(html, /Le compte utilise actuellement <span class="vx-acct-engine-name">OpenAI gpt-realtime-2 \(2026-11\)<\/span>\./);
  assert.match(readFileSync(path.join(ROOT, "app/vox-site/vox.css"), "utf8"), /\.vx-acct-engine-name \{\s*white-space: nowrap;\s*\}/);
});

test("the hint ONLY while « Comme le compte » is selected; none with another option", () => {
  for (const l of ["fr", "en"] as const) {
    assert.ok(select(l, MOCK_ENGINE_CHOICE, "auto").includes("data-engine-auto-means"), `${l}: auto → the hint`);
    for (const k of ["opt-a1", "opt-b1"]) assert.ok(!select(l, MOCK_ENGINE_CHOICE, k).includes("data-engine-auto-means"), `${l}: ${k} → no hint`);
  }
});

test("the order: « Moteur vocal » FIRST inside « Voix et style », then the language, the voices, the scales; one save", () => {
  const view = viewForOption(BASE, MOCK_ENGINE_CHOICE, MOCK_BY_OPTION, "auto", "auto");
  const html = wrap(
    "fr",
    h(VoiceStyleBlockView, {
      state: { view, draft: start("fr").draft, status: null },
      voiceChoice: null,
      samples: {},
      playing: null,
      onListen() {},
      write: true,
      busy: false,
      engineRow: h(EngineSelect, { engineChoice: MOCK_ENGINE_CHOICE, value: "auto", onChange() {} }),
      onDraft() {},
      onSave() {},
    }),
  );
  const at = (n: string) => html.indexOf(n);
  assert.ok(at("Voix et style") > 0 && at("data-engine-select") > at("Voix et style"), "inside the panel");
  assert.ok(at("data-engine-select") < at("data-language-select") && at("data-language-select") < at('class="vx-voices"') && at('class="vx-voices"') < at("data-scale="), "engine → language → voices → scales");
  assert.equal((html.match(/data-voice-save/g) ?? []).length, 1, "one save");
  assert.ok(!html.includes("data-account-fact"), "no read-only engine row in the block");
});

test("grouped by engine: two options in ONE group are listed together (an optgroup); one = one row", () => {
  const two: EngineChoice = {
    ...MOCK_ENGINE_CHOICE,
    options: [
      { key: "k1", group: "g1", label: "SupplierA", version: "model-1", known: true, languages: ["fr"] },
      { key: "k2", group: "g1", label: "SupplierA", version: "model-2", known: true, languages: ["fr"] },
      { key: "k3", group: "g2", label: "SupplierB", version: "model-9", known: true, languages: ["fr"] },
    ],
    autoMeans: "k1",
  };
  assert.deepEqual(engineGroups(two).map((g) => [g.group, g.options.length]), [["g1", 2], ["g2", 1]]);
  const html = select("fr", two);
  assert.match(html, /<optgroup label="SupplierA" data-engine-group="g1"><option value="k1">model-1<\/option><option value="k2">model-2<\/option><\/optgroup><option value="k3">SupplierB model-9<\/option>/);
});

test("supplier words ONLY through the prop: none in EngineSelect.tsx; renamed labels render renamed", () => {
  const src = readFileSync(path.join(ROOT, "components/vox/EngineSelect.tsx"), "utf8");
  const code = src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'])\/\/.*$/gm, "$1");
  assert.deepEqual([...code.matchAll(INTERNAL_WORDS)].map((m) => m[0]), [], "no supplier / model word in the component");
  const neutral: EngineChoice = { current: "auto", autoMeans: "x1", options: [{ key: "x1", group: "gx", label: "LabelOne", version: "v-one", known: true, languages: ["fr"] }, { key: "y1", group: "gy", label: "LabelTwo", version: "v-two", known: true, languages: ["fr"] }] };
  const html = select("fr", neutral);
  assert.ok(html.includes("LabelOne v-one") && html.includes("LabelTwo v-two"), "the names are the prop's");
  assert.deepEqual([...html.matchAll(INTERNAL_WORDS)].map((m) => m[0]), [], "with neutral labels, no supplier word renders: the component adds none");
  assert.equal(optionText(neutral.options[0]), "LabelOne v-one");
});

test("decision 7 through the block's OWN rule: the equivalent pre-selected, the controls swap, the languages update", () => {
  const s = changeEngine(BASE, MOCK_ENGINE_CHOICE, MOCK_BY_OPTION, start("fr"), "opt-b1");
  assert.equal(s.option, "opt-b1");
  assert.equal(s.draft.pick, "voice-309", "voice-101's equivalent on the other engine");
  assert.equal(s.draft.voiceNote, "closest");
  assert.deepEqual(s.draft.scales, [], "the speed scale swaps out");
  const view = viewForOption(BASE, MOCK_ENGINE_CHOICE, MOCK_BY_OPTION, "opt-b1", "auto");
  assert.deepEqual(view.display.languages.map((l) => l.code), ["fr", "en"], "the languages the option speaks");
  // The same rule as a language change: mapVoiceTo gives the same pick and line.
  const direct = mapVoiceTo(MOCK_BY_OPTION["opt-b1"].byLanguage.fr!, start("fr").draft, false);
  assert.deepEqual([direct.pick, direct.voiceNote], [s.draft.pick, s.draft.voiceNote]);
  assert.match(readFileSync(path.join(ROOT, "components/vox/engine-change.ts"), "utf8"), /mapVoiceTo\(to\.byLanguage\?\.\[lang\] \?\? null, next, onSaved\)/, "engine-change calls the block's rule");
  assert.match(readFileSync(path.join(ROOT, "components/vox/voice-style-draft.ts"), "utf8"), /return mapVoiceTo\(languageEntry\(view, lang\), next, saved\);/, "so does a language change");
  // The PATCH body: engineOption + that option's engineTag for the language; the equivalent voice.
  assert.deepEqual(engineSaveBody(BASE, MOCK_ENGINE_CHOICE, MOCK_BY_OPTION, s), { profile: { voiceId: "voice-309" }, engineTag: "tag-b1", ifMatch: BASE.ifMatch, engineOption: "opt-b1" });
  // Back to « Comme le compte » with nothing else edited: clean.
  const back = changeEngine(BASE, MOCK_ENGINE_CHOICE, MOCK_BY_OPTION, s, "auto");
  assert.equal(back.draft.pick, "voice-101");
  assert.equal(engineSaveBody(BASE, MOCK_ENGINE_CHOICE, MOCK_BY_OPTION, back), null);
  assert.equal(draftDirty(BASE, back.draft), false);
});

test("a moved stop on a control the new engine hides is dropped; never a silent reset", () => {
  const moved = { ...start("fr"), draft: editDraftScale(BASE, start("fr").draft, "speed", 4) };
  const s = changeEngine(BASE, MOCK_ENGINE_CHOICE, MOCK_BY_OPTION, moved, "opt-b1");
  const body = engineSaveBody(BASE, MOCK_ENGINE_CHOICE, MOCK_BY_OPTION, s)!;
  assert.ok(!("style" in body.profile), "the speed is not sent on an engine without it");
  assert.equal(body.engineOption, "opt-b1");
});

test("decision 6: a language the option doesn't speak is CLEARED, the line, nothing savable; then a language → the voice rule", () => {
  const s = changeEngine(BASE, MOCK_ENGINE_CHOICE, MOCK_BY_OPTION, start("he"), "opt-b1");
  assert.equal(s.draft.language, null);
  assert.equal(s.draft.languageNote, "choose");
  assert.equal(engineSaveBody(BASE, MOCK_ENGINE_CHOICE, MOCK_BY_OPTION, s), null, "nothing savable");
  const view = viewForOption(BASE, MOCK_ENGINE_CHOICE, MOCK_BY_OPTION, "opt-b1", "auto");
  for (const [l, line] of [["fr", "Choisissez une langue pour ce moteur."], ["en", "Choose a language for this engine."]] as const) {
    const html = wrap(l, h(VoiceStyleBlockView, { state: { view, draft: s.draft, status: null }, voiceChoice: null, samples: {}, playing: null, onListen() {}, write: true, busy: false, onDraft() {}, onSave() {} }));
    assert.ok(text(html).includes(line), `${l}: the line`);
    assert.match(html, /<option value="" selected=""><\/option><option value="fr">/, `${l}: the select shows no language, then only the option's`);
    assert.ok(!html.includes('value="he"'), `${l}: Hebrew not offered on this option`);
    assert.match(html, /disabled=""[^>]*data-voice-save|data-voice-save="true"[^>]*disabled/, `${l}: the save disabled`);
  }
  const picked = { ...s, draft: changeLanguage(view, s.draft, "fr") };
  assert.equal(picked.draft.languageNote, null);
  assert.equal(picked.draft.pick, "voice-309", "then the voice rule: the equivalent");
  assert.deepEqual(engineSaveBody(BASE, MOCK_ENGINE_CHOICE, MOCK_BY_OPTION, picked), { profile: { voiceId: "voice-309" }, engineTag: "tag-b1", ifMatch: BASE.ifMatch, engineOption: "opt-b1" }, "fr is the saved language: no language key");
});

console.log(`vox-engine-select: ${passed} passed`);
