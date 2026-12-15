// B4: « Tester au micro » (components/vox/MicTest.tsx + use-mic-test.ts), on
// the MOCK transport (components/vox/mic-transport-mock.ts), fr and en:
//   1. each of the nine states renders its approved sentence (errors as calm
//      role="alert" lines), the four stated lines (one relay line per
//      role, VP 14/12), the yellow pill and the still bars of the header, French typography (U+202F), and the limit's
//      sentence = the agent test's 429 sentence (one budget, one sentence);
//   2. the REAL hook (driven by the no-DOM hook runtime) with the mock:
//      idle → asking → connecting → live → ended, and every error; nothing is
//      asked before the click; the timer ticks from the hook's own clock and
//      AUTO-ENDS at 2:00 (fake clock), closing the session; « Terminer »
//      stops; leaving the page and unmounting disconnect;
//   3. mutants: the permission asked at mount, no auto-end, an error showing
//      raw text: each fails its check.
// Mock data only; no room, no SDK, no network.
// Run with:  npx tsx scripts/tests/vox-mic-test.test.ts
import assert from "node:assert/strict";

import { createElement, useEffect, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createMicState, micReduce, type MicEvent, type MicState } from "tamara-voice/ui-core";

import { voxClientMessages } from "../../components/vox/client-messages";
import { VOX_MESSAGES } from "../../components/vox/i18n";
import type { VoxLocale } from "../../components/vox/locales";
import { MicTestView, type MicTestMode } from "../../components/vox/MicTest";
import { createMockMicTransport, type MockMicTransport } from "../../components/vox/mic-transport-mock";
import { useMicTest, type MicClock, type MicStartFailure, type UseMicTest } from "../../components/vox/use-mic-test";
import { VoxIntlProvider } from "../../components/vox/VoxIntlProvider";
import { createRuntime, settle } from "./fixtures/headless-hooks/hook-runtime";

// tamara-voice ≥ 0.4.1 carries a "default" export condition: "tamara-voice/ui-core"
// resolves natively under tsx (CommonJS), with no resolver shim.
assert.match(require.resolve("tamara-voice/ui-core"), /node_modules\/tamara-voice\/dist\/ui-core\/index\.js$/);

const h = createElement as unknown as (type: unknown, props?: object | null, ...children: ReactNode[]) => ReactElement;
const N = " ";

// ── The browser the hook sees: pagehide listeners only ──────────────────────
type Listener = () => void;
const listeners = new Map<string, Set<Listener>>();
(globalThis as unknown as { window: unknown }).window = {
  addEventListener: (type: string, fn: Listener) => {
    if (!listeners.has(type)) listeners.set(type, new Set());
    listeners.get(type)!.add(fn);
  },
  removeEventListener: (type: string, fn: Listener) => listeners.get(type)?.delete(fn),
};
const firePagehide = () => [...(listeners.get("pagehide") ?? [])].forEach((fn) => fn());

// ── Rendering ───────────────────────────────────────────────────────────────
const decode = (s: string) =>
  s.replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
const text = (html: string) => decode(html.replace(/<[^>]+>/g, " ")).replace(/[ \t\n]+/g, " ").trim();
const alertsOf = (html: string) => [...html.matchAll(/<p[^>]*role="alert"[^>]*>([\s\S]*?)<\/p>/g)].map((m) => text(m[1]));

function view(locale: VoxLocale, state: MicState, mode: MicTestMode = "voice", startFailure: MicStartFailure | null = null) {
  return renderToStaticMarkup(
    h(VoxIntlProvider, { locale, timeZone: "UTC", messages: voxClientMessages(locale, "account") }, h(MicTestView, { state, startFailure, mode, onStart() {}, onStop() {} })),
  );
}

const T0 = 1_000_000;
const run = (...events: MicEvent[]) => events.reduce(micReduce, createMicState());
const LIVE: MicEvent[] = [{ type: "start" }, { type: "permission_granted" }, { type: "connected", now: T0 }];
const STATES: Record<string, MicState> = {
  idle: createMicState(),
  asking: run({ type: "start" }),
  connecting: run({ type: "start" }, { type: "permission_granted" }),
  live: run(...LIVE, { type: "level", value: 0.5 }, { type: "tick", now: T0 + 42_000 }),
  ended: run(...LIVE, { type: "stop", now: T0 + 72_000 }),
  refused: run({ type: "start" }, { type: "permission_failed", reason: "refused" }),
  noMicrophone: run({ type: "start" }, { type: "permission_failed", reason: "no_microphone" }),
  connectionLost: run(...LIVE, { type: "disconnected", now: T0 + 5_000 }),
  limit: run({ type: "start" }, { type: "limited", retryAfterMinutes: 20 }),
};

/** The approved sentence of each state (the proposal's table), per locale. */
const EXPECT: Record<VoxLocale, Record<string, string[]>> = {
  fr: {
    idle: ["Tester au micro"],
    asking: ["Autorisez le micro dans la fenêtre de votre navigateur."],
    connecting: ["Connexion à votre agent…"],
    live: ["0:42 / 2:00", `Parlez${N}: votre agent vous écoute.`, "Terminer le test"],
    ended: [`Test terminé${N}: 1 min 12 s, comptée dans vos minutes d'appel.`, "Tester encore"],
    refused: ["Le micro est bloqué pour ce site. Autorisez-le dans les réglages du navigateur (l'icône à gauche de l'adresse), puis réessayez."],
    noMicrophone: ["Aucun micro n'a été trouvé. Branchez-en un, puis réessayez."],
    connectionLost: ["La connexion s'est interrompue. Seul le temps écoulé est compté. Réessayez."],
    limit: ["Trop de tests d'affilée. Réessayez dans quelques minutes."],
    startFailed: ["Le test n'a pas pu démarrer. Réessayez dans un instant."],
    connectorOff: [`Cet agent est désactivé${N}: réactivez-le dans ses réglages pour le tester au micro.`],
  },
  en: {
    idle: ["Test with your microphone"],
    asking: ["Allow the microphone in your browser's prompt."],
    connecting: ["Connecting to your agent…"],
    live: ["0:42 / 2:00", "Speak: your agent is listening.", "End the test"],
    ended: ["Test ended: 1 min 12 s, counted in your call minutes.", "Test again"],
    refused: ["The microphone is blocked for this site. Allow it in the browser's settings (the icon next to the address), then try again."],
    noMicrophone: ["No microphone was found. Plug one in, then try again."],
    connectionLost: ["The connection dropped. Only the elapsed time is counted. Try again."],
    limit: ["Too many tests in a row. Try again in a few minutes."],
    startFailed: ["The test couldn't start. Try again in a moment."],
    connectorOff: ["This agent is off: turn it back on in its settings to test it with your microphone."],
  },
};
// French typography (U+202F before « : »), as every mic line; line 1's words are the try card's (#690).
const RECORD_LINE_FR = `Nous ne conservons ni votre voix ni vos mots${N}: ils sont traités en direct, y compris par nos fournisseurs de voix, pour vous répondre. Nous gardons la date et la durée du test${N}: il compte dans vos minutes d'appel et n'apparaît pas dans vos appels.`;
const LINES: Record<VoxLocale, { stated: string[]; relay: string; relayLead: string }> = {
  fr: {
    // VP 14/12: ONE limit + cost line under the button; the record line (#687) and the relay line in the « i ».
    stated: ["2 minutes maximum, décomptées de vos minutes d'appel.", RECORD_LINE_FR],
    relay: `Chaque phrase que vous dites part vers votre agent${N}; Tamara dit sa réponse.`,
    relayLead: "Tamara répond, et interroge votre agent quand il le faut.",
  },
  en: {
    stated: ["2 minutes at most, counted in your call minutes.", "We don't keep your voice or your words: they are processed live, including by our voice suppliers, to answer you. We keep the test's date and length: it counts in your call minutes and doesn't appear in your calls."],
    relay: "Everything you say goes to your agent; Tamara speaks its answer.",
    relayLead: "Tamara answers, and asks your agent when needed.",
  },
};
const ERRORS = new Set(["refused", "noMicrophone", "connectionLost", "limit"]);

/** #687: the mic test's record line, as stored in messages/vox. */
const RECORD_LINE: Record<VoxLocale, string> = {
  fr: RECORD_LINE_FR,
  en: "We don't keep your voice or your words: they are processed live, including by our voice suppliers, to answer you. We keep the test's date and length: it counts in your call minutes and doesn't appear in your calls.",
};
/** The record line's rules: line 1 = the try card's first sentence; never « not recorded »; no figure (unbounded retention). */
function recordLineOffenders(locale: VoxLocale, line: string): string[] {
  const out: string[] = [];
  const tryFirst = VOX_MESSAGES[locale].Vox.tryAgent.voice.tip.record.split(/(?<=\.) /)[0];
  // The words are compared; the space before « : » is the typography's (the try card's stored text has a plain one).
  const words = (x: string) => x.replace(/[\u202f ]([;:?!])/g, " $1");
  if (words(line.split(/(?<=\.) /)[0]) !== words(tryFirst)) out.push(`line 1 is not the try card's: « ${tryFirst} »`);
  if (/n'est pas enregistr|rien n'est enregistr|not recorded|nothing is recorded/i.test(line)) out.push("says « not recorded »");
  if (/\d/.test(line)) out.push("a figure (no bound in the code: no retention claim)");
  if (!(locale === "fr" ? /date et la durée/.test(line) : /date and length/.test(line))) out.push("line 2 does not say the date and length are kept");
  return out;
}

/** The error check: exactly one role="alert" line, and it IS the approved sentence. */
function checkError(html: string, sentence: string) {
  assert.deepEqual(alertsOf(html), [sentence], "one calm alert line with the approved sentence");
}

/** The 429 check: the agent test's sentence, and no figure in it. */
function checkLimit(html: string, agent429: string) {
  checkError(html, agent429);
  assert.ok(!/\d/.test(alertsOf(html)[0]), "the 429 sentence carries no minutes figure");
}

/** The voice bars at rest: none (VP 14/12: a still, tall, uneven meter reads as a frozen live one). */
function idleMeterOffenders(html: string, live: boolean): string[] {
  const bars = /<span class="vx-bars vx-acct-mic__bars"[^>]*>/.test(html);
  if (live) return bars ? [] : ["live: no bars"];
  return bars ? ["at rest: voice bars drawn (a frozen live meter)"] : [];
}
assert.deepEqual(idleMeterOffenders('<div><span class="vx-bars vx-acct-mic__bars" data-vx-bars="driven" aria-hidden="true"><i></i><i></i></span></div>', false).length, 1, "mutant: bars at rest (the uneven still meter) are RED");

// ── 1. Every state's sentence, fr and en ────────────────────────────────────
for (const locale of ["fr", "en"] as const) {
  for (const [name, state] of Object.entries(STATES)) {
    const html = view(locale, state);
    const body = text(html);
    for (const s of EXPECT[locale][name]) assert.ok(body.includes(s), `${locale} ${name}: shows « ${s} » in: ${body}`);
    for (const s of LINES[locale].stated) assert.ok(body.includes(s), `${locale} ${name}: states « ${s} »`);
    if (ERRORS.has(name)) checkError(html, EXPECT[locale][name][0]);
    else assert.deepEqual(alertsOf(html), [], `${locale} ${name}: no alert`);
  }
  // VP 14/12: one relay line PER ROLE (voice: each sentence goes to the agent; lead: Tamara asks it when needed).
  assert.ok(text(view(locale, STATES.idle, "voice")).includes(LINES[locale].relay));
  assert.ok(!text(view(locale, STATES.idle, "voice")).includes(LINES[locale].relayLead), `${locale}: voice → not the lead line`);
  assert.ok(text(view(locale, STATES.idle, "lead")).includes(LINES[locale].relayLead), `${locale}: lead → its own line`);
  assert.ok(!text(view(locale, STATES.idle, "lead")).includes(LINES[locale].relay), `${locale}: lead → not the voice line`);
  // The header's one action is the yellow pill (on the ultramarine header); the « i » beside it holds the relay
  // and the record lines; under it, only the hint and the ONE limit + cost line.
  for (const [name, st] of Object.entries(STATES)) {
    const html = view(locale, st);
    for (const b of html.match(/<button class="vx-btn[^>]*>|<button type="button" class="vx-btn[^>]*>/g) ?? []) assert.match(b, /vx-btn--signal/, `${locale} ${name}: a yellow pill: ${b}`);
    assert.match(html, /data-infotip="mic"/, `${locale} ${name}: the « i » beside the button`);
    const note = /<div[^>]*data-infotip-note="mic"[\s\S]*?<\/div>/.exec(html)?.[0] ?? "";
    assert.ok(text(note).includes(LINES[locale].relay) && text(note).includes(LINES[locale].stated[1]), `${locale} ${name}: relay + the record line in the note`);
    const under = html.slice(html.indexOf("vx-acct-mic__hint"));
    assert.equal((under.match(/<p /g) ?? []).length, 1, `${locale} ${name}: under the button, the hint + one line only`);
    // VP 14/12: no bars at rest (a frozen tall meter reads as live); bars only while a session is live.
    assert.deepEqual(idleMeterOffenders(html, name === "live"), [], `${locale} ${name}: bars only while live`);
  }
  // The plural: a 1-minute limit reads in the singular.
  const one = text(view(locale, { ...STATES.idle, limitMs: 60_000 } as MicState));
  assert.ok(one.includes(locale === "fr" ? "1 minute maximum, décomptée de vos minutes d'appel." : "1 minute at most, counted in your call minutes."), `${locale}: the singular`);
  // The meter: half the bars lit at level 0.5, an accessible meter + timer.
  const live = view(locale, STATES.live);
  assert.equal((live.match(/<i data-on=""><\/i>/g) ?? []).length, 4, "level 0.5 → 4 of 7 bars");
  assert.match(live, /role="meter"[^>]*aria-valuenow="50"/);
  assert.match(live, /role="timer"/);
  // The 429 (VP 07/12: one budget, one sentence): with Retry-After = without =
  // the agent test's rate_limited sentence, word for word; no minutes figure.
  const agent429 = (VOX_MESSAGES[locale].Vox.account as unknown as { agent: { refused: { rate_limited: string } } }).agent.refused.rate_limited;
  const withRetry = view(locale, STATES.limit);
  const noRetry = view(locale, run({ type: "start" }, { type: "limited" }));
  checkLimit(withRetry, agent429);
  checkLimit(noRetry, agent429);
  assert.deepEqual(alertsOf(withRetry), alertsOf(noRetry), `${locale}: the 429 reads the same with or without Retry-After`);
  const minutesBearing = locale === "fr" ? "Trop de tests d'affilée. Réessayez dans 20 minutes." : "Too many tests in a row. Try again in 20 minutes.";
  assert.throws(
    () => checkLimit(withRetry.replace(/(role="alert"[^>]*>)[^<]*/, (_, open: string) => open + minutesBearing), agent429),
    /approved sentence|minutes figure/,
    `${locale}: mutant: a minutes-bearing limit sentence is caught`,
  );
  // The auto-end's sentence and the short durations.
  const timeUp = text(view(locale, run(...LIVE, { type: "tick", now: T0 + 120_000 })));
  assert.ok(timeUp.includes(locale === "fr" ? `Test terminé${N}: 2 min, comptée` : "Test ended: 2 min, counted"), `${locale}: the auto-end sentence: ${timeUp}`);
  const short = text(view(locale, run(...LIVE, { type: "stop", now: T0 + 9_400 })));
  assert.ok(short.includes(locale === "fr" ? `Test terminé${N}: 9 s,` : "Test ended: 9 s,"), `${locale}: seconds only: ${short}`);
}

// French typography: a narrow no-break space before « ; : ? ! » and inside « ».
function typographyOffenders(strings: string[]): string[] {
  return strings.filter((s) => / [;:?!]/.test(s) || /[^\s][;:?!](?=\s|$)/.test(s) || /«(?! )|(?<! )»/.test(s));
}
const leaves = (o: unknown): string[] => (typeof o === "string" ? [o] : typeof o === "object" && o ? Object.values(o).flatMap(leaves) : []);
const frMic = leaves((VOX_MESSAGES.fr.Vox.account as unknown as { voiceStyle: unknown }).voiceStyle);
assert.ok(frMic.length > 20);
assert.deepEqual(typographyOffenders(frMic), [], "fr: U+202F before ; : ? ! and inside « »");
// VP 14/12: the header's test uses the SAVED voice and style; the hint says so (never « ci‑dessus » / « plus bas »).
for (const l of ["fr", "en"] as const) {
  const hint = (VOX_MESSAGES[l].Vox.account as unknown as { voiceStyle: { mic: { rowHint: string } } }).voiceStyle.mic.rowHint;
  assert.equal(hint, l === "fr" ? "Avec la voix et le style enregistrés, sans passer par le numéro." : "With the saved voice and style, without going through the number.", `${l}: the hint`);
}
assert.deepEqual(typographyOffenders(["Parlez : votre agent", "Parlez: votre agent", "« micro »"]).length, 3, "mutant: the typography check catches a plain space, none, and bare guillemets");
console.log("✓ view: the nine states' sentences (fr, en), the stated lines, calm alerts, the 429 sentence, typography");

// ── 2. The real hook on the mock transport ──────────────────────────────────
type FakeClock = MicClock & { advance: (ms: number) => void; active: () => number };
function fakeClock(): FakeClock {
  let t = T0;
  let next = 0;
  const timers = new Map<number, { fn: () => void; ms: number; at: number }>();
  return {
    now: () => t,
    setInterval: (fn, ms) => {
      timers.set(++next, { fn, ms, at: t + ms });
      return next;
    },
    clearInterval: (id) => void timers.delete(id as number),
    advance(ms) {
      const end = t + ms;
      for (;;) {
        const due = [...timers.values()].filter((x) => x.at <= end).sort((a, b) => a.at - b.at)[0];
        if (!due) break;
        t = due.at;
        due.at += due.ms;
        due.fn();
      }
      t = end;
    },
    active: () => timers.size,
  };
}

type Hook = (p: Parameters<typeof useMicTest<string>>[0]) => UseMicTest;
type Mounted = { readonly result: UseMicTest; unmount: () => void; mock: MockMicTransport<string>; clock: FakeClock };

async function mountMic(hook: Hook = useMicTest, clock: FakeClock = fakeClock()): Promise<Mounted> {
  const mock = createMockMicTransport<string>();
  const props = { transport: mock.transport, profile: "mock-profile", clock };
  let m: { render: () => void; result: UseMicTest; unmount: () => void } | null = null;
  const rt = createRuntime(() => m!.render());
  m = rt.mount(hook, () => props);
  await settle();
  const mm = m;
  return {
    get result() {
      return mm.result;
    },
    unmount: () => mm.unmount(),
    mock,
    clock,
  };
}
const phase = (m: Mounted) => m.result.state.phase;
async function click(m: Mounted, what: "start" | "stop") {
  if (what === "start") void m.result.start();
  else m.result.stop();
  await settle();
}
async function step(fn: () => void) {
  fn();
  await settle();
}
async function goLive(m: Mounted) {
  await click(m, "start");
  await step(m.mock.grant);
  await step(m.mock.connected);
  assert.equal(phase(m), "live");
}

/** Nothing asked at load: the microphone prompt only follows the click. */
async function checkNoAskBeforeClick(hook: Hook) {
  const m = await mountMic(hook);
  assert.equal(m.mock.calls.asked, 0, "no microphone request before the click");
  assert.equal(phase(m), "idle");
  m.unmount();
}
/** The hook's own clock ends the test at 2:00 and closes the session. */
async function checkAutoEnd(clock: FakeClock) {
  const m = await mountMic(useMicTest, clock);
  await goLive(m);
  for (let i = 0; i < 24; i++) await step(() => m.clock.advance(5_000));
  assert.equal(phase(m), "ended", "auto-ended at the limit");
  assert.equal(m.result.state.phase === "ended" && m.result.state.reason, "time_limit");
  assert.equal(m.mock.calls.stops, 1, "the session is disconnected at 2:00");
  assert.equal(m.clock.active(), 0, "the timer stops with the session");
  m.unmount();
}

/** Mutant: the hook asks for the microphone at mount. */
function useMicTestAskingAtMount(p: Parameters<Hook>[0]): UseMicTest {
  const r = useMicTest(p);
  useEffect(() => {
    void r.start();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the mutant: once, at mount
  }, []);
  return r;
}

async function main() {
  // The happy path: idle → asking → connecting → live → ended (« Terminer »).
  await checkNoAskBeforeClick(useMicTest);
  {
    const m = await mountMic();
    await click(m, "start");
    assert.equal(phase(m), "asking");
    assert.equal(m.mock.calls.asked, 1, "asked at the click");
    await step(m.mock.grant);
    assert.equal(phase(m), "connecting");
    assert.deepEqual(m.mock.calls.connects, ["mock-profile"], "connects with the profile");
    await step(m.mock.connected);
    assert.equal(phase(m), "live");
    await step(() => m.mock.level(0.5));
    assert.equal(m.result.state.phase === "live" && m.result.state.level, 0.5);
    await step(() => m.clock.advance(42_000));
    assert.ok(text(view("fr", m.result.state)).includes("0:42 / 2:00"), "the hook's clock drives the timer");
    // A second click while live starts nothing.
    await click(m, "start");
    assert.equal(m.mock.calls.asked, 1);
    await step(() => m.clock.advance(30_000));
    await click(m, "stop");
    assert.equal(phase(m), "ended");
    assert.equal(m.mock.calls.stops, 1, "« Terminer » disconnects");
    assert.equal(m.clock.active(), 0, "the timer stops");
    assert.ok(text(view("fr", m.result.state)).includes(`Test terminé${N}: 1 min 12 s, comptée dans vos minutes d'appel.`));
    // « Tester encore » starts a new session.
    await click(m, "start");
    assert.equal(phase(m), "asking");
    assert.equal(m.mock.calls.asked, 2);
    m.unmount();
  }
  // Each error, its sentence, and the way back.
  const errorCases: [string, (m: Mounted) => Promise<void>, string][] = [
    ["refused", async (m) => step(m.mock.refuse), "refused"],
    ["noMicrophone", async (m) => step(m.mock.noMicrophone), "noMicrophone"],
    ["connect fails", async (m) => (await step(m.mock.grant), step(m.mock.connectFails)), "startFailed"],
    ["connector off (409)", async (m) => (await step(m.mock.grant), step(m.mock.connectorOff)), "connectorOff"],
    ["limit 20 min", async (m) => (await step(m.mock.grant), step(() => m.mock.limited(20))), "limit"],
    ["dropped while live", async (m) => (await step(m.mock.grant), await step(m.mock.connected), await step(() => m.clock.advance(5_000)), step(m.mock.drop)), "connectionLost"],
    ["an SDK's raw error", async (m) => (await step(m.mock.grant), step(() => m.mock.connectThrowsRaw("ECONNRESET wss://sdk.example internal"))), "startFailed"],
  ];
  for (const [label, act, expected] of errorCases) {
    const m = await mountMic();
    await click(m, "start");
    await act(m);
    assert.equal(phase(m), "error", `${label}: error`);
    for (const locale of ["fr", "en"] as const) {
      const html = view(locale, m.result.state, "voice", m.result.startFailure);
      checkError(html, EXPECT[locale][expected][0]);
      assert.ok(!html.includes("ECONNRESET") && !html.includes("sdk.example"), `${label}: no raw text`);
    }
    // Back to a fresh attempt from the error.
    await click(m, "start");
    assert.equal(phase(m), "asking", `${label}: « Tester encore » asks again`);
    assert.equal(m.result.startFailure, null, `${label}: a new attempt forgets the last start's failure`);
    m.unmount();
  }
  // The auto-end at 2:00, on the hook's own clock.
  await checkAutoEnd(fakeClock());
  // Leaving the page disconnects.
  {
    const m = await mountMic();
    await goLive(m);
    await step(firePagehide);
    assert.equal(phase(m), "ended");
    assert.equal(m.mock.calls.stops, 1, "pagehide disconnects");
    m.unmount();
  }
  // Unmounting while live disconnects; late callbacks are harmless.
  {
    const m = await mountMic();
    await goLive(m);
    m.unmount();
    assert.equal(m.mock.calls.stops, 1, "unmount disconnects");
    m.mock.level(0.9);
    m.mock.drop();
    await settle();
    assert.equal(listeners.get("pagehide")?.size ?? 0, 0, "the pagehide listener is removed");
  }
  // Unmounting while connecting: the late session is closed on arrival.
  {
    const m = await mountMic();
    await click(m, "start");
    await step(m.mock.grant);
    m.unmount();
    await step(m.mock.connected);
    assert.equal(m.mock.calls.stops, 1, "a session that opens after leaving is closed at once");
  }
  // « Terminer » while connecting: back to idle, the late session closed.
  {
    const m = await mountMic();
    await click(m, "start");
    await step(m.mock.grant);
    await click(m, "stop");
    assert.equal(phase(m), "idle");
    await step(m.mock.connected);
    assert.equal(phase(m), "idle");
    assert.equal(m.mock.calls.stops, 1);
    m.unmount();
  }
  console.log("✓ hook: idle → asking → connecting → live → ended, each error, auto-end at 2:00, « Terminer », pagehide and unmount disconnect");

  // ── #687: the record line, pinned ─────────────────────────────────────────
  // Line 1 is the try card's own sentence (Vox.tryAgent.voice.tip.record, #690), verbatim. Line 2 is true for a
  // mic test: an is_test calls row keeps its date and duration (lib/call-end-body.ts testCallInsertValues), its
  // minutes count (lib/calls/is-test.ts:10-12) and the calls list excludes it (lib/calls/query.ts:60 REAL_CALL_SQL).
  // No retention clause: no purge bounds a signed-in account's test rows (kept as long as the account).
  for (const locale of ["fr", "en"] as const) {
    const record = VOX_MESSAGES[locale].Vox.account.voiceStyle.mic.lines.record;
    assert.deepEqual(recordLineOffenders(locale, record), [], `${locale}: the record line`);
    assert.equal(record, RECORD_LINE[locale], `${locale}: the record line, verbatim`);
    // Mutants: the old untrue line, « Rien n'est enregistré », a retention figure, line 1 drifted from the try card.
    const old = locale === "fr" ? "Le test n'est pas enregistré et n'apparaît pas dans vos appels." : "The test is not recorded and does not appear in your calls.";
    assert.notDeepEqual(recordLineOffenders(locale, old), [], `${locale}: mutant (the old « not recorded » line) RED`);
    assert.notDeepEqual(recordLineOffenders(locale, record.replace(/\. [^.]*\.$/, locale === "fr" ? ". Rien n'est enregistré." : ". Nothing is recorded.")), [], `${locale}: mutant (« nothing recorded ») RED`);
    assert.notDeepEqual(recordLineOffenders(locale, record.replace(/\.$/, locale === "fr" ? ", au plus 30 jours." : ", for at most 30 days.")), [], `${locale}: mutant (a typed retention) RED`);
    assert.notDeepEqual(recordLineOffenders(locale, record.replace(locale === "fr" ? "en direct" : "live", locale === "fr" ? "à la volée" : "on the fly")), [], `${locale}: mutant (line 1 drifted) RED`);
  }
  console.log("✓ #687 record line: line 1 = the try card's, line 2 true for a mic test, no retention figure; 4 mutants × 2 locales RED");

  // ── 3. Mutants ────────────────────────────────────────────────────────────
  // The permission asked at mount.
  await assert.rejects(checkNoAskBeforeClick(useMicTestAskingAtMount), /no microphone request before the click/, "mutant: asking at mount is caught");
  // No auto-end: the clock never ticks (the hook's interval removed).
  const silent = fakeClock();
  const noTick: FakeClock = { ...silent, setInterval: () => 0, clearInterval: () => {} };
  await assert.rejects(checkAutoEnd(noTick), /auto-ended at the limit/, "mutant: no auto-end is caught");
  // An error showing raw text instead of the approved sentence.
  const raw = view("fr", STATES.refused).replace(/(role="alert"[^>]*>)[^<]*/, "$1NotAllowedError: Permission denied");
  assert.throws(() => checkError(raw, EXPECT.fr.refused[0]), /approved sentence/, "mutant: a raw error text is caught");
  console.log("✓ mutants: permission at mount, no auto-end, raw error text: each caught");
}

main().then(
  () => console.log("ALL VOX MIC TEST TESTS PASSED"),
  (e) => {
    console.error(e);
    process.exit(1);
  },
);
