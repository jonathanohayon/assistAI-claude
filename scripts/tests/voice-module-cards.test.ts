// The voice module's cards: the gender filter, featured first then « Voir les N voix », one audio at a time,
// and the card's edit (« Écouter » never edits the draft).
// Run with:  npx tsx scripts/tests/voice-module-cards.test.ts

import assert from "node:assert/strict";
import Module from "node:module";
import { createElement, isValidElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";

// Q3: toggleListen moved to the player's own chunk (VoiceCards imports it with import() on the first « Écouter »).
import { createSamplePlayer, toggleListen } from "../../components/voice-module/sample-player";
import type { VoiceModuleDraft, VoiceModuleEdit, VoiceOption } from "../../components/voice-module/types";
import {
  VoiceCards,
  VoiceCardsView,
  cardVoices,
  hiddenCount,
  pickCard,
  type VoiceCardsViewProps,
} from "../../components/voice-module/VoiceCards";
import type { VoiceModuleCapabilities } from "../../components/voice-module/types";

// Mock voices (no real sample: example.com).
const V = (id: string, gender: "female" | "male", featured: boolean, sample = true): VoiceOption => ({
  id,
  name: id[0].toUpperCase() + id.slice(1),
  gender,
  featured,
  sampleUrl: sample ? `https://example.com/samples/${id}.mp3` : undefined,
});
const VOICES: VoiceOption[] = [
  V("liat", "female", true),
  V("noa", "female", true),
  V("dana", "female", false),
  V("avi", "male", true),
  V("eli", "male", false, false),
  V("omer", "male", false),
];
const DRAFT: VoiceModuleDraft = { engineId: null, language: "he", voiceId: "liat", preset: null, pace: null, scales: {} };
const ids = (l: readonly VoiceOption[]) => l.map((v) => v.id);

// ── 1. The filter, featured first, the selected voice always shows ──────
assert.deepEqual(ids(cardVoices(VOICES, { gender: "all", showAll: false, selected: "liat" })), ["liat", "avi", "noa"], "featured only, female | male interleaved");
assert.deepEqual(ids(cardVoices(VOICES, { gender: "all", showAll: true, selected: "liat" })), ["liat", "avi", "noa", "dana", "eli", "omer"], "« Voir les N voix »: then the rest, in order");
assert.deepEqual(ids(cardVoices(VOICES, { gender: "female", showAll: true, selected: "liat" })), ["liat", "noa", "dana"], "Féminine: female only");
assert.deepEqual(ids(cardVoices(VOICES, { gender: "male", showAll: false, selected: "liat" })), ["avi"], "Masculine: male only (the selected female voice is filtered out)");
assert.deepEqual(ids(cardVoices(VOICES, { gender: "all", showAll: false, selected: "omer" })), ["liat", "avi", "noa", "omer"], "a non-featured selected voice still shows");
assert.equal(hiddenCount(VOICES, "liat"), 3, "three voices behind « Voir les N voix »");
assert.equal(hiddenCount(VOICES, "omer"), 2, "the shown selected voice is not counted as hidden");
const none = VOICES.map((v) => ({ ...v, featured: false }));
assert.deepEqual(ids(cardVoices(none, { gender: "all", showAll: false, selected: null })).sort(), ids(VOICES).sort(), "no voice featured: all shown");
assert.equal(hiddenCount(none, null), 0, "no voice featured: nothing hidden");
console.log("✓ filter, featured first, « Voir les N voix » count, selected always shown");

// ── 2. The real component's first render ──────────────────────────────
const html = renderToStaticMarkup(createElement(VoiceCards, { locale: "fr", voices: VOICES, value: DRAFT, onChange: () => {} }));
assert.equal((html.match(/data-voice-id="/g) ?? []).length, 3, "three cards before « Voir les N voix »");
assert.match(html, /Voir les 6 voix/, "the toggle counts every voice");
assert.match(html, /role="radio" aria-checked="true" aria-label="Liat, Féminine" data-voice-id="liat" tabindex="0"/, "the selected card: checked, the one tab stop");
// Q2: no aria-pressed (the name says « Écouter » / « Arrêter »); the roving card's toggle is the one listen tab stop.
assert.match(html, /aria-label="Écouter Liat" data-voice-listen="liat" data-state="idle" tabindex="0"/, "« Écouter » inside the card, named after the voice");
assert.doesNotMatch(html, /aria-pressed/, "Q2: no aria-pressed on the cards' toggles");
assert.match(html, />Toutes<[\s\S]*>Féminine<[\s\S]*>Masculine</, "the filter: Toutes / Féminine / Masculine");
// Never a button inside a button: each radio closes before its card's listen toggle opens.
for (const m of html.matchAll(/<div data-voice-card="[^"]+"[^>]*>([\s\S]*?)<\/div>/g)) {
  const inner = m[1];
  const opened = (inner.match(/<button/g) ?? []).length;
  const closed = (inner.match(/<\/button>/g) ?? []).length;
  assert.equal(opened, closed, "buttons balanced in a card");
  assert.ok(!/<button[^>]*>(?:(?!<\/button>)[\s\S])*<button/.test(inner), "no nested button in a card");
}
const he = renderToStaticMarkup(createElement(VoiceCards, { locale: "he", voices: VOICES, value: DRAFT, onChange: () => {} }));
assert.match(he, /להצגת כל 6 הקולות/, "the module's own Hebrew strings");
const noSample = renderToStaticMarkup(createElement(VoiceCards, { locale: "en", voices: [V("eli", "male", true, false)], value: { ...DRAFT, voiceId: "eli" }, onChange: () => {} }));
assert.match(noSample, /data-voice-id="eli"/, "presence control: the sample-less card renders");
assert.doesNotMatch(noSample, /data-voice-listen/, "no sample → no « Écouter »");
console.log("✓ render: 3 featured cards, « Voir les 6 voix », per-card Écouter, no nested button, he strings");

// ── 3. The view's own handlers: a card edits with kind "voice"; « Écouter » never edits ──
type El = ReactElement<Record<string, unknown>>;
function find(node: ReactNode, pred: (p: Record<string, unknown>) => boolean): El[] {
  const out: El[] = [];
  const walk = (n: ReactNode) => {
    if (Array.isArray(n)) return n.forEach(walk);
    if (!isValidElement(n)) return;
    const el = n as El;
    if (pred(el.props)) out.push(el);
    walk(el.props.children as ReactNode);
  };
  walk(node);
  return out;
}

/** A fake Audio whose play() resolves at once and starts the sound. */
class FakeAudio {
  src: string;
  onended: ((ev: Event) => unknown) | null = null;
  onerror: ((ev: Event | string) => unknown) | null = null;
  playbackRate = 1;
  defaultPlaybackRate = 1;
  preservesPitch?: boolean;
  playing = false;
  constructor(src: string) {
    this.src = src;
  }
  play(): Promise<void> {
    this.playing = true;
    return Promise.resolve();
  }
  pause(): void {
    this.playing = false;
  }
}

async function main() {
  const edits: Array<[VoiceModuleDraft, VoiceModuleEdit]> = [];
  const made: FakeAudio[] = [];
  let playing: string | null = null;
  const player = createSamplePlayer<FakeAudio>({ onChange: (s) => (playing = s) });
  const view = (value: VoiceModuleDraft): VoiceCardsViewProps => ({
    locale: "fr",
    labelId: "l",
    items: cardVoices(VOICES, { gender: "all", showAll: true, selected: value.voiceId }),
    selected: value.voiceId,
    gender: "all",
    showAll: true,
    total: VOICES.length,
    hidden: hiddenCount(VOICES, value.voiceId),
    playing,
    // Wired exactly as VoiceCards wires them.
    onPick: (id) => pickCard(value, id, (next, edit) => edits.push([next, edit])),
    onGender: () => {},
    onShowAll: () => {},
    onListen: (v) =>
      toggleListen(player, v, 1.5, (url) => {
        const a = new FakeAudio(url);
        made.push(a);
        return a;
      }),
  });
  const tree = VoiceCardsView(view(DRAFT));
  const radio = (id: string) => find(tree, (p) => p["data-voice-id"] === id)[0];
  const listen = (id: string) => find(tree, (p) => p["data-voice-listen"] === id)[0];

  (radio("noa").props.onClick as () => void)();
  assert.deepEqual(edits, [[{ ...DRAFT, voiceId: "noa" }, { kind: "voice" }]], "a card: the new draft, edit kind voice");
  (radio("liat").props.onClick as () => void)();
  assert.equal(edits.length, 1, "re-picking the selected voice edits nothing");
  edits.length = 0;
  pickCard(DRAFT, "avi", (n, e) => edits.push([n, e]), true);
  assert.equal(edits.length, 0, "disabled: no edit");

  // One audio at a time; « Écouter » never edits the draft.
  (listen("liat").props.onClick as () => void)();
  await Promise.resolve();
  assert.equal(playing, "liat");
  assert.equal(made[0].playbackRate, 1.5, "the preview rate is applied");
  (listen("avi").props.onClick as () => void)();
  await Promise.resolve();
  assert.equal(playing, "avi", "the second card plays");
  assert.equal(made.filter((a) => a.playing).length, 1, "one audio at a time");
  assert.equal(made[0].src, "", "the first Audio was released");
  (listen("avi").props.onClick as () => void)();
  assert.equal(playing, null, "a second click on the same card stops it");
  assert.equal(made.filter((a) => a.playing).length, 0, "nothing audible");
  assert.equal(edits.length, 0, "« Écouter » never changed the draft");
  assert.equal(find(tree, (p) => p["data-voice-listen"] === "eli").length, 0, "no sample → no listen toggle in the view");
  console.log("✓ card click → onChange(kind voice); Écouter: one audio at a time, rate applied, never an edit");

  // VoiceModule imports its theme (voice-module.css), which Node cannot load: a no-op loader for .css, then the
  // module, imported after it.
  (Module as unknown as { _extensions: Record<string, () => void> })._extensions[".css"] = () => {};
  const { VoiceModule } = await import("../../components/voice-module/VoiceModule");

  // ── 4. The root: rows by capability, admin-only engines for admins, one language = plain text ──
  const CAP: VoiceModuleCapabilities = { engineRow: true, languageRow: true, presets: false, pace: false, fineScales: [], moreSettings: false, developer: false, admin: false, micTest: false };
  const ENGINES = [
    { id: "std", label: "Standard" },
    { id: "lab", label: "Labo", adminOnly: true },
  ];
  const root = (cap: VoiceModuleCapabilities, languages: { id: string; label: string }[]) =>
    renderToStaticMarkup(createElement(VoiceModule, { locale: "fr", capabilities: cap, voices: VOICES, engines: ENGINES, languages, value: { ...DRAFT, engineId: "std" }, onChange: () => {} }));
  const owner = root(CAP, [{ id: "he", label: "Hébreu" }]);
  assert.match(owner, /^<div data-voice-module/, "the root element carries data-voice-module");
  assert.match(owner, /Moteur vocal/, "engine row shown");
  assert.match(owner, /<option value="std"/, "presence control: the owner's engine option renders");
  assert.doesNotMatch(owner, /value="lab"/, "an admin-only engine is not offered to an owner");
  assert.match(owner, /data-voice-language-text="true">Hébreu</, "one language: plain text");
  assert.doesNotMatch(owner, /data-voice-test-column/, "no micTest: no test column");
  const admin = root({ ...CAP, admin: true }, [{ id: "he", label: "Hébreu" }, { id: "fr", label: "Français" }]);
  assert.match(admin, /value="lab">Labo \(réglage administrateur\)</, "the admin sees the admin-only engine, marked");
  assert.match(admin, /<select[^>]*data-voice-language/, "two languages: a select");
  const bare = root({ ...CAP, engineRow: false, languageRow: false }, [{ id: "he", label: "Hébreu" }]);
  assert.doesNotMatch(bare, /Moteur vocal|Langue de l/, "capabilities off: no engine row, no language row");
  assert.match(bare, /data-voice-id="liat"/, "presence control: the cards still render");
  console.log("✓ root: data-voice-module, rows gated by capability, admin-only engines, 1 language = text");

  console.log("\nvoice-module-cards: all passed");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
