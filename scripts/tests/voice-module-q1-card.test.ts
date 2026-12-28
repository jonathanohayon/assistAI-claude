// Q1 of the voice module's quality pass (VP 16/12): the mic card's states, the summary line, access.
//   - states: ready / asking for the microphone (startTest's onPhase) / connecting / listening / Tamara speaking
//     (the session's onSpeaking, fed by the room's ACTIVE SPEAKERS) / ended, ALWAYS with its reason in a sentence:
//     the time limit, « you stopped », the other side, connection lost, mic refused (« Micro bloqué » + the help for
//     the viewer's OWN browser), any error. Ended keeps the conversation; with none the box is empty, no prompt;
//   - remaining time only with a known limit; labelled lines; each bubble dir="auto" with its figures in <bdi>;
//   - the summary: voice · style · rhythm · language, no gender, unset rhythm = « Normal », hidden parts omitted;
//   - access: the focus order over the module's markup, the reduced-motion rule in the module CSS, ≥ 44 px targets
//     and no text under 12 px in the card / the summary;
//   - the adapters: onPhase order, mic refusal → mic_refused, the drop reasons, the active speaker (received only).
// NO DOM in the units (renderToStaticMarkup + the headless hook runtime): the RENDERED bidi order of a Hebrew line
// is checked here on the markup (logical text + dir + the isolate), and in the browser by suite 96.
// Run with:  npx tsx scripts/tests/voice-module-q1-card.test.ts

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import Module from "node:module";
import { join } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { TEST_START_PATH } from "../../components/live-test/ask-agent";
import { testRoomEnd, testRoomSpeaker, type connectTestRoom } from "../../components/live-test/connect-test-room";
import { createReceptionStartTest, type ReceptionTestDeps } from "../../components/voice-module-adapters/reception-test";
import { createVoxStartTest } from "../../components/voice-module-adapters/vox-test";
import { joinMicRoom, micSpeaker, type MicRoomEnv, type MicRoomSdk } from "../../components/vox/mic-room-core";
import type { LiveMicDeps } from "../../components/vox/mic-transport";
import { detectMicHelpTarget, micHelpKey, micHelpSentence, MIC_HELP } from "../../components/voice-module/mic-help";
import { TEST_CARD_MESSAGES, VoiceTestError, voiceTestEndMessage, voiceTestErrorMessage } from "../../components/voice-module/test-messages";
import { TestCardLineView, TestCardView, useTestCard, type TestCardClock, type TestCardModel, type TestCardProps } from "../../components/voice-module/TestCard";
import type {
  VoiceModuleCapabilities,
  VoiceModuleDraft,
  VoiceModuleLocale,
  VoiceModuleProps,
  VoiceTestSession,
  VoiceTestSpeaker,
  VoiceTestStartOptions,
  VoiceTestState,
} from "../../components/voice-module/types";
import { summaryParts, voiceSummaryText } from "../../components/voice-module/summary";
import { createRuntime, settle } from "./fixtures/headless-hooks/hook-runtime";

const REPO = join(__dirname, "..", "..");
// Node cannot load CSS: a no-op loader for .css (VoiceModule imports its structure sheet), then VoiceModule.
(Module as unknown as { _extensions: Record<string, () => void> })._extensions[".css"] = () => {};
let VoiceModule: typeof import("../../components/voice-module/VoiceModule").VoiceModule;
let failures = 0;
const tests: { name: string; fn: () => Promise<void> | void }[] = [];
const test = (name: string, fn: () => Promise<void> | void) => tests.push({ name, fn });
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/'/g, "&#x27;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

// ── fakes ────────────────────────────────────────────────────────────────────

type FakeSession = VoiceTestSession & {
  stops: number;
  line: (who: "agent" | "caller", text: string) => void;
  state: (s: VoiceTestState, d?: { reason?: string }) => void;
  speak: (who: VoiceTestSpeaker) => void;
};

function fakeSession(limitMs: number | null, opts: { speaking?: boolean } = {}): FakeSession {
  const lineL = new Set<(l: { who: "agent" | "caller"; text: string }) => void>();
  const stateL = new Set<(s: VoiceTestState, d?: { reason?: string }) => void>();
  const speakL = new Set<(w: VoiceTestSpeaker) => void>();
  const s: FakeSession = {
    limitMs,
    stops: 0,
    onLine: (fn) => (lineL.add(fn), () => void lineL.delete(fn)),
    onState: (fn) => (stateL.add(fn), () => void stateL.delete(fn)),
    stop() {
      s.stops++;
    },
    line: (who, text) => [...lineL].forEach((fn) => fn({ who, text })),
    state: (st, d) => [...stateL].forEach((fn) => fn(st, d)),
    speak: (w) => [...speakL].forEach((fn) => fn(w)),
  };
  if (opts.speaking) s.onSpeaking = (fn) => (speakL.add(fn), () => void speakL.delete(fn));
  return s;
}

function fakeClock() {
  let t = 1_000_000;
  const timers = new Map<number, () => void>();
  let next = 1;
  const clock: TestCardClock & { advance: (ms: number) => void } = {
    now: () => t,
    setInterval: (fn) => (timers.set(next, fn), next++),
    clearInterval: (id) => void timers.delete(id as number),
    advance(ms) {
      t += ms;
      for (const fn of [...timers.values()]) fn();
    },
  };
  return clock;
}

function mountCard(props: TestCardProps, extra: { micHelp?: Parameters<typeof TestCardView>[0]["micHelp"] } = {}, clock = fakeClock()) {
  type M = ReturnType<ReturnType<typeof createRuntime>["mount"]> & { result: TestCardModel };
  const box: { m?: M } = {};
  const rt = createRuntime(() => box.m!.render());
  const m = rt.mount((p: TestCardProps) => useTestCard(p, clock), () => props) as M;
  box.m = m;
  const html = () => renderToStaticMarkup(createElement(TestCardView, { locale: props.locale, model: m.result, ...extra }));
  return { m, html, clock };
}

const pill = (h: string) => /data-vm-test-state[^>]*>(.*?)<\/p>/.exec(h)?.[1].replace(/<[^>]+>/g, "") ?? null;
const boxOf = (h: string) => /data-vm-test-box[^>]*>(.*?)<\/div><\/div><\/div><\/section>/.exec(h)?.[1] ?? null;

// ── states ───────────────────────────────────────────────────────────────────

test("phases: onPhase mic → « Autorisation du micro » (button disabled, its caption); connecting → « Connexion… »; then live", async () => {
  let opts: VoiceTestStartOptions | undefined;
  let resolve!: (s: VoiceTestSession) => void;
  const { m, html } = mountCard({ locale: "fr", startTest: (_d, o) => ((opts = o), new Promise((r) => (resolve = r))) });
  assert.equal(pill(html()), "Prêt");
  m.result.start();
  await settle();
  assert.equal(m.result.phase, "connecting", "before any phase: straight to connecting (as before)");
  opts!.onPhase!("mic");
  await settle();
  let h = html();
  assert.equal(m.result.phase, "mic");
  assert.equal(pill(h), "Autorisation du micro");
  assert.match(h, /data-vm-test-button[^>]*disabled=""|disabled=""[^>]*data-vm-test-button/);
  assert.match(h, /data-vm-test-caption[^>]*>Autorisez le micro dans la fenêtre du navigateur\.</);
  opts!.onPhase!("connecting");
  await settle();
  h = html();
  assert.equal(pill(h), "Connexion…");
  assert.match(h, /data-vm-test-caption[^>]*>Connexion à Tamara…</);
  resolve(fakeSession(null));
  await settle();
  assert.equal(pill(html()), "Tamara vous écoute");
  opts!.onPhase!("mic");
  await settle();
  assert.equal(m.result.phase, "live", "a late phase never moves a live card back");
  m.unmount();
});

test("speaking: the session's active speaker = agent → « Tamara parle » + the bars; null / caller → « Tamara vous écoute »; absent → never", async () => {
  const s = fakeSession(null, { speaking: true });
  const { m, html } = mountCard({ locale: "fr", startTest: async () => s });
  m.result.start();
  await settle();
  assert.equal(pill(html()), "Tamara vous écoute");
  s.speak("agent");
  await settle();
  let h = html();
  assert.equal(pill(h), "Tamara parle");
  assert.match(h, /data-vm-test-speaking="agent"/);
  assert.match(h, /data-vm-test-bars/);
  s.speak("caller");
  await settle();
  h = html();
  assert.equal(pill(h), "Tamara vous écoute");
  assert.doesNotMatch(h, /data-vm-test-bars/);
  s.speak("agent");
  m.result.stop();
  await settle();
  assert.equal(m.result.speaking, null, "cleared on stop");
  m.unmount();
  // he + en words
  for (const [locale, word] of [["he", "Tamara מדברת"], ["en", "Tamara is speaking"]] as const) {
    const s2 = fakeSession(null, { speaking: true });
    const c = mountCard({ locale, startTest: async () => s2 });
    c.m.result.start();
    await settle();
    s2.speak("agent");
    await settle();
    assert.equal(pill(c.html()), word);
    c.m.unmount();
  }
  // Absence: the same path, a session WITHOUT onSpeaking.
  const bare = fakeSession(null);
  const b = mountCard({ locale: "fr", startTest: async () => bare });
  b.m.result.start();
  await settle();
  bare.speak("agent");
  await settle();
  assert.equal(b.m.result.phase, "live", "control: live");
  assert.equal(pill(b.html()), "Tamara vous écoute");
  b.m.unmount();
});

const ENDED: Array<{ name: string; run: (s: FakeSession, m: { result: TestCardModel }, clock: ReturnType<typeof fakeClock>) => void; pill: string; sentence: string; alert: boolean }> = [
  { name: "the card's countdown reaches the limit", run: (_s, _m, c) => c.advance(120_000), pill: "Terminé", sentence: "Le test s'est arrêté : la limite de 2 min est atteinte.", alert: false },
  { name: "the session says limit", run: (s) => s.state("ended", { reason: "limit" }), pill: "Terminé", sentence: "Le test s'est arrêté : la limite de 2 min est atteinte.", alert: false },
  { name: "you stopped", run: (_s, m) => m.result.stop(), pill: "Terminé", sentence: "Vous avez arrêté le test.", alert: false },
  { name: "the other side ended it", run: (s) => s.state("ended", { reason: "remote" }), pill: "Terminé", sentence: "Tamara a mis fin au test.", alert: false },
  { name: "connection lost", run: (s) => s.state("error", { reason: "connection_lost" }), pill: "Interrompu", sentence: "La connexion s'est interrompue.", alert: true },
  { name: "an error", run: (s) => s.state("error", { reason: "unavailable" }), pill: "Interrompu", sentence: TEST_CARD_MESSAGES.fr.errors.unavailable, alert: true },
];

for (const c of ENDED) {
  test(`ended (${c.name}): « ${c.pill} » + the reason as a sentence, « Recommencer », the conversation kept`, async () => {
    const s = fakeSession(120_000);
    const { m, html, clock } = mountCard({ locale: "fr", startTest: async () => s });
    m.result.start();
    await settle();
    s.line("agent", "Bonjour, ici Tamara.");
    s.line("caller", "Bonjour");
    await settle();
    c.run(s, m, clock);
    await settle();
    const h = html();
    assert.equal(pill(h), c.pill);
    assert.notEqual(pill(h), "Prêt", "the bug killed: ended never reads « Prêt »");
    const id = new RegExp(`id="([^"]+)"[^>]*>${esc(c.sentence).replace(/[.?*+()[\]\\^$|{}]/g, "\\$&")}<`).exec(h)?.[1];
    assert.ok(id, `the sentence: ${c.sentence}`);
    assert.equal(/role="alert"/.test(h), c.alert, "role=alert only for a failure");
    assert.match(h, new RegExp(`aria-label="Recommencer le test" aria-describedby="${id}"`), "the button names the reason");
    assert.match(h, /data-vm-test-caption[^>]*>Recommencer</);
    assert.match(h, /data-vm-test-restart-icon/);
    assert.match(boxOf(h) ?? "", /data-vm-line="agent".*Bonjour, ici Tamara\..*data-vm-line="caller"/, "the last conversation is kept");
    assert.equal(s.stops, 1);
    m.result.start();
    await settle();
    assert.equal(m.result.phase, "live", "« Recommencer » starts again");
    assert.equal(m.result.lines.length, 0, "a new test starts with an empty box");
    m.unmount();
  });
}

test("ended with NO conversation: the box is empty, no prompt (« Recommencer » is the instruction)", async () => {
  const s = fakeSession(null);
  const { m, html } = mountCard({ locale: "fr", startTest: async () => s });
  assert.match(boxOf(html()) ?? "", /Appuyez sur le micro pour démarrer un test\./, "presence control: idle has the prompt");
  m.result.start();
  await settle();
  assert.match(boxOf(html()) ?? "", /En écoute…/, "presence control: live has its line");
  m.result.stop();
  await settle();
  assert.equal(boxOf(html()), "", "ended: empty box");
  m.unmount();
});

test("mic refused: « Micro bloqué » (not « Interrompu »), the bold line + the help for THIS browser; a Safari user never reads Chrome", async () => {
  const cases: Array<[VoiceModuleLocale, Parameters<typeof TestCardView>[0]["micHelp"], string, string]> = [
    ["fr", { browser: "chrome", platform: "desktop" }, "Micro bloqué", "Dans Chrome : cliquez sur l'icône à côté de l'adresse, activez le micro, puis recommencez."],
    ["fr", { browser: "safari", platform: "ios" }, "Micro bloqué", MIC_HELP.fr.iosSafari],
    ["en", { browser: "firefox", platform: "desktop" }, "Mic blocked", MIC_HELP.en.firefoxDesktop],
    ["he", { browser: "edge", platform: "desktop" }, "המיקרופון חסום", "ב-Edge: לחצו על הסמל שליד הכתובת, הפעילו את המיקרופון ואז התחילו מחדש."],
    ["fr", null, "Micro bloqué", MIC_HELP.fr.neutral],
  ];
  for (const [locale, target, chip, help] of cases) {
    const { m, html } = mountCard({ locale, startTest: () => Promise.reject(new VoiceTestError("mic_refused")) }, { micHelp: target });
    m.result.start();
    await settle();
    const h = html();
    assert.equal(pill(h), chip);
    assert.match(h, /role="alert" data-vm-test-error="mic_refused"/);
    assert.ok(h.includes(`<p class="m-0 font-semibold">${esc(TEST_CARD_MESSAGES[locale].errors.mic_refused)}</p>`), "line 1, bold");
    assert.ok(h.includes(esc(help)), `${locale}: ${help}`);
    if (target?.browser === "safari") assert.ok(!h.includes("Chrome"), "Safari: never « Chrome »");
    m.unmount();
  }
  // Another failure keeps « Interrompu » (the chip is the mic's only).
  const o = mountCard({ locale: "fr", startTest: () => Promise.reject(new VoiceTestError("no_microphone")) });
  o.m.result.start();
  await settle();
  assert.equal(pill(o.html()), "Interrompu");
  o.m.unmount();
});

test("remaining time: label + m:ss + meter ONLY with a known limit; one announcement at 30 s", async () => {
  const s = fakeSession(120_000);
  const { m, html, clock } = mountCard({ locale: "fr", startTest: async () => s });
  m.result.start();
  await settle();
  let h = html();
  assert.match(h, /role="timer" aria-label="Temps restant"/);
  assert.match(h, /<span aria-hidden="true">Temps restant<\/span><span data-vm-test-countdown[^>]*>2:00</);
  assert.match(h, /vm-meter[^"]*" style="width:100%"/);
  assert.ok(!h.includes(TEST_CARD_MESSAGES.fr.thirtySeconds), "no announcement yet");
  clock.advance(90_000);
  await settle();
  h = html();
  assert.match(h, /data-vm-test-state[^>]*>.*<span class="sr-only"> Plus que 30 secondes\.<\/span><\/p>/, "inside the status region");
  m.unmount();
  const n = mountCard({ locale: "fr", startTest: async () => fakeSession(null) });
  n.m.result.start();
  await settle();
  assert.equal(n.m.result.phase, "live", "control: live like the presence case");
  assert.doesNotMatch(n.html(), /role="timer"|Temps restant|vm-meter/);
  n.m.unmount();
});

// ── the conversation lines ───────────────────────────────────────────────────

test("lines: labelled « Tamara » / « Vous » (en You, he אתם); every bubble dir=auto", async () => {
  for (const [locale, caller] of [["fr", "Vous"], ["en", "You"], ["he", "אתם"]] as const) {
    const h = renderToStaticMarkup(
      createElement("div", null, createElement(TestCardLineView, { locale, line: { who: "agent", text: "a" } }), createElement(TestCardLineView, { locale, line: { who: "caller", text: "b" } })),
    );
    assert.match(h, /data-vm-line="agent"[^>]*><span class="vm-who[^"]*">Tamara<\/span><p dir="auto"/);
    assert.match(h, new RegExp(`data-vm-line="caller"[^>]*><span class="vm-who[^"]*">${caller}</span><p dir="auto"`));
  }
});

/** The HTML first-strong rule for dir=auto, on markup: <bdi> content is skipped (it is isolated). */
function autoDirection(bubble: string): "rtl" | "ltr" | null {
  const outside = bubble.replace(/<bdi>.*?<\/bdi>/g, "").replace(/<[^>]+>/g, "");
  for (const ch of outside) {
    if (/[֐-ࣿיִ-﷿ﹰ-﻿]/.test(ch)) return "rtl";
    if (/\p{L}/u.test(ch)) return "ltr";
  }
  return null;
}

test("rendered order (he « 9:30, מצוין. »): logical text kept, dir=auto, the time isolated → the bubble resolves RTL", () => {
  const h = renderToStaticMarkup(createElement(TestCardLineView, { locale: "he", line: { who: "caller", text: "9:30, מצוין." } }));
  const bubble = /<p dir="auto"[^>]*>(.*?)<\/p>/.exec(h)?.[1];
  assert.ok(bubble, "the bubble");
  assert.equal(bubble, "<bdi>9:30</bdi>, מצוין.", "the figure is isolated, the rest untouched");
  assert.equal(bubble.replace(/<[^>]+>/g, ""), "9:30, מצוין.", "logical text = the line, in order");
  assert.equal(autoDirection(bubble), "rtl", "first strong char outside the isolate is Hebrew");
  // Presence control for the sensor: a Latin line resolves LTR, a figure-only line has no strong char.
  assert.equal(autoDirection("<bdi>9</bdi> h <bdi>30</bdi>, parfait."), "ltr");
  const fr = renderToStaticMarkup(createElement(TestCardLineView, { locale: "fr", line: { who: "agent", text: "J'ai 9 h 30 ou 11 h." } }));
  assert.match(fr, />J&#x27;ai <bdi>9<\/bdi> h <bdi>30<\/bdi> ou <bdi>11<\/bdi> h\.</);
});

// ── the summary ──────────────────────────────────────────────────────────────

const CAPS: VoiceModuleCapabilities = { engineRow: true, languageRow: true, presets: true, pace: true, fineScales: [], moreSettings: false, developer: false, admin: false, micTest: true };
const VOICES = [
  { id: "liat", name: "Liat", gender: "female" as const, featured: true },
  { id: "noam", name: "Noam", gender: "male" as const, featured: true },
];
const LANGS = [
  { id: "fr", label: "Français" },
  { id: "he", label: "Hébreu" },
];
const DRAFT: VoiceModuleDraft = { engineId: "std", language: "fr", voiceId: "liat", preset: "warm", pace: 1, scales: {} };

test("summary: voice · style · rhythm · language, live from the draft; no gender; unset rhythm « Normal »; hidden parts omitted", () => {
  const base = { locale: "fr" as const, capabilities: CAPS, voices: VOICES, languages: LANGS, value: DRAFT };
  assert.deepEqual(summaryParts(base), ["Liat", "Chaleureux", "Lent", "Français"]);
  assert.deepEqual(summaryParts({ ...base, value: { ...DRAFT, pace: null } }), ["Liat", "Chaleureux", "Normal", "Français"]);
  assert.deepEqual(summaryParts({ ...base, value: { ...DRAFT, preset: null } }), ["Liat", "Lent", "Français"], "no preset: omitted");
  assert.deepEqual(summaryParts({ ...base, capabilities: { ...CAPS, presets: false, languageRow: false } }), ["Liat", "Lent"], "hidden by capability: omitted");
  assert.deepEqual(summaryParts({ ...base, capabilities: { ...CAPS, pace: false } }), ["Liat", "Chaleureux", "Français"]);
  assert.deepEqual(summaryParts({ ...base, value: { ...DRAFT, language: "xx" } }), ["Liat", "Chaleureux", "Lent"], "an unresolved language: omitted");
  assert.deepEqual(summaryParts({ ...base, value: { ...DRAFT, voiceId: "gone" }, currentVoiceOutsideList: { name: "Margot", gender: "female" } }).slice(0, 1), ["Margot"]);
  assert.deepEqual(summaryParts({ ...base, locale: "he", value: { ...DRAFT, pace: null } }), ["Liat", "חם", "רגיל", "Français"]);
  // #794 lend-voice (capability voiceChoice false + presets / pace off): ONLY what is visible, the language.
  assert.deepEqual(
    summaryParts({ ...base, capabilities: { ...CAPS, voiceChoice: false, presets: false, pace: false } }),
    ["Français"],
    "lend-voice: the voice name is hidden with its cards",
  );
  assert.deepEqual(summaryParts({ ...base, capabilities: { ...CAPS, voiceChoice: true } }).slice(0, 1), ["Liat"], "voiceChoice on: the name is back");
  // Q2 (VP 17/12, « each fact once »): every part is on its own row (cards, chips, pace, language) and the site's save
  // bar already says « Modifications non enregistrées », so the module draws NO summary line and NO « Non enregistré »
  // tag, even dirty (the in-panel rendering is deleted). The string is the HOST's (voiceSummaryText).
  const h = renderToStaticMarkup(createElement(VoiceModule, { ...base, engines: [{ id: "std", label: "Standard" }], onChange: () => {}, dirty: true, startTest: async () => fakeSession(null) }));
  assert.match(h, /data-voice-cards/, "presence: the module rendered (dirty)");
  assert.doesNotMatch(h, /data-vm-summary|Réglage actuel|Non enregistré/, "no in-panel line and no unsaved tag, even dirty");
  assert.equal(voiceSummaryText(base), "Liat · Chaleureux · Lent · Français", "the host's string: no gender, never « — »");
});

// ── access ───────────────────────────────────────────────────────────────────

test("focus order over the module's markup: engine / language rows → cards → style → test card; no positive tabindex", () => {
  const props: VoiceModuleProps = { locale: "fr", capabilities: CAPS, voices: VOICES, engines: [{ id: "std", label: "Standard" }], languages: LANGS, value: DRAFT, onChange: () => {}, startTest: async () => fakeSession(null) };
  const h = renderToStaticMarkup(createElement(VoiceModule, props));
  const at = (re: RegExp) => {
    const i = h.search(re);
    assert.ok(i >= 0, `present: ${re}`);
    return i;
  };
  const order = [/data-voice-row="engine"/, /data-voice-row="language"/, /data-voice-cards/, /data-vm-style/, /data-vm-test=/].map(at);
  assert.deepEqual([...order].sort((a, b) => a - b), order, "DOM order = the reading / tab order");
  assert.doesNotMatch(h, /tabindex="[1-9]/, "no positive tabindex reorders it");
  assert.doesNotMatch(h, /data-vm-summary-part/, "Q2: no in-panel summary line (every part on its row)");
  // The card's own focusables, in order: the mic button, then the conversation box (scrollable by keyboard).
  const card = h.slice(order[4]);
  assert.ok(card.indexOf("data-vm-test-button") < card.indexOf('role="log"'));
  assert.match(card, /role="log" aria-labelledby="[^"]+" tabindex="0"/);
});

test("reduced motion: the module CSS stops the card's animations and transitions (bars, pulse, spinner, meter, hover scale)", () => {
  const css = readFileSync(join(REPO, "components/voice-module/voice-module.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  const media = /@media \(prefers-reduced-motion: reduce\)\s*\{([\s\S]*?)\n\}/.exec(css)?.[1];
  assert.ok(media, "the rule exists");
  assert.match(media, /\.vm-test \*[^{]*\{[^}]*animation: none !important;[^}]*transition: none !important;/);
  assert.match(media, /\[data-vm-test-button\][^{]*\{[^}]*transform: none !important;/);
  // Presence control: the motion it stops exists outside the rule.
  const outside = css.replace(media, "");
  assert.match(outside, /\.vm-bars > span[^{]*\{[^}]*animation: vm-bar/);
  const card = readFileSync(join(REPO, "components/voice-module/TestCard.tsx"), "utf8");
  assert.match(card, /motion-safe:animate-pulse/);
  assert.doesNotMatch(card, /(?<!motion-safe:)\banimate-(pulse|spin)\b/, "every Tailwind animation is motion-safe too");
});

test("targets ≥ 44 px and no text under 12 px in the card (mute was ~28 px; the pill / label were 10 px)", () => {
  // (Q2: the module's summary line and tag are deleted, so VoiceSummary.tsx is gone; its string is summary.ts, no UI.)
  for (const f of ["TestCard.tsx"]) {
    const src = readFileSync(join(REPO, "components/voice-module", f), "utf8");
    assert.doesNotMatch(src, /text-\[(?:[0-9]|1[01])px\]|text-\[0?\.[0-6]\d*rem\]/, `${f}: no text under 12 px`);
  }
  const s = fakeSession(null);
  (s as { setMuted?: (m: boolean) => void }).setMuted = () => {};
  const { m, html } = mountCard({ locale: "fr", startTest: async () => s });
  m.result.start();
  return settle().then(() => {
    const h = html();
    const mute = /<button[^>]*data-vm-test-mute[^>]*class="([^"]*)"/.exec(h)?.[1] ?? "";
    assert.match(mute, /\bmin-h-11\b/, "mute ≥ 44 px tall");
    assert.match(mute, /\bmin-w-11\b/);
    assert.match(mute, /\btext-xs\b/);
    const btn = /<button[^>]*data-vm-test-button[^>]*class="([^"]*)"/.exec(h)?.[1] ?? "";
    assert.match(btn, /\bh-24 w-24\b/, "the mic button: 96 px");
    assert.match(/data-vm-test-state[^>]*class="([^"]*)"/.exec(h)?.[1] ?? "", /\btext-xs\b/, "the pill: 12 px");
    m.unmount();
  });
});

// ── the browser help ─────────────────────────────────────────────────────────

const UA = {
  chromeMac: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
  chromeWin: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
  edgeWin: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0",
  firefoxWin: "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:133.0) Gecko/20100101 Firefox/133.0",
  safariMac: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15",
  safariIphone: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1",
  chromeIphone: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/131.0.6778.73 Mobile/15E148 Safari/604.1",
  firefoxIphone: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) FxiOS/133.0 Mobile/15E148 Safari/605.1.15",
  chromeAndroid: "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36",
  edgeAndroid: "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36 EdgA/131.0.0.0",
  firefoxAndroid: "Mozilla/5.0 (Android 14; Mobile; rv:133.0) Gecko/133.0 Firefox/133.0",
  samsung: "Mozilla/5.0 (Linux; Android 14; SM-S918B) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/26.0 Chrome/122.0.0.0 Mobile Safari/537.36",
  opera: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 OPR/115.0.0.0",
  webview: "Mozilla/5.0 (Linux; Android 14; K; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/131.0.0.0 Mobile Safari/537.36",
  ipadDesktop: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15",
};

test("browser help: detected from the UA / UA-CH; one sentence per browser × platform; neutral when unknown", () => {
  const cases: Array<[string, Parameters<typeof detectMicHelpTarget>[1], number, ReturnType<typeof detectMicHelpTarget>, string]> = [
    [UA.chromeMac, null, 0, { browser: "chrome", platform: "desktop" }, "desktopIcon"],
    [UA.chromeWin, null, 0, { browser: "chrome", platform: "desktop" }, "desktopIcon"],
    [UA.edgeWin, null, 0, { browser: "edge", platform: "desktop" }, "desktopIcon"],
    [UA.firefoxWin, null, 0, { browser: "firefox", platform: "desktop" }, "firefoxDesktop"],
    [UA.safariMac, null, 0, { browser: "safari", platform: "desktop" }, "safariDesktop"],
    [UA.safariIphone, null, 5, { browser: "safari", platform: "ios" }, "iosSafari"],
    [UA.chromeIphone, null, 5, { browser: "chrome", platform: "ios" }, "iosApp"],
    [UA.firefoxIphone, null, 5, { browser: "firefox", platform: "ios" }, "iosApp"],
    [UA.chromeAndroid, null, 5, { browser: "chrome", platform: "android" }, "android"],
    [UA.edgeAndroid, null, 5, { browser: "edge", platform: "android" }, "android"],
    [UA.firefoxAndroid, null, 5, { browser: "firefox", platform: "android" }, "android"],
    [UA.ipadDesktop, null, 5, { browser: "safari", platform: "ios" }, "iosSafari"],
    [UA.samsung, null, 5, null, "neutral"],
    [UA.opera, null, 0, null, "neutral"],
    [UA.webview, null, 5, null, "neutral"],
    ["", null, 0, null, "neutral"],
    // UA-CH wins over a reduced UA string.
    [UA.chromeWin, { brands: [{ brand: "Not A(Brand" }, { brand: "Microsoft Edge" }, { brand: "Chromium" }], mobile: false, platform: "Windows" }, 0, { browser: "edge", platform: "desktop" }, "desktopIcon"],
    [UA.chromeWin, { brands: [{ brand: "Opera" }, { brand: "Chromium" }] }, 0, null, "neutral"],
  ];
  for (const [ua, data, touch, target, key] of cases) {
    const got = detectMicHelpTarget(ua, data, touch);
    assert.deepEqual(got, target, ua);
    assert.equal(micHelpKey(got), key, ua);
  }
  // Every sentence exists in fr / en / he, names its browser, and never names another one.
  for (const locale of ["fr", "en", "he"] as const) {
    for (const [ua, data, touch] of cases) {
      const target = detectMicHelpTarget(ua, data, touch);
      const text = micHelpSentence(locale, target);
      assert.ok(text.length > 10 && !text.includes("{browser}"), `${locale}: ${text}`);
      const names = ["Chrome", "Safari", "Firefox", "Edge"].filter((n) => text.includes(n));
      assert.deepEqual(names, target ? [{ chrome: "Chrome", safari: "Safari", firefox: "Firefox", edge: "Edge" }[target.browser]] : [], `${locale} ${ua}: ${text}`);
    }
  }
});

// ── the adapters ─────────────────────────────────────────────────────────────

const TOKEN = { url: "wss://rooms.example.com", token: "tok-example", roomName: "room-example", identity: "id-example", maxSeconds: 120, start: "mock-permit" };
/** The token route, then the second step. */
const answerOf = (url: unknown) => (String(url) === TEST_START_PATH ? new Response(null, { status: 204 }) : new Response(JSON.stringify(TOKEN), { status: 200 }));

test("reception adapter: onPhase connecting → mic (around the microphone publish); a refused mic → mic_refused; none → no_microphone", async () => {
  const phases: string[] = [];
  let fire!: Parameters<typeof connectTestRoom>[0];
  const ok: ReceptionTestDeps = {
    createAudio: () => null,
    load: async () => async (o) => {
      fire = o;
      const room = { disconnect: async () => {}, setMicrophoneEnabled: async () => undefined };
      o.onCreated(room);
      o.onTokenBody?.(TOKEN);
      o.onMicPrompt?.();
      return room;
    },
  };
  const session = await createReceptionStartTest({}, ok)(undefined, { onPhase: (p) => phases.push(p) });
  assert.deepEqual(phases, ["connecting", "mic"]);
  // Who speaks: the room's active speakers, replayed and live.
  fire.onActiveSpeaker?.("agent");
  const who: VoiceTestSpeaker[] = [];
  session.onSpeaking!((w) => who.push(w));
  fire.onActiveSpeaker?.("agent");
  fire.onActiveSpeaker?.(null);
  assert.deepEqual(who, ["agent", null], "replayed once, a repeat is not news");
  session.stop();
  for (const [kind, reason] of [["refused", "mic_refused"], ["no_microphone", "no_microphone"]] as const) {
    const deps: ReceptionTestDeps = {
      createAudio: () => null,
      load: async () => async (o) => {
        o.onCreated({ disconnect: async () => {}, setMicrophoneEnabled: async () => undefined });
        o.onMicPrompt?.();
        o.onMicFailure?.(kind);
        throw new Error("NotAllowedError");
      },
    };
    await assert.rejects(createReceptionStartTest({}, deps)(), (e: unknown) => e instanceof VoiceTestError && e.reason === reason);
  }
  // The real room helpers: a remote speaker = the agent; the server's close = remote, anything else = lost.
  assert.equal(testRoomSpeaker([{ isLocal: true }, { isLocal: false }]), "agent");
  assert.equal(testRoomSpeaker([{ isLocal: true }]), "caller");
  assert.equal(testRoomSpeaker([]), null);
  assert.equal(testRoomEnd(5), "remote"); // ROOM_DELETED
  assert.equal(testRoomEnd(4), "remote"); // PARTICIPANT_REMOVED
  assert.equal(testRoomEnd(0), "lost");
  assert.equal(testRoomEnd(undefined), "lost");
});

test("reception adapter: a drop near the limit → ended limit; the server's close → ended remote; lost → error connection_lost", async () => {
  for (const [elapsed, how, expected] of [
    [119_000, "lost", "ended:limit"],
    [30_000, "remote", "ended:remote"],
    [30_000, "lost", "error:connection_lost"],
    [30_000, undefined, "ended:remote"],
  ] as const) {
    let t = 0;
    let fire!: Parameters<typeof connectTestRoom>[0];
    const deps: ReceptionTestDeps = {
      createAudio: () => null,
      now: () => t,
      load: async () => async (o) => {
        fire = o;
        const room = { disconnect: async () => {}, setMicrophoneEnabled: async () => undefined };
        o.onCreated(room);
        o.onTokenBody?.(TOKEN);
        return room;
      },
    };
    const session = await createReceptionStartTest({}, deps)();
    const states: string[] = [];
    session.onState((s, d) => states.push(`${s}:${d?.reason ?? ""}`));
    t += elapsed;
    fire.onDisconnected(how);
    assert.deepEqual(states, ["live:", expected], `${elapsed} ${how}`);
  }
});

/** A minimal room SDK fake for the vox room step: records every call; the handlers are fired by the test. */
function voxRoom() {
  const calls: string[] = [];
  const handlers = new Map<string, (...a: unknown[]) => void>();
  class FakeRoom {
    localParticipant = {
      setMicrophoneEnabled: async (on: boolean) => (calls.push(`setMicrophoneEnabled(${on})`), { track: { mediaStreamTrack: { id: "mic" } as unknown as MediaStreamTrack } }),
      publishData: async () => void calls.push("publishData"),
    };
    on(e: string, fn: (...a: unknown[]) => void) {
      handlers.set(e, fn);
      return this;
    }
    async connect() {}
    async disconnect() {
      calls.push("disconnect");
    }
  }
  const sdk = {
    Room: FakeRoom as unknown as MicRoomSdk["Room"],
    RoomEvent: { TrackSubscribed: "trackSubscribed", Disconnected: "disconnected", DataReceived: "dataReceived", ActiveSpeakersChanged: "activeSpeakersChanged" },
    Track: { Kind: { Audio: "audio" } },
  } satisfies MicRoomSdk;
  const env: MicRoomEnv = { meter: () => ({ level: () => 0, stop: () => {} }), setInterval: () => 1, clearInterval: () => {} };
  return { calls, handlers, sdk, env };
}

test("vox adapter: onPhase mic (before the prompt) → connecting; refused → mic_refused; the active speaker received, nothing published", async () => {
  const room = voxRoom();
  const order: string[] = [];
  const deps: LiveMicDeps = {
    fetch: (async (url: unknown) => (order.push(String(url) === TEST_START_PATH ? "start" : "fetch"), answerOf(url))) as typeof fetch,
    getUserMedia: async () => (order.push("getUserMedia"), { getTracks: () => [] } as unknown as MediaStream),
    loadRoom: async () => (token, listeners) => joinMicRoom(room.sdk, token, listeners, room.env),
  };
  const session = await createVoxStartTest({ connectorId: "conn-example", profile: {} }, deps)(undefined, { onPhase: (p) => order.push(`phase:${p}`) });
  assert.deepEqual(order, ["phase:mic", "getUserMedia", "phase:connecting", "fetch", "start"]);
  const who: VoiceTestSpeaker[] = [];
  session.onSpeaking!((w) => who.push(w));
  const fire = room.handlers.get("activeSpeakersChanged");
  assert.ok(fire, "the room step listens to the active speakers");
  fire([{ isLocal: false }, { isLocal: true }]);
  fire([{ isLocal: true }]);
  fire([]);
  assert.deepEqual(who, ["agent", "caller", null]);
  assert.ok(!room.calls.some((c) => /publish/i.test(c)), "nothing published");
  assert.equal(micSpeaker("nope"), null);
  session.stop();
  fire([{ isLocal: false }]);
  assert.deepEqual(who, ["agent", "caller", null], "nothing after stop");
  const refused: LiveMicDeps = { ...deps, getUserMedia: async () => Promise.reject(Object.assign(new Error("x"), { name: "NotAllowedError" })) };
  await assert.rejects(createVoxStartTest({ connectorId: "c", profile: {} }, refused)(), (e: unknown) => e instanceof VoiceTestError && e.reason === "mic_refused");
});

test("vox adapter: a drop at the limit → ended { reason: limit }", async () => {
  const room = voxRoom();
  let t = 0;
  const deps: LiveMicDeps = {
    fetch: (async (url: unknown) => answerOf(url)) as typeof fetch,
    getUserMedia: async () => ({ getTracks: () => [] }) as unknown as MediaStream,
    loadRoom: async () => (token, listeners) => joinMicRoom(room.sdk, token, listeners, room.env),
  };
  const session = await createVoxStartTest({ connectorId: "c", profile: {}, now: () => t, endToleranceMs: 2000 }, deps)();
  const states: string[] = [];
  session.onState((s, d) => states.push(`${s}:${d?.reason ?? ""}`));
  t = 119_000;
  room.handlers.get("disconnected")!();
  assert.deepEqual(states, ["live:", "ended:limit"]);
});

test("every ended sentence says « test », never call / appel / שיחה (VP 16/12)", () => {
  for (const loc of ["fr", "en", "he"] as const) {
    const ended = TEST_CARD_MESSAGES[loc].ended as Record<string, string>;
    for (const [k, v] of Object.entries(ended)) {
      assert.ok(!/\bappel\b|\bcall\b|שיחה/i.test(v), `${loc} ended.${k} says call: « ${v} »`);
    }
  }
  // Presence: the matcher sees the old wording.
  assert.ok(/\bappel\b|\bcall\b|שיחה/i.test("Tamara a mis fin à l'appel."), "the sensor sees « appel »");
});

test("the limit sentence agrees with its number: m = 1, 2, 30 in fr / en / he (VP 16/12: never « 1 דקות »)", () => {
  const at = (loc: "fr" | "en" | "he", m: number) => voiceTestEndMessage(loc, { kind: "limit", limitMs: m * 60_000 });
  assert.equal(at("fr", 1), "Le test s'est arrêté : la limite de 1 min est atteinte.");
  assert.equal(at("fr", 2), "Le test s'est arrêté : la limite de 2 min est atteinte.");
  assert.equal(at("fr", 30), "Le test s'est arrêté : la limite de 30 min est atteinte.");
  assert.equal(at("en", 1), "The test stopped: the 1-minute limit was reached.");
  assert.equal(at("en", 2), "The test stopped: the 2-minute limit was reached.");
  assert.equal(at("en", 30), "The test stopped: the 30-minute limit was reached.");
  assert.equal(at("he", 1), "הבדיקה נעצרה: הגעתם למגבלה של דקה אחת.");
  assert.equal(at("he", 2), "הבדיקה נעצרה: הגעתם למגבלה של 2 דקות.");
  assert.equal(at("he", 30), "הבדיקה נעצרה: הגעתם למגבלה של 30 דקות.");
  // Presence: the old form is the one this test exists to refuse.
  assert.notEqual(at("he", 1), "הבדיקה נעצרה: הגעתם למגבלה של 1 דקות.");
});

test("connection lost is ONE sentence until tamaraVlad says which tests are metered (VP 16/12)", () => {
  assert.equal(TEST_CARD_MESSAGES.fr.errors.connection_lost, "La connexion s'est interrompue.");
  assert.equal(TEST_CARD_MESSAGES.en.errors.connection_lost, "The connection dropped.");
  assert.equal(TEST_CARD_MESSAGES.he.errors.connection_lost, "החיבור נקטע.");
});

test("« connection lost » names the minutes ONLY on a metered test: data from the adapter (VP / tamaraVlad 16/12)", () => {
  // The sentence per case.
  assert.equal(voiceTestErrorMessage("fr", "connection_lost", null, true), "La connexion s'est interrompue. Seul le temps écoulé est décompté de vos minutes.");
  assert.equal(voiceTestErrorMessage("fr", "connection_lost", null, false), "La connexion s'est interrompue.");
  assert.equal(voiceTestErrorMessage("fr", "connection_lost", null), "La connexion s'est interrompue.", "absent = not metered");
  assert.equal(voiceTestErrorMessage("en", "connection_lost", null, true), "The connection dropped. Only the elapsed time counts toward your minutes.");
  assert.equal(voiceTestErrorMessage("he", "connection_lost", null, true), "החיבור נקטע. רק הזמן שחלף ירד מהדקות שלכם.");
  // metered never leaks into another reason's sentence.
  assert.equal(voiceTestErrorMessage("fr", "failed", null, true), TEST_CARD_MESSAGES.fr.errors.failed);
});

test("both site adapters declare their tests METERED; the hub default is not (tamaraVlad 16/12, from code)", async () => {
  const { createSessionHub } = await import("../../components/voice-module-adapters/session-hub");
  assert.equal(createSessionHub(() => {}).session.metered, false, "default: not metered");
  assert.equal(createSessionHub(() => {}, { metered: true }).session.metered, true, "presence: the flag is carried");
  const { readFileSync } = await import("node:fs");
  for (const f of ["components/voice-module-adapters/reception-test.ts", "components/voice-module-adapters/vox-test.ts"]) {
    const src = readFileSync(f, "utf8");
    assert.match(src, /createSessionHub\([\s\S]*?\{ metered: true \}\)/, `${f} declares metered: true`);
  }
});

(async () => {
  ({ VoiceModule } = await import("../../components/voice-module/VoiceModule"));
  for (const t of tests) {
    try {
      await t.fn();
      console.log(`ok   ${t.name}`);
    } catch (e) {
      failures++;
      console.log(`FAIL ${t.name}\n     ${e instanceof Error ? e.stack : String(e)}`);
    }
  }
  console.log(`\n${tests.length - failures}/${tests.length} passed`);
  if (failures) process.exit(1);
})();
