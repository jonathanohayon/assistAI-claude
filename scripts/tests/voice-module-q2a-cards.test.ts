// Q2 part A of the voice module's quality pass (VP 17/12, binding decisions A, B, D):
//   A. the voice cards are a real radio group: ONE tab stop into the cards (the roving card: the selected one), the
//      arrows / Home / End MOVE the focus without selecting (no onChange), Space / Enter (the button's activation,
//      its click) emit ONE voice edit; the per-card « Écouter » toggles are not separate tab stops (only the roving
//      card's is reachable, by Tab from that card); the toggle becomes « Arrêter {name} » while loading / playing,
//      with a progress ring; « Voir les N voix » follows the gender filter (N = the filter's count, its own words),
//      the selected voice stays visible, and is scrolled into view on the expand CLICK only, never on mount;
//      every target ≥ 44 px (listen h-11, filter min-h-11);
//   B. « Écouter » honesty: vox's samples follow the SELECTED call language (listenUrl); a site with ONE language's
//      samples passes it as data (sampleLanguage) and the module says it under the cards (fr / en / he), unless it
//      is the call language on screen; the « Écouter » hint sits UNDER the style section, one sentence;
//   D. the voice named once on reception's open tile: the host's header names it, the module's summary leaves it
//      out (capability summaryVoice false, set by reception's tile surface only); other mounts keep it.
// Mock data only (example voices, example.com samples). Run with:  npx tsx scripts/tests/voice-module-q2a-cards.test.ts
import "./lib/voice-order-harness";

import assert from "node:assert/strict";
import Module from "node:module";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { DOM_ERRORS, FakeElement, fire, installDom } from "./lib/voice-states-dom";

const doc = installDom();

let passed = 0;
async function test(name: string, fn: () => void | Promise<void>) {
  await fn();
  passed++;
  console.log(`  ✓ ${name}`);
}

async function main() {
  // Loaded AFTER the fake DOM (react-dom reads window / document at load).
  const req = Module.createRequire(import.meta.url);
  const ROOT = new URL("../../", import.meta.url).pathname;
  const React = req("react") as typeof import("react");
  const { createRoot } = req("react-dom/client") as typeof import("react-dom/client");
  const cards = req("../../components/voice-module/VoiceCards") as typeof import("../../components/voice-module/VoiceCards");
  const { VoiceModule } = req("../../components/voice-module/VoiceModule") as typeof import("../../components/voice-module/VoiceModule");
  const { summaryLine, summaryPartsOnRows, lineFromParts, voiceSummaryText } = req("../../components/voice-module/VoiceSummary") as typeof import("../../components/voice-module/VoiceSummary");
  const reception = req("../../components/voice-module-adapters/reception") as typeof import("../../components/voice-module-adapters/reception");
  const { listenUrl } = req("../../components/voice-module-adapters/vox") as typeof import("../../components/voice-module-adapters/vox");
  const { radioKeys } = req("../../components/voice-module/radio-keys") as typeof import("../../components/voice-module/radio-keys");
  const { CLIENT_DEFAULT_VOICE } = req("../../components/bricks/voice/voice-client") as typeof import("../../components/bricks/voice/voice-client");
  type Draft = import("../../components/voice-module/types").VoiceModuleDraft;
  type Edit = import("../../components/voice-module/types").VoiceModuleEdit;
  type Option = import("../../components/voice-module/types").VoiceOption;
  type Caps = import("../../components/voice-module/types").VoiceModuleCapabilities;
  const { act, createElement: h } = React;

  const V = (id: string, gender: "female" | "male", featured: boolean, sample = true): Option => ({
    id,
    name: id[0].toUpperCase() + id.slice(1),
    gender,
    featured,
    ...(sample ? { sampleUrl: `https://example.com/samples/${id}.mp3` } : {}),
  });
  // 3 female (2 featured), 3 male (1 featured).
  const VOICES: Option[] = [V("liat", "female", true), V("noa", "female", true), V("dana", "female", false), V("avi", "male", true), V("eli", "male", false, false), V("omer", "male", false)];
  const DRAFT: Draft = { engineId: null, language: null, voiceId: "liat", preset: null, pace: null, scales: {} };

  // ── The DOM mount: the real VoiceCards (state, keys, roving focus) over the fake DOM ──────────────────────────
  const focused: string[] = [];
  const scrolled: string[] = [];
  const proto = FakeElement.prototype as unknown as { focus(): void; scrollIntoView(): void };
  proto.focus = function (this: FakeElement) {
    focused.push(this.getAttribute("data-voice-id") ?? this.getAttribute("data-voice-listen") ?? this.tagName);
    (doc as unknown as { activeElement: FakeElement | null }).activeElement = this;
  };
  proto.scrollIntoView = function (this: FakeElement) {
    scrolled.push(this.getAttribute("data-voice-card") ?? this.tagName);
  };
  const settle = async () => {
    for (let k = 0; k < 4; k++)
      await act(async () => {
        await new Promise((r) => setTimeout(r, 0));
      });
  };
  async function mount(value: Draft, voices: Option[] = VOICES, extra: Record<string, unknown> = {}) {
    const edits: Array<[Draft, Edit]> = [];
    function Host() {
      const [v, setV] = React.useState(value);
      return h(cards.VoiceCards, {
        locale: "fr",
        voices,
        value: v,
        onChange: (next: Draft, edit: Edit) => {
          edits.push([next, edit]);
          setV(next);
        },
        ...extra,
      } as never);
    }
    const container = doc.createElement("div");
    doc.body.appendChild(container);
    const root = createRoot(container as never);
    await act(async () => root.render(h(Host)));
    await settle();
    const q = (sel: string) => container.querySelector(sel);
    const qa = (sel: string) => container.querySelectorAll(sel);
    const radio = (id: string) => q(`[role="radio"][data-voice-id="${id}"]`)!;
    const key = async (el: FakeElement, k: string) => {
      let prevented = false;
      const spy = (e: { defaultPrevented: boolean }) => {
        // Bubbles up to the container after React's root listener: the flag React's handler set.
        prevented = e.defaultPrevented;
      };
      container.addEventListener("keydown", spy as never);
      await act(async () => fire(el, "keydown", { key: k }));
      container.removeEventListener("keydown", spy as never);
      await settle();
      return prevented;
    };
    const unmount = async () => {
      await act(async () => root.unmount());
      container.parentNode?.removeChild(container);
    };
    return { container, q, qa, radio, key, edits, unmount };
  }
  const tabStops = (m: Awaited<ReturnType<typeof mount>>) =>
    m.q("[data-voice-card-group]")!.querySelectorAll("button").filter((b) => b.getAttribute("tabindex") !== "-1").map((b) => b.getAttribute("data-voice-id") ?? `listen:${b.getAttribute("data-voice-listen")}`);

  console.log("voice module Q2 part A: cards radio group, Écouter honesty, the voice named once");

  // ── A. The radio-group keyboard contract ──────────────────────────────────────────────────────────────────────
  await test("one tab stop into the cards (the selected card) + its own « Écouter »; no other listen toggle is a tab stop", async () => {
    const m = await mount(DRAFT);
    assert.deepEqual(tabStops(m), ["liat", "listen:liat"], "the selected card and ITS toggle only");
    const listens = m.qa("[data-voice-listen]");
    assert.ok(listens.length >= 3, "presence: three toggles rendered (featured cards with samples)");
    assert.equal(listens.filter((b) => b.getAttribute("tabindex") === "0").length, 1, "ONE listen toggle is a tab stop of " + listens.length);
    // Presence: the planted N+1 pattern (every toggle a stop) is counted by the same sensor.
    for (const b of listens) b.setAttribute("tabindex", "0");
    assert.ok(tabStops(m).length > 2, "presence: every toggle made a stop → more than 2 stops → RED");
    await m.unmount();
  });

  await test("arrows / Home / End MOVE the focus without selecting (no onChange); the tab stop follows the focus", async () => {
    const m = await mount(DRAFT);
    focused.length = 0;
    const order = ["liat", "avi", "noa"];
    assert.equal(await m.key(m.radio("liat"), "ArrowRight"), true, "ArrowRight handled (preventDefault)");
    assert.deepEqual(focused, ["avi"], "focus moved to the next card");
    assert.equal(m.edits.length, 0, "ArrowRight: NO voice edit");
    assert.equal(m.radio("liat").getAttribute("aria-checked"), "true", "the selection did not move");
    assert.equal(m.radio("avi").getAttribute("aria-checked"), "false");
    assert.deepEqual(tabStops(m), ["avi", "listen:avi"], "the roving stop (and its toggle) followed the focus");
    await m.key(m.radio("avi"), "ArrowDown");
    await m.key(m.radio("noa"), "Home");
    await m.key(m.radio("liat"), "End");
    await m.key(m.radio("noa"), "ArrowUp");
    assert.deepEqual(focused, ["avi", "noa", "liat", "noa", "avi"], `ArrowDown / Home / End / ArrowUp over ${order.join(", ")}`);
    assert.equal(m.edits.length, 0, "five moves, NO voice edit");
    // Focus leaves the cards (to something outside): the tab stop goes back to the selected card.
    await act(async () => fire(m.radio("avi"), "focusout", { relatedTarget: null }));
    await settle();
    assert.deepEqual(tabStops(m), ["liat", "listen:liat"], "focus left → the one stop is the selected card again");
    await m.unmount();
  });

  await test("Space / Enter select: the key is left to the button (its click) → ONE voice edit each", async () => {
    const m = await mount(DRAFT);
    await m.key(m.radio("liat"), "ArrowRight");
    assert.equal(await m.key(m.radio("avi"), " "), false, "Space is not intercepted (the browser clicks the button)");
    assert.equal(m.edits.length, 0, "the keydown alone edits nothing");
    await act(async () => fire(m.radio("avi"), "click"));
    await settle();
    assert.deepEqual(m.edits, [[{ ...DRAFT, voiceId: "avi" }, { kind: "voice" }]], "Space's click: ONE voice edit");
    assert.equal(m.radio("avi").getAttribute("aria-checked"), "true");
    assert.equal(await m.key(m.radio("avi"), "Enter"), false, "Enter is not intercepted either");
    await m.key(m.radio("avi"), "ArrowRight");
    await act(async () => fire(m.radio("noa"), "click"));
    await settle();
    assert.equal(m.edits.length, 2, "Enter's click on the next card: one more edit, two in all");
    await m.unmount();
    // Presence: the same sensor (an arrow's keydown → the edits count) on the OLD wiring (arrows select, radio-keys.ts)
    // counts an edit → RED.
    const edits: Array<[Draft, Edit]> = [];
    const container = doc.createElement("div");
    doc.body.appendChild(container);
    const root = createRoot(container as never);
    const items = cards.cardVoices(VOICES, { gender: "all", showAll: false, selected: "liat" });
    const pick = (id: string) => cards.pickCard(DRAFT, id, (n, e) => edits.push([n, e]));
    await act(async () =>
      root.render(
        h(cards.VoiceCardsView, {
          locale: "fr", labelId: "l", items, selected: "liat", gender: "all", showAll: false, total: 6, hidden: 3, playing: null,
          onPick: pick, onGender() {}, onShowAll() {}, onListen() {},
          onCardKeys: radioKeys(items.map((v) => v.id), "liat", false, pick),
        }),
      ),
    );
    await act(async () => fire(container.querySelector('[role="radio"][data-voice-id="liat"]')!, "keydown", { key: "ArrowRight" }));
    assert.equal(edits.length, 1, "presence: the old « arrows select » wiring emits an edit on ArrowRight → the sensor sees it");
    await act(async () => root.unmount());
  });

  await test("disabled: no key handler, no edit", async () => {
    const m = await mount(DRAFT, VOICES, { disabled: true });
    focused.length = 0;
    await m.key(m.radio("liat"), "ArrowRight");
    assert.deepEqual(focused, [], "no move while disabled");
    assert.equal(m.edits.length, 0);
    await m.unmount();
  });

  await test("« Écouter » becomes « Arrêter {name} » while loading / playing; the progress ring while playing; never an edit", async () => {
    const m = await mount(DRAFT);
    const toggle = () => m.q('[data-voice-listen="liat"]')!;
    assert.equal(toggle().getAttribute("aria-label"), "Écouter Liat");
    assert.equal(toggle().getAttribute("aria-pressed"), null, "no aria-pressed (the name carries the state)");
    await act(async () => fire(toggle(), "click"));
    await settle();
    assert.equal(toggle().getAttribute("aria-label"), "Arrêter Liat", "loading: named « Arrêter »");
    assert.equal(toggle().getAttribute("data-state"), "loading");
    assert.ok(toggle().querySelector("[data-vm-listen-arc]"), "loading: the turning arc");
    assert.equal(m.edits.length, 0, "« Écouter » never edits the draft");
    await act(async () => fire(toggle(), "click"));
    await settle();
    assert.equal(toggle().getAttribute("aria-label"), "Écouter Liat", "a second click stops it");
    await m.unmount();
    // The view at 42 %: the ring, its value; « Arrêter » in he and en too.
    const base = {
      labelId: "l",
      items: VOICES.slice(0, 3),
      selected: "liat",
      gender: "all" as const,
      showAll: false,
      total: 6,
      hidden: 3,
      playing: "liat",
      progress: 0.42,
      onPick() {},
      onGender() {},
      onShowAll() {},
      onListen() {},
    };
    const html = renderToStaticMarkup(createElement(cards.VoiceCardsView, { ...base, locale: "fr" }));
    assert.match(html, /aria-label="Arrêter Liat" data-voice-listen="liat" data-state="playing"/);
    assert.match(html, /data-vm-listen-progress="42"/, "playing: the progress ring at 42 %");
    assert.match(html, /-rotate-90 rtl:-scale-y-100/, "the ring starts at the top and is mirrored in RTL");
    assert.doesNotMatch(renderToStaticMarkup(createElement(cards.VoiceCardsView, { ...base, locale: "fr", progress: null })), /data-vm-listen-progress/, "loading: no ring yet");
    assert.match(renderToStaticMarkup(createElement(cards.VoiceCardsView, { ...base, locale: "he" })), /aria-label="עצירת Liat"/);
    assert.match(renderToStaticMarkup(createElement(cards.VoiceCardsView, { ...base, locale: "en" })), /aria-label="Stop Liat"/);
    assert.equal(cards.sampleProgress({ currentTime: 1, duration: 4 }), 0.25);
    assert.equal(cards.sampleProgress({ currentTime: 1, duration: Number.NaN }), 0, "unknown duration → 0");
  });

  await test("every target ≥ 44 px: the listen toggles (h-11 w-11) and the filter options (min-h-11)", () => {
    const html = renderToStaticMarkup(createElement(cards.VoiceCards, { locale: "fr", voices: VOICES, value: DRAFT, onChange() {}, outside: { name: "Tal", gender: "male", sampleUrl: "https://example.com/t.mp3" } }));
    const listen = [...html.matchAll(/<button[^>]*data-voice-listen="[^"]*"[^>]*>/g)].map((x) => x[0]);
    assert.ok(listen.length >= 4, "the card toggles + the outside voice's");
    for (const b of listen) assert.match(b, /\bh-11 w-11\b/, `a listen toggle is 44 px: ${b.slice(0, 80)}`);
    const filter = [...html.matchAll(/<button[^>]*data-id="(?:all|female|male)"[^>]*>/g)].map((x) => x[0]);
    assert.equal(filter.length, 3);
    for (const b of filter) assert.match(b, /\bmin-h-11\b/, "a filter option is ≥ 44 px");
    assert.doesNotMatch(html, /\bh-10\b|\bmin-h-9\b/, "presence: the old 40 / 36 px classes are gone");
  });

  // ── A. « Voir les N voix »: the filter's count, the selected voice visible, scroll on the click only ───────────
  await test("« Voir les N voix »: N = the CURRENT filter's count, in its own words; shown only when that filter hides some", () => {
    assert.equal(cards.filterCount(VOICES, "all"), 6);
    assert.equal(cards.filterCount(VOICES, "female"), 3);
    assert.equal(cards.filterCount(VOICES, "male"), 3);
    assert.equal(cards.hiddenCount(VOICES, "liat", "female"), 1, "female: dana hidden");
    assert.equal(cards.hiddenCount(VOICES, "liat", "male"), 2, "male: eli, omer hidden");
    assert.equal(cards.hiddenCount(VOICES, "dana", "female"), 0, "female, dana selected (shown anyway): nothing hidden → no toggle");
    const view = (gender: "all" | "female" | "male", selected: string, locale: "fr" | "en" | "he" = "fr") =>
      renderToStaticMarkup(
        createElement(cards.VoiceCardsView, {
          locale,
          labelId: "l",
          items: cards.cardVoices(VOICES, { gender, showAll: false, selected }),
          selected,
          gender,
          showAll: false,
          total: cards.filterCount(VOICES, gender),
          hidden: cards.hiddenCount(VOICES, selected, gender),
          playing: null,
          onPick() {},
          onGender() {},
          onShowAll() {},
          onListen() {},
        }),
      );
    assert.match(view("all", "liat"), />Voir les 6 voix</);
    assert.match(view("female", "liat"), />Voir les 3 voix féminines</);
    assert.match(view("male", "liat"), />Voir les 3 voix masculines</);
    assert.match(view("male", "liat", "en"), />See all 3 male voices</);
    assert.match(view("female", "liat", "he"), />להצגת כל 3 הקולות הנשיים</);
    assert.doesNotMatch(view("female", "dana"), /data-voice-show-all/, "nothing hidden for that filter → no toggle");
    // The selected voice hidden behind « Voir les N » is shown anyway (collapsed), in both filters it passes.
    assert.ok(cards.cardVoices(VOICES, { gender: "female", showAll: false, selected: "dana" }).some((v) => v.id === "dana"), "female collapsed: dana (not featured, selected) shown");
    assert.ok(cards.cardVoices(VOICES, { gender: "all", showAll: false, selected: "dana" }).some((v) => v.id === "dana"), "all collapsed: dana shown");
    assert.match(view("female", "dana"), /data-voice-id="dana"/);
  });

  await test("the filter clicked → the toggle counts that filter; expand scrolls the selected card into view on the CLICK only, never on mount", async () => {
    scrolled.length = 0;
    const m = await mount({ ...DRAFT, voiceId: "noa" });
    await settle();
    assert.deepEqual(scrolled, [], "mount: NO scroll write");
    await act(async () => fire(m.q('[role="radio"][data-id="female"]')!, "click"));
    await settle();
    assert.equal(m.q("[data-voice-show-all]")!.textContent, "Voir les 3 voix féminines", "the filter's own count");
    assert.deepEqual(scrolled, [], "a filter click: no scroll");
    await act(async () => fire(m.q("[data-voice-show-all]")!, "click"));
    await settle();
    assert.equal(m.q("[data-voice-show-all]")!.getAttribute("aria-expanded"), "true");
    assert.ok(m.q('[data-voice-card="dana"]'), "expanded: dana shown");
    assert.deepEqual(scrolled, ["noa"], "expand: the SELECTED card scrolled into view, once");
    await act(async () => fire(m.q("[data-voice-show-all]")!, "click"));
    await settle();
    assert.deepEqual(scrolled, ["noa"], "collapse: no scroll");
    assert.equal(m.edits.length, 0, "filter / show-all: no edit");
    assert.deepEqual(DOM_ERRORS.splice(0), [], "no error in a handler");
    await m.unmount();
  });

  // ── B. « Écouter » honesty ────────────────────────────────────────────────────────────────────────────────────
  await test("vox: each sample is the SELECTED call language's (none in that language → no sample, never another language's)", () => {
    const samples = { liat: { fr: "/s/liat-fr.mp3", he: "/s/liat-he.mp3" } } as unknown as Parameters<typeof listenUrl>[0];
    assert.equal(listenUrl(samples, "liat", "he"), "/s/liat-he.mp3");
    assert.equal(listenUrl(samples, "liat", "fr"), "/s/liat-fr.mp3");
    assert.equal(listenUrl(samples, "liat", "en"), null, "no English sample → no « Écouter » (not the French one)");
    assert.equal(listenUrl(samples, "liat", null), null, "no language picked → none");
  });

  await test("one-language samples (data): the line under the cards says which, in fr / en / he, unless it is the call language on screen", () => {
    assert.equal(cards.sampleLanguageLine("fr", "he", undefined), "Les extraits «\u202fÉcouter\u202f» sont en hébreu.");
    assert.equal(cards.sampleLanguageLine("en", "fr", undefined), "“Listen” samples are in French.");
    // VP 17/12: the Hebrew wording; the language name takes ב with no space (all three names).
    assert.equal(cards.sampleLanguageLine("he", "fr", undefined), "דוגמאות הקול מושמעות בצרפתית.");
    assert.equal(cards.sampleLanguageLine("he", "en", undefined), "דוגמאות הקול מושמעות באנגלית.");
    assert.equal(cards.sampleLanguageLine("he", "he", "fr"), "דוגמאות הקול מושמעות בעברית.");
    assert.equal(cards.sampleLanguageLine("fr", "he", "he"), null, "the samples ARE the call language on screen → no line");
    assert.equal(cards.sampleLanguageLine("fr", undefined, "he"), null, "no data → no line (vox: the samples follow the call language)");
    const CAP: Caps = { engineRow: false, languageRow: false, presets: false, pace: true, fineScales: [], moreSettings: false, developer: false, admin: false, micTest: false };
    const render = (cap: Caps, extra: Record<string, unknown> = {}, value: Draft = DRAFT) =>
      renderToStaticMarkup(createElement(VoiceModule, { locale: "fr", capabilities: cap, voices: VOICES, value, onChange() {}, ...extra } as never));
    const html = render(CAP, { sampleLanguage: "he" });
    const id = /<p id="([^"]+)"[^>]*data-voice-sample-language[^>]*>Les extraits « Écouter » sont en hébreu\.<\/p>/.exec(html.replace(/\u202f/g, " "));
    assert.ok(id, "the line under the cards");
    const described = [...html.matchAll(/<button[^>]*data-voice-listen="[^"]*"[^>]*>/g)].map((x) => x[0]);
    assert.ok(described.length >= 3 && described.every((b) => b.includes(`aria-describedby="${id![1]}"`)), "every toggle is described by it");
    assert.doesNotMatch(render(CAP), /data-voice-sample-language/, "presence: no data → no line");
    const LANGS = [
      { id: "he", label: "Hébreu" },
      { id: "fr", label: "Français" },
    ];
    assert.doesNotMatch(render({ ...CAP, languageRow: true }, { sampleLanguage: "he", languages: LANGS }, { ...DRAFT, language: "he" }), /data-voice-sample-language/, "call language he on the row = the samples' → no line");
    assert.match(render({ ...CAP, languageRow: true }, { sampleLanguage: "he", languages: LANGS }, { ...DRAFT, language: "fr" }), /data-voice-sample-language/, "call language fr, samples he → the line");
    // Reception passes its samples' one language as data.
    const props = reception.receptionModuleProps({ value: CLIENT_DEFAULT_VOICE, isAdmin: false, developerMode: false, sampleLanguage: "he" });
    assert.equal(props.sampleLanguage, "he", "reception: sampleLanguage passed through");
  });

  await test("the « Écouter » hint is UNDER the style section (after the cards and the pace), one sentence", () => {
    const CAP: Caps = { engineRow: false, languageRow: false, presets: false, pace: true, fineScales: [], moreSettings: false, developer: false, admin: false, micTest: false };
    const html = renderToStaticMarkup(createElement(VoiceModule, { locale: "fr", capabilities: CAP, voices: VOICES, value: DRAFT, onChange() {}, listenHint: true } as never));
    const hint = html.indexOf("data-voice-listen-hint");
    assert.ok(hint > 0, "the hint is drawn");
    assert.ok(hint > html.indexOf("data-vm-style"), "after the style section");
    assert.ok(hint > html.lastIndexOf("data-voice-listen="), "after the cards' toggles");
    const text = /data-voice-listen-hint="listenHint">([^<]*)</.exec(html)![1];
    assert.equal(text.split(/[.!?]\s/).length, 1, `one sentence: ${text}`);
    const mic = renderToStaticMarkup(createElement(VoiceModule, { locale: "fr", capabilities: { ...CAP, micTest: true }, voices: VOICES, value: DRAFT, onChange() {}, listenHint: true, startTest: async () => assert.fail("never") } as never));
    const micText = /data-voice-listen-hint="listenHintMic">([^<]*)</.exec(mic)![1].replace(/\u202f/g, " ").replace(/&#x27;/g, "'");
    assert.equal(micText, "« Écouter » fait entendre la voix seule ; le style s'entend au micro.", "the VP's sentence with the mic card");
    assert.ok(mic.indexOf("data-voice-listen-hint") > mic.indexOf("data-vm-style"), "under the style there too");
    assert.doesNotMatch(renderToStaticMarkup(createElement(VoiceModule, { locale: "fr", capabilities: CAP, voices: VOICES, value: DRAFT, onChange() {} } as never)), /data-voice-listen-hint/, "presence: not given → no hint");
  });

  // ── D. The summary, as a RULE (VP 17/12): in the panel only when a part is NOT on its own row; the host's string ──
  await test("summary rule: each part on its row → omitted; a part off its row → kept; lend-voice: none", () => {
    const LANGS = [
      { id: "fr", label: "Français" },
      { id: "en", label: "Anglais" },
    ];
    const LEAD: Caps = { engineRow: false, languageRow: true, presets: false, pace: true, fineScales: [], moreSettings: false, developer: false, admin: false, micTest: false };
    const LEND: Caps = { ...LEAD, voiceChoice: false, pace: false };
    const value = { ...DRAFT, language: "fr", pace: 3 };
    const props = (cap: Caps) => ({ locale: "fr" as const, capabilities: cap, voices: cap.voiceChoice === false ? [] : VOICES, languages: LANGS, value });
    // Each part's row: voice ↔ the cards with the checked one, rhythm ↔ the pace row, language ↔ the language row.
    assert.deepEqual(summaryPartsOnRows(props(LEAD)), [
      { part: "voice", text: "Liat", onRow: true },
      { part: "pace", text: "Rapide", onRow: true },
      { part: "language", text: "Français", onRow: true },
    ]);
    assert.deepEqual(summaryPartsOnRows(props({ ...LEAD, presets: true })).find((p) => p.part === "style"), undefined, "no preset picked: no style part");
    assert.deepEqual(summaryPartsOnRows({ ...props({ ...LEAD, presets: true }), value: { ...value, preset: "warm" } }).find((p) => p.part === "style"), { part: "style", text: "Chaleureux", onRow: true });
    assert.deepEqual(summaryLine(props(LEAD)), [], "vox lead: voice · rhythm · language all on rows → no line");
    assert.deepEqual(summaryLine(props(LEND)), [], "lend-voice: the language alone, on its row → no line");
    // Presence: a part planted OFF its row keeps the whole line.
    assert.deepEqual(lineFromParts([{ text: "Liat", onRow: true }, { text: "Rapide", onRow: false }]), ["Liat", "Rapide"], "a part off its row → the line is kept");
    assert.deepEqual(lineFromParts([{ text: "Liat", onRow: true }]), []);
    const render = (cap: Caps, dirty = true) =>
      renderToStaticMarkup(createElement(VoiceModule, { ...props(cap), onChange() {}, dirty, voiceChoiceNote: cap.voiceChoice === false ? "lendVoice" : undefined } as never));
    for (const cap of [LEAD, LEND]) {
      const h = render(cap);
      assert.doesNotMatch(h, /data-vm-summary[ =>]|data-vm-summary-part|Réglage actuel/, "no in-panel line");
      assert.match(h, /data-vm-summary-unsaved/, "dirty: the « Non enregistré » tag alone");
      assert.doesNotMatch(render(cap, false), /data-vm-summary/, "clean: nothing");
    }
  });

  await test("the HOST string is the module's (one source): no gender; reception's tile subtitle = « Liat · Normal »", () => {
    const CAP: Caps = { engineRow: false, languageRow: false, presets: false, pace: true, fineScales: [], moreSettings: false, developer: false, admin: false, micTest: false, summaryVoice: false };
    assert.equal(voiceSummaryText({ locale: "fr", capabilities: CAP, voices: VOICES, value: { ...DRAFT, pace: null } }), "Liat · Normal", "summaryVoice false only keeps the voice out of the in-panel line");
    assert.equal(voiceSummaryText({ locale: "fr", capabilities: CAP, voices: VOICES, value: { ...DRAFT, pace: 3 } }), "Liat · Rapide");
    // Reception: its tile subtitle / hero line = receptionSummaryText = the module's string over its data.
    const v = { ...CLIENT_DEFAULT_VOICE, voiceId: "liat" } as never;
    const text = reception.receptionSummaryText("fr", { value: v, isAdmin: false, choice: null, nameOf: () => "Liat" });
    assert.match(text, /^Liat · (Très lent|Lent|Normal|Rapide|Très rapide)$/, `no gender (« ${text} »)`);
    assert.doesNotMatch(text, /féminine|Féminine/);
    const form = readFileSync(join(ROOT, "app/[locale]/dashboard/config-form.tsx"), "utf8");
    assert.match(form, /const voiceSummary = receptionSummaryText\(moduleLocale\(locale\), \{ value: voice, isAdmin, choice: voiceChoice, nameOf: voiceNameOf \}\);/, "config-form's tile subtitle (and the hero) read it");
    assert.match(form, /summary: voiceSummary,/);
  });

  console.log(`\nvoice-module-q2a-cards: ${passed} passed`);
}

main().then(
  () => process.exit(0),
  (e) => {
    console.error(e);
    process.exit(1);
  },
);
