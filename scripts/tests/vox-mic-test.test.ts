// B4: « Tester au micro »'s HOOK (components/vox/use-mic-test.ts, also the home's voice try's: VoiceTry.tsx), on
// the MOCK transport (components/vox/mic-transport-mock.ts). Its view (components/vox/MicTest.tsx) is DELETED: the
// voice module's own mic card replaced it (VP 16/12); the view's rendering checks went with it, and the hook's
// checks read the hook's STATE (phase, clock, error code + startFailure) instead of the view's sentences:
//   1. the record line (#687) and the mic strings' French typography, as stored in messages/vox;
//   2. the REAL hook (driven by the no-DOM hook runtime) with the mock:
//      idle → asking → connecting → live → ended, and every error (its code and start failure, never raw text);
//      nothing is asked before the click; the timer ticks from the hook's own clock and AUTO-ENDS at 2:00 (fake
//      clock), closing the session; « Terminer » stops; leaving the page and unmounting disconnect;
//   3. mutants: the permission asked at mount, no auto-end, a wrong error outcome: each fails its check.
// Mock data only; no room, no SDK, no network.
// Run with:  npx tsx scripts/tests/vox-mic-test.test.ts
import assert from "node:assert/strict";

import { useEffect } from "react";
import { micClock, type MicErrorCode, type MicState } from "tamara-voice/ui-core";

import { VOX_MESSAGES } from "../../components/vox/i18n";
import type { VoxLocale } from "../../components/vox/locales";
import { createMockMicTransport, type MockMicTransport } from "../../components/vox/mic-transport-mock";
import { useMicTest, type MicClock, type MicStartFailure, type UseMicTest } from "../../components/vox/use-mic-test";
import { createRuntime, settle } from "./fixtures/headless-hooks/hook-runtime";
import { retentionClaimOffenders } from "./false-retention-claims";

// tamara-voice ≥ 0.4.1 carries a "default" export condition: "tamara-voice/ui-core"
// resolves natively under tsx (CommonJS), with no resolver shim.
assert.match(require.resolve("tamara-voice/ui-core"), /node_modules\/tamara-voice\/dist\/ui-core\/index\.js$/);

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

const T0 = 1_000_000;
const RECORD_LINE_FR = `Nous gardons la date et la durée du test${N}: il compte dans vos minutes d'appel et n'apparaît pas dans vos appels.`;
/** #687: the mic test's record line, as stored in messages/vox. */
const RECORD_LINE: Record<VoxLocale, string> = {
  fr: RECORD_LINE_FR,
  en: "We keep the test's date and length: it counts in your call minutes and doesn't appear in your calls.",
};
/** The record line's rules (VP 15/12 interim): no claim that the voice / words aren't kept; never « not recorded »; no figure (unbounded retention); it says the date and length are kept. */
function recordLineOffenders(locale: VoxLocale, line: string): string[] {
  const out: string[] = [];
  // Not true today: the worker's logs may carry the caller's words (tamaraVlad's audit, 15/12).
  // The shared list (scripts/tests/false-retention-claims.ts), so one place decides what counts as a false claim.
  for (const id of retentionClaimOffenders(line)) out.push(`a false retention claim (${id})`);
  if (/n'est pas enregistr|rien n'est enregistr|not recorded|nothing is recorded/i.test(line)) out.push("says « not recorded »");
  if (/\d/.test(line)) out.push("a figure (no bound in the code: no retention claim)");
  if (!(locale === "fr" ? /date et la durée/.test(line) : /date and length/.test(line))) out.push("line 2 does not say the date and length are kept");
  return out;
}

/** An error's outcome as the hook leaves it: the machine's code and the start failure (the site words them). */
type ErrorOutcome = { code: MicErrorCode; startFailure: MicStartFailure | null };
function checkErrorOutcome(r: UseMicTest, want: ErrorOutcome, label: string) {
  assert.equal(r.state.phase, "error", `${label}: error`);
  const got = r.state.phase === "error" ? { code: r.state.code, startFailure: r.startFailure } : null;
  assert.deepEqual(got, want, `${label}: the error outcome`);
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
console.log("✓ the mic strings (messages/vox): French typography, the hint");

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
    assert.ok(m.result.state.phase === "live" && micClock(m.result.state.elapsedMs) === "0:42" && micClock(m.result.state.limitMs) === "2:00", "the hook's clock drives the timer (0:42 / 2:00)");
    // A second click while live starts nothing.
    await click(m, "start");
    assert.equal(m.mock.calls.asked, 1);
    await step(() => m.clock.advance(30_000));
    await click(m, "stop");
    assert.equal(phase(m), "ended");
    assert.equal(m.mock.calls.stops, 1, "« Terminer » disconnects");
    assert.equal(m.clock.active(), 0, "the timer stops");
    const ended = m.result.state as MicState; // read again after the stop (no narrowing from the live checks)
    assert.ok(ended.phase === "ended" && ended.reason === "user" && ended.elapsedMs === 72_000, "ended by the user after 1 min 12 s");
    // « Tester encore » starts a new session.
    await click(m, "start");
    assert.equal(phase(m), "asking");
    assert.equal(m.mock.calls.asked, 2);
    m.unmount();
  }
  // Each error, its sentence, and the way back.
  const errorCases: [string, (m: Mounted) => Promise<void>, ErrorOutcome][] = [
    ["refused", async (m) => step(m.mock.refuse), { code: "refused", startFailure: null }],
    ["noMicrophone", async (m) => step(m.mock.noMicrophone), { code: "no_microphone", startFailure: null }],
    ["connect fails", async (m) => (await step(m.mock.grant), step(m.mock.connectFails)), { code: "connection_lost", startFailure: "start_failed" }],
    ["connector off (409)", async (m) => (await step(m.mock.grant), step(m.mock.connectorOff)), { code: "connection_lost", startFailure: "connector_off" }],
    ["limit 20 min", async (m) => (await step(m.mock.grant), step(() => m.mock.limited(20))), { code: "limit", startFailure: null }],
    ["dropped while live", async (m) => (await step(m.mock.grant), await step(m.mock.connected), await step(() => m.clock.advance(5_000)), step(m.mock.drop)), { code: "connection_lost", startFailure: null }],
    ["an SDK's raw error", async (m) => (await step(m.mock.grant), step(() => m.mock.connectThrowsRaw("ECONNRESET wss://sdk.example internal"))), { code: "connection_lost", startFailure: "start_failed" }],
  ];
  for (const [label, act, expected] of errorCases) {
    const m = await mountMic();
    await click(m, "start");
    await act(m);
    checkErrorOutcome(m.result, expected, label);
    const kept = JSON.stringify({ state: m.result.state, startFailure: m.result.startFailure });
    assert.ok(!kept.includes("ECONNRESET") && !kept.includes("sdk.example"), `${label}: no raw text kept`);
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
  // VP 15/12 interim: the line says ONLY what is true today. A mic test: an is_test calls row keeps its date and duration (lib/call-end-body.ts testCallInsertValues), its
  // minutes count (lib/calls/is-test.ts:10-12) and the calls list excludes it (lib/calls/query.ts:60 REAL_CALL_SQL).
  // No retention clause: no purge bounds a signed-in account's test rows (kept as long as the account).
  for (const locale of ["fr", "en"] as const) {
    const record = VOX_MESSAGES[locale].Vox.account.voiceStyle.mic.lines.record;
    assert.deepEqual(recordLineOffenders(locale, record), [], `${locale}: the record line`);
    assert.equal(record, RECORD_LINE[locale], `${locale}: the record line, verbatim`);
    // Mutants: the old untrue line, « Rien n'est enregistré », a retention figure, the « not kept » claim back.
    const old = locale === "fr" ? "Le test n'est pas enregistré et n'apparaît pas dans vos appels." : "The test is not recorded and does not appear in your calls.";
    assert.notDeepEqual(recordLineOffenders(locale, old), [], `${locale}: mutant (the old « not recorded » line) RED`);
    assert.notDeepEqual(recordLineOffenders(locale, `${record} ${locale === "fr" ? "Rien n'est enregistré." : "Nothing is recorded."}`), [], `${locale}: mutant (« nothing recorded ») RED`);
    assert.notDeepEqual(recordLineOffenders(locale, record.replace(/\.$/, locale === "fr" ? ", au plus 30 jours." : ", for at most 30 days.")), [], `${locale}: mutant (a typed retention) RED`);
    const notKept = locale === "fr" ? "Nous ne conservons ni votre voix ni vos mots : ils sont traités en direct. " : "We don't keep your voice or your words: they are processed live. ";
    assert.notDeepEqual(recordLineOffenders(locale, notKept + record), [], `${locale}: mutant (the « not kept » claim back) RED`);
  }
  console.log("✓ #687 record line (VP 15/12 interim): true for a mic test, no « not kept » claim, no retention figure; 4 mutants × 2 locales RED");

  // ── 3. Mutants ────────────────────────────────────────────────────────────
  // The permission asked at mount.
  await assert.rejects(checkNoAskBeforeClick(useMicTestAskingAtMount), /no microphone request before the click/, "mutant: asking at mount is caught");
  // No auto-end: the clock never ticks (the hook's interval removed).
  const silent = fakeClock();
  const noTick: FakeClock = { ...silent, setInterval: () => 0, clearInterval: () => {} };
  await assert.rejects(checkAutoEnd(noTick), /auto-ended at the limit/, "mutant: no auto-end is caught");
  // A wrong error outcome (a connector-off start read as a plain lost connection, or the wrong code).
  {
    const m = await mountMic();
    await click(m, "start");
    await step(m.mock.grant);
    await step(m.mock.connectorOff);
    assert.throws(() => checkErrorOutcome(m.result, { code: "connection_lost", startFailure: null }, "mutant"), /the error outcome/, "mutant: a lost start failure is caught");
    assert.throws(() => checkErrorOutcome(m.result, { code: "refused", startFailure: "connector_off" }, "mutant"), /the error outcome/, "mutant: a wrong code is caught");
    m.unmount();
  }
  console.log("✓ mutants: permission at mount, no auto-end, a wrong error outcome: each caught");
}

main().then(
  () => console.log("ALL VOX MIC TEST TESTS PASSED"),
  (e) => {
    console.error(e);
    process.exit(1);
  },
);
