// M3 (MOCK, unmounted): the vox « Moteur vocal » row (components/vox/EngineSelect.tsx)
// and what an engine change does to « Voix et style » (components/vox/engine-change.ts).
//   - the select: « Comme le compte » FIRST, then the options
//     grouped by engine (one option = one row; several = listed together),
//     each « {supplier} · {name} {version} » (raw as is when unknown);
//     Gemini hidden (absent from options);
//   - the hint, ONLY with « Comme le compte »: the model calls use WITH THE
//     DRAFT LANGUAGE (it changes with the language), no-wrap;
//   - supplier / model words ONLY through the props: none in the component's
//     source, and a render with renamed names shows the renamed ones;
//   - « Moteur vocal » = the voice module's engine row (vox adapter: « Comme le compte »
//     first, every option; the deleted VoiceStyleBlock's rendering assertions read the
//     adapter's module props now), one save (the editor's bar);
//   - decision 7 through the block's OWN rule (mapVoiceTo); the line follows
//     its cause (engine / language / both → engine);
//   - decision 6 + NO language fallback on an explicit option;
//   - the LEGACY state (storedMismatch): loads with the language empty, the
//     line, the save disabled, no draft; « Français » or « Comme le compte »
//     make it savable;
//   - the PATCH body with engineOption + that option's engineTag.
// Mock data only. Run with:  npx tsx scripts/tests/vox-engine-select.test.ts
import "./lib/site-render-harness";

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";

import { createElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { changeEngine, engineSaveBody, initialEngineState, viewForOption, type EngineState } from "../../components/vox/engine-change";
import { engineGroups, optionText, servedNow, type EngineChoice, type EngineName } from "../../components/vox/engine-choice";
import { MOCK_BY_OPTION, MOCK_ENGINE_CHOICE, MOCK_LEGACY_CHOICE, OPT_A, OPT_B } from "./fixtures/engine-choice-mock";
import { EngineSelect } from "../../components/vox/EngineSelect";
import { voxMessages } from "../../components/vox/i18n";
import type { VoxLocale } from "../../components/vox/locales";
import { changeLanguage, draftDirty, draftFromView, editDraftScale, mapVoiceTo, pickVoice, type VoiceStyleDraft } from "../../components/vox/voice-style-draft";
import { micProfileFor, stateForView, stateDirty, withEngine, voxApply, voxDraft, voxModuleProps, voxNoteKeys, voxSaveBody, type VoiceStyleState } from "../../components/voice-module-adapters/vox";
import { VoxIntlProvider } from "../../components/vox/VoxIntlProvider";
import { TestCardView } from "../../components/voice-module/TestCard";
import type { BrowserVoiceView } from "../../lib/voice/connector-voice-view";
import { engineOptionEdit } from "../../lib/voice/connector-voice-save";
import { PATTERN as INTERNAL_WORDS } from "../tenant-bundle-match.mjs";

const ROOT = path.resolve(__dirname, "..", "..");
const NB = " ";
const h = createElement as unknown as (type: unknown, props?: object | null, ...children: ReactNode[]) => ReactElement;
const wrap = (locale: VoxLocale, node: ReactNode) => renderToStaticMarkup(h(VoxIntlProvider, { locale, messages: voxMessages(locale) }, node));
const text = (html: string) => html.replace(/<\/?span[^>]*>/g, "").replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/[ \t\n\r]+/g, " ");

let passed = 0;
function test(name: string, fn: () => void) {
  fn();
  passed++;
  console.log(`  ✓ ${name}`);
}

const BASE: BrowserVoiceView = {
  profile: { voiceId: "liat" },
  engineTag: "tag-a1",
  ifMatch: "0123456789abcdef",
  display: { controls: [{ key: "speed", inTest: false, stop: 2, isDefault: true, fromPreset: false }], languages: (["fr", "en", "he"] as const).map((code) => ({ code, isDefault: code === "fr" })) },
  // An agent saved on the explicit OpenAI option's screen data (fr / en / he, the speed scale).
  byLanguage: MOCK_BY_OPTION[OPT_A].byLanguage as BrowserVoiceView["byLanguage"],
};
const start = (language: "fr" | "he" = "fr"): EngineState => {
  const d = draftFromView(BASE, "liat");
  return { option: "auto", savedOption: "auto", draft: language === "fr" ? d : changeLanguage(BASE, d, language) };
};
const select = (locale: VoxLocale, choice: EngineChoice, value = "auto", served: EngineName | null = servedNow(MOCK_BY_OPTION, "fr"), mismatchOpen = false) =>
  wrap(locale, h(EngineSelect, { engineChoice: choice, value, onChange() {}, servedNow: served, mismatchOpen }));
const LABELS = { autoEngine: "AUTO-MOCK", language: (code: string) => `LANG-${code}` };
/** What the module receives (the block's rendering assertions read these now). */
const props = (state: VoiceStyleState, samples = {}) => voxModuleProps(state, null, samples, { admin: false, micTest: false, labels: LABELS });
/** A state without the engine row: the view on screen + its draft. */
const plain = (view: BrowserVoiceView, draft: VoiceStyleDraft): VoiceStyleState => ({ view, draft, status: null });
/** A Vox message by its key. */
const msg = (locale: VoxLocale, key: string): string => {
  let node: unknown = (voxMessages(locale) as unknown as { Vox: unknown }).Vox;
  for (const k of key.split(".")) node = (node as Record<string, unknown>)[k];
  assert.equal(typeof node, "string", `${locale}: ${key} is a message`);
  return node as string;
};
/** BASE with the engine choice (VOX_ENGINE_CHOICE on): the section's M3 state. */
const ENGINE_BASE: BrowserVoiceView = { ...BASE, engineChoice: MOCK_ENGINE_CHOICE, byOption: MOCK_BY_OPTION };
const SAMPLES_HE = (id: string) => ({ [id]: { fr: "/mock/fr", en: "/mock/en", he: "/mock/he" } });

console.log("vox engine row (M3 mock)");

test("the options: « Comme le compte » FIRST, then « {supplier} · {name} {version} »; Gemini absent", () => {
  for (const [l, auto] of [["fr", "Comme le compte"], ["en", "As the account"]] as const) {
    const opts = [...select(l, MOCK_ENGINE_CHOICE).matchAll(/<option value="([^"]+)"[^>]*>([^<]*)<\/option>/g)].map((m) => [m[1], m[2]]);
    assert.deepEqual(opts, [["auto", auto], [OPT_A, "OpenAI · GPT Realtime 2"], [OPT_B, "xAI · Grok Voice 3.0"]], `${l}: order + labels`);
    assert.ok(!/gemini/i.test(select(l, MOCK_ENGINE_CHOICE)), `${l}: Gemini hidden`);
  }
  const unknown: EngineChoice = { ...MOCK_ENGINE_CHOICE, options: [{ ...MOCK_ENGINE_CHOICE.options[0], known: false, raw: "model-raw-id-7" }] };
  assert.ok(select("fr", unknown).includes(">model-raw-id-7</option>"), "known:false → raw as is");
});

test("the hint: ONLY with « Comme le compte »; the model for the DRAFT language; it changes with the language; no-wrap", () => {
  const fr = select("fr", MOCK_ENGINE_CHOICE, "auto", servedNow(MOCK_BY_OPTION, "fr"));
  assert.ok(text(fr).includes("Avec cette langue, les appels utilisent actuellement xAI · Grok Voice 3.0."), "fr (a Grok account): xAI");
  assert.match(fr, /<span class="vx-acct-engine-name">xAI · Grok Voice 3.0<\/span>/, "no-wrap name");
  const he = select("fr", MOCK_ENGINE_CHOICE, "auto", servedNow(MOCK_BY_OPTION, "he"));
  assert.ok(text(he).includes("Avec cette langue, les appels utilisent actuellement OpenAI · GPT Realtime 2."), "he: the fallback's model");
  assert.ok(text(select("en", MOCK_ENGINE_CHOICE, "auto", servedNow(MOCK_BY_OPTION, "fr"))).includes("With this language, calls currently use xAI · Grok Voice 3.0."));
  for (const k of [OPT_A, OPT_B]) assert.ok(!select("fr", MOCK_ENGINE_CHOICE, k).includes("data-engine-auto-means"), `${k} → no hint`);
  assert.ok(!select("fr", MOCK_ENGINE_CHOICE, "auto", null).includes("data-engine-auto-means"), "no language → no hint");
  // « Comme le compte » keeps the fallback: Hebrew offered there (an explicit xAI option doesn't offer it).
  const auto = viewForOption(BASE, MOCK_ENGINE_CHOICE, MOCK_BY_OPTION, "auto", OPT_A);
  assert.deepEqual(auto.display.languages.map((l) => l.code), ["fr", "en", "he"]);
  assert.match(readFileSync(path.join(ROOT, "app/vox-site/vox.css"), "utf8"), /\.vx-acct-engine-name \{\s*white-space: nowrap;\s*\}/);
});

test("grouped by engine: two options in ONE group are listed together; one = one row", () => {
  const n = (key: string, group: string, supplier: string, name: string, version: string) => ({ key, group, supplier, name, version, known: true, raw: `raw-${key}`, languages: ["fr" as const] });
  const two: EngineChoice = { ...MOCK_ENGINE_CHOICE, autoMeans: "k1", options: [n("k1", "g1", "SupplierA", "Model", "1"), n("k2", "g1", "SupplierA", "Model", "2"), n("k3", "g2", "SupplierB", "Other", "9")] };
  assert.deepEqual(engineGroups(two).map((g) => [g.group, g.options.length]), [["g1", 2], ["g2", 1]]);
  // Every option reads its FULL label (supplier included): the closed select shows it as is.
  assert.match(select("fr", two), /<optgroup label="SupplierA" data-engine-group="g1"><option value="k1">SupplierA · Model 1<\/option><option value="k2">SupplierA · Model 2<\/option><\/optgroup><option value="k3">SupplierB · Other 9<\/option>/);
});

test("supplier words ONLY through the props: none in EngineSelect.tsx; renamed names render renamed", () => {
  const src = readFileSync(path.join(ROOT, "components/vox/EngineSelect.tsx"), "utf8");
  const code = src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'])\/\/.*$/gm, "$1");
  assert.deepEqual([...code.matchAll(INTERNAL_WORDS)].map((m) => m[0]), [], "no supplier / model word in the component");
  const nm = (key: string, supplier: string) => ({ key, group: key, supplier, name: "PublicName", version: "v1", known: true, raw: "raw", languages: ["fr" as const] });
  const neutral: EngineChoice = { current: "auto", autoMeans: "x1", storedMismatch: null, options: [nm("x1", "LabelOne"), nm("y1", "LabelTwo")] };
  const html = select("fr", neutral, "auto", { supplier: "LabelThree", name: "N", version: "3", known: true, raw: "r" });
  assert.ok(html.includes("LabelOne · PublicName v1") && html.includes("LabelThree · N 3"), "the names are the props'");
  assert.deepEqual([...html.matchAll(INTERNAL_WORDS)].map((m) => m[0]), [], "with neutral names, no supplier word renders");
  assert.equal(optionText(neutral.options[0]), "LabelOne · PublicName v1");
});

test("the engine row: « Comme le compte » FIRST, then every option; through the module edit = changeEngine; one save (the bar's)", () => {
  const st = stateForView(ENGINE_BASE, "liat", true);
  const p = props(st);
  assert.equal(p.capabilities.engineRow, true);
  assert.deepEqual(p.engines!.map((e) => e.id), ["auto", ...MOCK_ENGINE_CHOICE.options.map((o) => o.key)], "auto first, then the options");
  assert.equal(p.engines![0].label, "AUTO-MOCK", "« Comme le compte » in vox's own words");
  assert.deepEqual(p.engines!.slice(1).map((e) => e.label), MOCK_ENGINE_CHOICE.options.map(optionText), "each « {supplier} · {name} {version} »");
  assert.equal(p.value.engineId, "auto");
  const next = voxApply(st, { ...voxDraft(st), engineId: OPT_B }, { kind: "engine" });
  const direct = changeEngine(ENGINE_BASE, MOCK_ENGINE_CHOICE, MOCK_BY_OPTION, { option: "auto", savedOption: "auto", draft: st.draft }, OPT_B);
  assert.deepEqual([next.engine!.option, next.draft], [OPT_B, direct.draft], "a module engine edit = changeEngine");
  assert.deepEqual(voxSaveBody(next, next.draft, [{ kind: "engine" }]), { profile: { voiceId: "ella" }, engineTag: "tag-b1", ifMatch: BASE.ifMatch, engineOption: OPT_B });
  assert.equal(props(stateForView(ENGINE_BASE, "liat", false)).capabilities.engineRow, false, "switch off → no engine row");
});

test("decision 7 through the block's OWN rule: the equivalent pre-selected, the controls swap, the languages update", () => {
  const s = changeEngine(BASE, MOCK_ENGINE_CHOICE, MOCK_BY_OPTION, start("fr"), OPT_B);
  assert.equal(s.draft.pick, "ella");
  assert.deepEqual(s.draft.scales, []);
  const view = viewForOption(BASE, MOCK_ENGINE_CHOICE, MOCK_BY_OPTION, OPT_B, "auto");
  assert.deepEqual(view.display.languages.map((l) => l.code), ["fr", "en"]);
  const direct = mapVoiceTo(MOCK_BY_OPTION[OPT_B].byLanguage.fr!, { ...start("fr").draft, engineChanged: true }, false);
  assert.deepEqual([direct.pick, direct.voiceNote], [s.draft.pick, s.draft.voiceNote]);
  assert.match(readFileSync(path.join(ROOT, "components/vox/engine-change.ts"), "utf8"), /mapVoiceTo\(known \?\? null, next, onSaved\)/);
  assert.match(readFileSync(path.join(ROOT, "components/vox/voice-style-draft.ts"), "utf8"), /return mapVoiceTo\(languageEntry\(view, lang\), next, saved\);/);
  assert.deepEqual(engineSaveBody(BASE, MOCK_ENGINE_CHOICE, MOCK_BY_OPTION, s), { profile: { voiceId: "ella" }, engineTag: "tag-b1", ifMatch: BASE.ifMatch, engineOption: OPT_B });
  const back = changeEngine(BASE, MOCK_ENGINE_CHOICE, MOCK_BY_OPTION, s, "auto");
  assert.equal(back.draft.pick, "liat");
  assert.equal(engineSaveBody(BASE, MOCK_ENGINE_CHOICE, MOCK_BY_OPTION, back), null);
  assert.equal(draftDirty(BASE, back.draft), false);
});

test("the line follows its cause: engine → « …pour ce moteur… »; language → « …pour cette langue… »; both → the engine form", () => {
  const eng = changeEngine(BASE, MOCK_ENGINE_CHOICE, MOCK_BY_OPTION, start("fr"), OPT_B);
  assert.equal(eng.draft.voiceNote, "closestEngine");
  const engView = viewForOption(BASE, MOCK_ENGINE_CHOICE, MOCK_BY_OPTION, OPT_B, "auto");
  assert.equal(msg("fr", voxNoteKeys(plain(engView, eng.draft), SAMPLES_HE("ella")).voice!), "Voix équivalente pour ce moteur. Écoutez-la, ou choisissez-en une autre.", "engine, with a sample");
  assert.equal(msg("fr", voxNoteKeys(plain(engView, eng.draft), {}).voice!), "Voix équivalente pour ce moteur. Vous pouvez en choisir une autre.", "engine, no sample");
  assert.equal(msg("en", voxNoteKeys(plain(engView, eng.draft), {}).voice!), "Equivalent voice for this engine. You can choose another.");
  // A language change (no engine change): the language form.
  const twoLang: BrowserVoiceView = { ...BASE, byLanguage: { ...BASE.byLanguage, he: MOCK_BY_OPTION[OPT_B].byLanguage.fr as never } };
  const lang = changeLanguage(twoLang, draftFromView(twoLang, "liat"), "he");
  assert.equal(lang.voiceNote, "closest");
  assert.ok(msg("fr", voxNoteKeys(plain(twoLang, lang), {}).voice!).includes("Voix équivalente pour cette langue."), "language form");
  // Both in the same draft: the engine form.
  const both = changeLanguage(engView, { ...eng.draft, pick: "liat", pickAuto: false }, "en");
  assert.equal(both.voiceNote, "closestEngine", "engine changed earlier in this draft → the engine form");
});

test("NO language fallback on an explicit option: the select offers only its languages (Hebrew ABSENT); (d) only on an engine change", () => {
  const s = changeEngine(BASE, MOCK_ENGINE_CHOICE, MOCK_BY_OPTION, start("fr"), OPT_B);
  const view = viewForOption(BASE, MOCK_ENGINE_CHOICE, MOCK_BY_OPTION, OPT_B, "auto");
  const p = props(plain(view, s.draft));
  assert.deepEqual(p.languages!.map((l) => l.id), ["fr", "en"], "fr / en only, he absent");
  assert.equal(p.value.language, "fr");
  assert.equal(s.draft.languageNote ?? null, null, "fr is spoken: no (d)");
  const d = changeEngine(BASE, MOCK_ENGINE_CHOICE, MOCK_BY_OPTION, start("he"), OPT_B);
  assert.equal(d.draft.languageNote, "choose", "(d): the engine changed while « Hébreu » was selected");
  assert.equal(engineSaveBody(BASE, MOCK_ENGINE_CHOICE, MOCK_BY_OPTION, d), null);
  const dp = props(plain(view, d.draft));
  assert.equal(msg("fr", voxNoteKeys(plain(view, d.draft), {}).language!), "Choisissez une langue pour ce moteur.");
  assert.ok(!dp.languages!.some((l) => l.id === "he") && dp.value.language === null && dp.voices.length === 0, "no language, no he, the voices wait");
  assert.equal(voxSaveBody({ view: ENGINE_BASE, engine: { option: OPT_B, savedOption: "auto" } }, d.draft, [{ kind: "engine" }]), null, "nothing savable: the bar stays disabled");
  const picked = { ...d, draft: changeLanguage(view, d.draft, "fr") };
  assert.equal(picked.draft.pick, "ella");
  assert.deepEqual(engineSaveBody(BASE, MOCK_ENGINE_CHOICE, MOCK_BY_OPTION, picked), { profile: { voiceId: "ella" }, engineTag: "tag-b1", ifMatch: BASE.ifMatch, engineOption: OPT_B });
});

test("a moved stop on a control the new engine hides is dropped", () => {
  const moved = { ...start("fr"), draft: editDraftScale(BASE, start("fr").draft, "speed", 4) };
  const body = engineSaveBody(BASE, MOCK_ENGINE_CHOICE, MOCK_BY_OPTION, changeEngine(BASE, MOCK_ENGINE_CHOICE, MOCK_BY_OPTION, moved, OPT_B))!;
  assert.ok(!("style" in body.profile));
  assert.equal(body.engineOption, OPT_B);
});

// ── The LEGACY state (storedMismatch) ──
const LEGACY_BASE: BrowserVoiceView = {
  profile: { voiceId: "ella", language: { preferred: "he" } },
  engineTag: "tag-b1",
  ifMatch: "fedcba9876543210",
  display: { controls: [], languages: (["fr", "en"] as const).map((code) => ({ code, isDefault: code === "fr" })) },
  byLanguage: MOCK_BY_OPTION[OPT_B].byLanguage as BrowserVoiceView["byLanguage"],
};

test("legacy: loads with the option selected, the language EMPTY, ONE line, the save disabled, no draft", () => {
  const s = initialEngineState(LEGACY_BASE, MOCK_LEGACY_CHOICE, "ella");
  assert.equal(s.option, OPT_B);
  assert.equal(s.draft.language, null);
  assert.equal(s.draft.languageNote, "mismatch");
  assert.equal(engineSaveBody(LEGACY_BASE, MOCK_LEGACY_CHOICE, MOCK_BY_OPTION, s), null, "nothing savable");
  assert.equal(draftDirty(LEGACY_BASE, s.draft), false, "no draft at load: no unsaved marker");
  const row = h(EngineSelect, { engineChoice: MOCK_LEGACY_CHOICE, value: s.option, onChange() {}, servedNow: null, mismatchOpen: true });
  for (const [l, line] of [
    ["fr", `La langue enregistrée (Hébreu) n'est pas parlée par ce moteur${NB}: les appels utilisent actuellement OpenAI · GPT Realtime 2. Choisissez une langue, ou «${NB}Comme le compte${NB}».`],
    ["en", "The saved language (Hebrew) is not spoken by this engine: calls currently use OpenAI · GPT Realtime 2. Choose a language, or “As the account”."],
  ] as const) {
    // The mismatch line is EngineSelect's (the module's engine row has no hint yet: an integrator item).
    const html = wrap(l, row);
    assert.ok(text(html).includes(line), `${l}: the line`);
    assert.equal((html.match(/data-engine-mismatch/g) ?? []).length, 1, `${l}: ONE line`);
  }
  assert.match(wrap("fr", row), /<span class="vx-acct-engine-name">OpenAI · GPT Realtime 2<\/span>/, "the model no-wrap");
  // The module's props for that state: the option selected, the language empty, only fr / en, no save, not dirty.
  const st = stateForView({ ...LEGACY_BASE, engineChoice: MOCK_LEGACY_CHOICE, byOption: MOCK_BY_OPTION }, "ella", true);
  const p = props(st);
  assert.equal(p.value.engineId, OPT_B, "the option selected");
  assert.equal(p.value.language, null, "the language empty");
  assert.deepEqual(p.languages!.map((x) => x.id), ["fr", "en"], "only fr / en (Hebrew absent)");
  assert.equal(voxSaveBody(st, st.draft, [{ kind: "language" }]), null, "save disabled");
  assert.equal(stateDirty(st), false, "no unsaved marker");
});

test("legacy: « Français » makes the pair consistent (savable, language sent); « Comme le compte » too (the fallback applies again)", () => {
  const s = initialEngineState(LEGACY_BASE, MOCK_LEGACY_CHOICE, "ella");
  const fr = { ...s, draft: changeLanguage(LEGACY_BASE, s.draft, "fr") };
  assert.equal(fr.draft.languageNote, null);
  assert.deepEqual(engineSaveBody(LEGACY_BASE, MOCK_LEGACY_CHOICE, MOCK_BY_OPTION, fr), { profile: { language: { preferred: "fr" } }, engineTag: "tag-b1", ifMatch: LEGACY_BASE.ifMatch });
  const auto = changeEngine(LEGACY_BASE, MOCK_LEGACY_CHOICE, MOCK_BY_OPTION, s, "auto");
  assert.equal(auto.draft.language, "he", "the stored language back on « Comme le compte »");
  assert.equal(auto.draft.languageNote, null);
  const body = engineSaveBody(LEGACY_BASE, MOCK_LEGACY_CHOICE, MOCK_BY_OPTION, auto)!;
  assert.equal(body.engineOption, "auto");
  assert.equal(body.engineTag, "tag-a1", "he's tag « as the account »");
  assert.ok(!("language" in body.profile), "the stored « he » is not re-sent");
});

test("a named engine that offers the voice on screen: that voice is sent although unchanged (the save and the live test), and the server takes it", () => {
  const ENG = [{ kind: "engine" }] as const;
  const PAIRS = { [OPT_A]: { engine: "openai", model: "mock-a" }, [OPT_B]: { engine: "xai", model: "mock-b" } };
  /** The server's own rule on what the page sends: "ok", or its refusal. */
  const server = (saved: string, body: { profile: object; engineOption?: string }) => {
    const view = { profile: ENGINE_BASE.profile, engineChoice: { ...MOCK_ENGINE_CHOICE, current: saved }, servedByOption: { auto: { auto: PAIRS[OPT_A], fr: PAIRS[OPT_A] }, [OPT_A]: { auto: PAIRS[OPT_A], fr: PAIRS[OPT_A] }, [OPT_B]: { auto: PAIRS[OPT_B], fr: PAIRS[OPT_B] } }, optionPairs: PAIRS };
    const r = engineOptionEdit(view as never, { engineTag: "t", ifMatch: "i", ...body } as never);
    return r.ok ? "ok" : r.error;
  };
  for (const voice of ["liat", "noam", "dana"]) {
    const saved = stateForView({ ...ENGINE_BASE, profile: { voiceId: voice } }, voice, true);
    const s = withEngine(saved, OPT_A);
    assert.equal(s.draft.pick, voice, `${voice}: offered there too, kept on screen`);
    const body = voxSaveBody(s, s.draft, ENG)!;
    assert.deepEqual(body, { profile: { voiceId: voice }, engineTag: "tag-a1", ifMatch: BASE.ifMatch, engineOption: OPT_A }, `${voice}: sent with the engine`);
    assert.equal(server("auto", body as never), "ok", `${voice}: the server takes it`);
    assert.equal(server("auto", { profile: {}, engineOption: OPT_A }), "invalid_profile", "without it, the server refuses (its rule stays)");
    const { engineOption, ...mic } = micProfileFor(s);
    assert.deepEqual([mic, engineOption], [{ voiceId: voice }, OPT_A], `${voice}: the live test, the same`);
    assert.equal(server("auto", { profile: mic, engineOption }), "ok");

    // Back to the saved engine: nothing to send, as if it had not been touched.
    const back = withEngine(s, "auto");
    assert.deepEqual([voxSaveBody(back, back.draft, ENG), micProfileFor(back), stateDirty(back)], [null, {}, false], `${voice}: back to the saved engine`);
  }
  // From a named engine to « Comme le compte »: the engine alone.
  const named = stateForView({ ...ENGINE_BASE, engineChoice: { ...MOCK_ENGINE_CHOICE, current: OPT_A } }, "liat", true);
  const auto = withEngine(named, "auto");
  if (auto.draft.pick === "liat") assert.deepEqual((voxSaveBody(auto, auto.draft, ENG) as { profile: object }).profile, {}, "« Comme le compte »: no voice added");
  assert.equal((voxSaveBody(auto, auto.draft, ENG) as { engineOption?: string }).engineOption, "auto");

  // Back to the saved option after a pick on another one: that option's own table answers (the base view does not know
  // the other options' voices).
  const other = MOCK_BY_OPTION[OPT_B].byLanguage.fr!.voices[1].slug;
  const known = structuredClone(MOCK_BY_OPTION) as typeof MOCK_BY_OPTION;
  const home = known.auto.byLanguage.fr as { equivalentOf: Record<string, string | null> };
  const want = ENGINE_BASE.byLanguage.fr!.voices[1].slug;
  home.equivalentOf = { ...home.equivalentOf, [other]: want };
  const baseKnowsNot = structuredClone(ENGINE_BASE) as typeof ENGINE_BASE;
  delete (baseKnowsNot.byLanguage.fr as { equivalentOf: Record<string, string | null> }).equivalentOf[other];
  const there = withEngine(stateForView({ ...baseKnowsNot, byOption: known }, "liat", true), OPT_B);
  const home2 = withEngine({ ...there, draft: { ...there.draft, pick: other, pickAuto: false, voiceNote: null } }, "auto");
  assert.equal(home2.draft.pick, want, "a voice picked on another engine comes back as its match on the saved one");

  // No voice to show on the new engine: the page asks for one, nothing can be saved.
  const none = structuredClone(MOCK_BY_OPTION) as typeof MOCK_BY_OPTION;
  (none[OPT_B].byLanguage.fr as { equivalentOf: object }).equivalentOf = {};
  const lost = withEngine(stateForView({ ...ENGINE_BASE, byOption: none }, "liat", true), OPT_B);
  assert.deepEqual([lost.draft.pick, lost.draft.voiceNote, voxSaveBody(lost, lost.draft, ENG), "voiceId" in micProfileFor(lost)], ["", "chooseEngine", null, false]);
});

test("several engines in a row without saving: the voice always comes from the customer's own (chosen, else saved), never from the page's last pick", () => {
  // OPT_B offers « ella » for liat, and nothing for the voice « rose » the page picked on OPT_C on the way.
  const OPT_C = "o-third";
  const three = structuredClone(MOCK_BY_OPTION) as unknown as Record<string, { byLanguage: Record<string, { voices: { slug: string }[]; equivalentOf: Record<string, string | null>; engineTag: string }> }>;
  three[OPT_C] = structuredClone(three[OPT_B]);
  const voice = (slug: string) => ({ ...three[OPT_B].byLanguage.fr.voices[0], slug });
  Object.assign(three[OPT_C].byLanguage.fr, { voices: [voice("rose"), voice("basil")], equivalentOf: { liat: "rose", noam: "basil" } });
  Object.assign(three[OPT_B].byLanguage.fr, { voices: [voice("ella"), voice("arthur")], equivalentOf: { liat: "ella", noam: "arthur" } });
  const choice = { ...MOCK_ENGINE_CHOICE, current: OPT_A, options: [...MOCK_ENGINE_CHOICE.options, { ...MOCK_ENGINE_CHOICE.options[1], key: OPT_C }] } as EngineChoice;
  const saved = () => stateForView({ ...BASE, engineChoice: choice, byOption: three as never }, "liat", true);
  const see = (s: VoiceStyleState) => [s.draft.pick, s.draft.voiceNote];

  const viaC = withEngine(withEngine(saved(), OPT_C), OPT_B);
  assert.deepEqual(see(viaC), ["ella", "closestEngine"], "saved liat → C (rose) → B: liat's equivalent there");
  assert.equal(micProfileFor(viaC).voiceId, "ella", "the live test carries it");
  assert.deepEqual(see(withEngine(viaC, OPT_A)), ["liat", null], "back to the saved engine: the saved voice");
  assert.equal(stateDirty(withEngine(viaC, OPT_A)), false, "and nothing to save");

  // A voice chosen by hand is the one that counts, all the way, back to its own engine included.
  const chosen = { ...saved(), draft: pickVoice(saved().draft, "noam") };
  const c = withEngine(chosen, OPT_C);
  assert.deepEqual(see(c), ["basil", "closestEngine"]);
  assert.deepEqual(see(withEngine(c, OPT_B)), ["arthur", "closestEngine"], "noam's equivalent, not basil's nor liat's");
  assert.deepEqual(see(withEngine(c, OPT_A)), ["noam", null], "back: the voice chosen, not the saved one");
  // Chosen on the new engine: that one from now on.
  const onC = withEngine({ ...c, draft: pickVoice(c.draft, "rose") }, OPT_B);
  assert.deepEqual(see(onC), ["", "chooseEngine"], "rose chosen by hand has no equivalent on B: really none");
});

test("no voice for the engine: the line names the engine, and the live test waits with the same line", () => {
  const none = structuredClone(MOCK_BY_OPTION) as typeof MOCK_BY_OPTION;
  (none[OPT_B].byLanguage.fr as { equivalentOf: object }).equivalentOf = {};
  const lost = withEngine(stateForView({ ...ENGINE_BASE, byOption: none }, "liat", true), OPT_B);
  assert.equal(props(lost).voiceNote, "chooseVoiceEngine");
  for (const [l, line] of [["fr", "Choisissez une voix pour ce moteur."], ["en", "Choose a voice for this engine."]] as const) {
    assert.equal(msg(l, voxNoteKeys(lost, {}).voice!), line);
    const model = { phase: "idle" as const, lines: [], failure: null, remainingMs: null, start: async () => {}, stop: () => {}, canMute: false, muted: false, toggleMute: () => {} };
    const card = (hold?: string, phase: "idle" | "live" = "idle") => renderToStaticMarkup(h(TestCardView, { locale: l, model: { ...model, phase }, ...(hold ? { hold } : {}) }));
    const button = (html: string) => /<button[^>]*data-vm-test-button[^>]*>/.exec(html)![0];
    const held = card(line);
    const id = /aria-describedby="([^"]+)"/.exec(button(held))?.[1];
    assert.match(button(held), /aria-disabled="true"/, `${l}: the button waits`);
    assert.ok(id && held.includes(`id="${id}"`) && text(held.slice(held.indexOf(`id="${id}"`))).includes(line), `${l}: with the reason next to it, tied to it`);
    assert.doesNotMatch(button(card()), /aria-disabled/, `${l}: a voice → it starts`);
    assert.doesNotMatch(button(card(line, "live")), /aria-disabled/, `${l}: a running test can always be stopped`);
  }
  // The module hands the card the line it shows; the click itself is held too.
  const moduleSrc = readFileSync(path.join(ROOT, "components/voice-module/VoiceModule.tsx"), "utf8");
  assert.match(moduleSrc, /hold: vmText\(locale, holdKey\)/);
  assert.match(readFileSync(path.join(ROOT, "components/voice-module/TestCard.tsx"), "utf8"), /propsRef\.current\.disabled \|\| propsRef\.current\.hold\) return;/);
});

console.log(`vox-engine-select: ${passed} passed`);
