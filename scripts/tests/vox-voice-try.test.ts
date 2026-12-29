// #669: the vox home try card's VOICE ROW (components/vox/VoiceTry.tsx,
// voice-try.ts; the session machinery of « Tester au micro »: use-mic-test.ts
// + mic-room-core.ts), signed-out visitors, the sample agent only.
//   1. the route's answers (lib/voice-try/handler.ts) → the card: 200 → the
//      session + `remaining`; 429 visitor / active / global → capped (an
//      unknown scope → global); 400 / 403 / 404 / 503 / any other → « off »
//      (the written demo); a malformed 200 → « off »;
//   2. the transport: the microphone prompt (audio only, released at once)
//      BEFORE any request; POST { locale } exactly; a refused microphone sends
//      nothing; a failed join → « start failed »;
//   3. the REAL hook on the REAL room step (a fake room SDK that uses the
//      SDK's own RoomEvent.Disconnected name, closed with its own
//      DisconnectReason values): every state and transition of the sketch's
//      table; the tolerance on both sides of (maxSeconds − 5 s), the timer
//      snapped to the limit; the « active » re-arm at Retry-After;
//   4. the view: each face's sentence (fr + en), one button kept through the
//      faces (aria-disabled, never `disabled`), « off » removes it; the timer
//      visible all along, its last seconds bold + accent (no motion), the
//      10-second announcement ONCE; the meter follows the level; `remaining`
//      (« il vous reste un essai » only after a try, only at 1);
//   5. the copy reads the constants ({seconds}, {hours}): VP's FINAL « what is
//      kept » sentence verbatim; a typed figure is RED;
//   6. the switch off (no `voiceTry`): the card is exactly today's; on, the
//      « Pour l'entendre » line says « votre propre agent ».
// Each sensor is shown RED on a planted mutant.
// Provoked states (declared): globalThis.window is a stub with no-op
// addEventListener / removeEventListener (the hook's pagehide); fetch, getUserMedia,
// the room SDK, the clock and the timeout are fakes passed in (no network,
// no room, no microphone). Mock data only.
// Run with:  npx tsx scripts/tests/vox-voice-try.test.ts   (and under TZ=UTC)
import "./lib/site-render-harness";

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";

import { DisconnectReason, RoomEvent } from "livekit-client";
import { AppRouterContext } from "next/dist/shared/lib/app-router-context.shared-runtime";
import { createElement, type ReactElement, type ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createMicState, micReduce, type MicEvent, type MicState } from "tamara-voice/ui-core";

import { AgentTesterView } from "../../components/vox/AgentTester";
import { voxClientMessages } from "../../components/vox/client-messages";
import { VOX_MESSAGES } from "../../components/vox/i18n";
import { VOX_LOCALES, type VoxLocale } from "../../components/vox/locales";
import { joinMicRoom, type MicRoomEnv, type MicRoomSdk } from "../../components/vox/mic-room-core";
import type { LiveMicDeps, MicListeners, MicSession, MicSessionToken } from "../../components/vox/mic-transport";
import { toleratedDisconnect, type MicClock } from "../../components/vox/use-mic-test";
import {
  createVoiceTryTransport,
  readVoiceTryToken,
  VOICE_TRY_END_TOLERANCE_S,
  VOICE_TRY_LIMIT_MS,
  VOICE_TRY_PATH,
  VOICE_TRY_START_PATH,
  VOICE_TRY_WARN_SECONDS,
  voiceTryBusy,
  voiceTryButtonOff,
  voiceTryFace,
  voiceTryRearmAfter,
  voiceTryRefusal,
  voiceTryRemainingLine,
  type VoiceTryFace,
  type VoiceTryReport,
} from "../../components/vox/voice-try";
import { useVoiceTry, VoiceTryView, type UseVoiceTry, type VoiceTryTimeout } from "../../components/vox/VoiceTry";
import { VoxIntlProvider } from "../../components/vox/VoxIntlProvider";
import { VOICE_TRY_IP_HASH_MAX_HOURS, VOICE_TRY_MAX_SECONDS, VOICE_TRY_PLACE_SECONDS, VOICE_TRY_RECORD_MAX_DAYS, VOICE_TRY_START_WAIT_MS } from "../../lib/voice-try/policy";
import { VOICE_TRY_FACES } from "./fixtures/voice-try-faces";
import { createRuntime, settle } from "./fixtures/headless-hooks/hook-runtime";
import { copyFigureOffenders } from "./lib/vox-source-rules";
import { voxTestCardTitle } from "../../components/vox/test-card-title";

const h = createElement as unknown as (type: unknown, props?: object | null, ...children: ReactNode[]) => ReactElement;
const ROOT = path.resolve(__dirname, "..", "..");
const read = (rel: string) => readFileSync(path.join(ROOT, rel), "utf8");
const dec = (s: string) => s.replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&").replace(/&nbsp;/g, " ");
const textOf = (html: string) => dec(html.replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ").trim();
const strip = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'\\])\/\/.*$/gm, "$1");
const ROUTER = { push() {}, replace() {}, refresh() {}, back() {}, forward() {}, prefetch() {} };
// The voice row renders under the public scope WITH its gated copy (#692: the page nests it when the gate is on).
const renderPublic = (l: VoxLocale, node: ReactNode) =>
  renderToStaticMarkup(h(AppRouterContext.Provider, { value: ROUTER }, h(VoxIntlProvider, { locale: l, messages: voxClientMessages(l, "public", { voiceTry: true }) }, node)));
const SIGNUP = (l: VoxLocale) => `/${l}/inscription`;
const viewOf = (l: VoxLocale, face: VoiceTryFace, extra: { remaining?: number | null; writtenRunning?: boolean } = {}) =>
  renderPublic(l, h(VoiceTryView, { face, signupHref: SIGNUP(l), onStart() {}, onStop() {}, ...extra }));
const statusOf = (html: string) => textOf(/<p[^>]*role="status"[^>]*>([\s\S]*?)<\/p>/.exec(html)?.[1] ?? "");
const alertsOf = (html: string) => [...html.matchAll(/<p[^>]*role="alert"[^>]*>([\s\S]*?)<\/p>/g)].map((m) => textOf(m[1]));
const buttonOf = (html: string) => /<button[^>]*data-vx-try-voice-go=""[^>]*>([\s\S]*?)<\/button>/.exec(html);
const warnOf = (html: string) => textOf(/data-vx-try-voice-warn="">([\s\S]*?)<\/p>/.exec(html)?.[1] ?? "");

// The browser the hook sees: pagehide listeners only.
(globalThis as unknown as { window: unknown }).window = { addEventListener() {}, removeEventListener() {} };

let passed = 0;
async function check(name: string, fn: () => void | Promise<void>) {
  await fn();
  passed++;
  console.log(`  ✓ ${name}`);
}

const V = (l: VoxLocale) => VOX_MESSAGES[l].Vox.tryAgent.voice;
const fill = (s: string, values: Record<string, string | number>) => s.replace(/\{(\w+)\}/g, (_, k: string) => String(values[k]));
const noLink = (s: string) => s.replace(/<\/?link>/g, "");

// ── The fakes: fetch, the browser prompt, the room SDK (its OWN event names), the clock ──────────
type Deferred<T> = { promise: Promise<T>; resolve: (v: T) => void; reject: (e: unknown) => void };
function deferred<T>(): Deferred<T> {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

type FakeRoom = { handlers: Map<string, (...a: unknown[]) => void>; disconnects: number };
function fakeSdk(rooms: FakeRoom[], over: { connectFails?: boolean } = {}): MicRoomSdk {
  class Room {
    state: FakeRoom = { handlers: new Map(), disconnects: 0 };
    localParticipant = { setMicrophoneEnabled: async () => ({ track: { mediaStreamTrack: { id: "mock-mic" } as unknown as MediaStreamTrack } }) };
    constructor() {
      rooms.push(this.state);
    }
    on(event: string, fn: (...a: unknown[]) => void) {
      this.state.handlers.set(event, fn);
      return this;
    }
    async connect() {
      if (over.connectFails) throw new Error("mock join failure");
    }
    async disconnect() {
      this.state.disconnects++;
    }
  }
  // The SDK's OWN event names: the close the worker causes is RoomEvent.Disconnected.
  return { Room: Room as unknown as MicRoomSdk["Room"], RoomEvent: { TrackSubscribed: RoomEvent.TrackSubscribed, Disconnected: RoomEvent.Disconnected }, Track: { Kind: { Audio: "audio" } } };
}
const roomEnv: MicRoomEnv = { meter: () => ({ level: () => 0.4, stop() {} }), setInterval: () => 0, clearInterval() {} };

type FakeClock = MicClock & { advance: (ms: number) => void; t: () => number };
const T0 = 2_000_000;
function fakeClock(): FakeClock {
  let t = T0;
  let next = 0;
  const timers = new Map<number, { fn: () => void; ms: number; at: number }>();
  return {
    now: () => t,
    t: () => t,
    setInterval: (fn, ms) => (timers.set(++next, { fn, ms, at: t + ms }), next),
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
  };
}

type Answer = { status: number; body?: unknown; headers?: Record<string, string> } | "throw";
type Rig = {
  readonly result: UseVoiceTry;
  unmount: () => void;
  clock: FakeClock;
  calls: string[];
  posts: unknown[];
  rooms: FakeRoom[];
  prompt: Deferred<void> | null;
  timeouts: { fn: () => void; ms: number }[];
  answer: (a: Answer) => void;
};
const OK_BODY = (remaining: number) => ({ url: "wss://room.example.test", token: "mock-token", roomName: "mock-room", identity: "mock-visitor", maxSeconds: VOICE_TRY_MAX_SECONDS, start: "mock-permit", remaining });

async function rig(locale: VoxLocale, opts: { connectFails?: boolean; start?: Answer | ((signal: AbortSignal) => Promise<Response>) } = {}): Promise<Rig> {
  const calls: string[] = [];
  const posts: unknown[] = [];
  const rooms: FakeRoom[] = [];
  const timeouts: { fn: () => void; ms: number }[] = [];
  let next: Answer = { status: 200, body: OK_BODY(1) };
  const state = { prompt: null as Deferred<void> | null };
  const deps: LiveMicDeps = {
    fetch: (async (url: string, init?: RequestInit) => {
      calls.push(`fetch ${url}`);
      posts.push(JSON.parse(String(init?.body)));
      if (url === VOICE_TRY_START_PATH) {
        assert.ok(init?.signal, "the page's wait is bounded");
        assert.equal(rooms.length > 0, true, "the agent is asked for once in the room");
        if (typeof opts.start === "function") return opts.start(init!.signal!);
        if (opts.start === "throw") throw new Error("mock network");
        const a = opts.start ?? { status: 204 };
        return new Response(a.body === undefined ? null : JSON.stringify(a.body), { status: a.status });
      }
      if (next === "throw") throw new Error("mock network");
      return new Response(next.body === undefined ? null : JSON.stringify(next.body), { status: next.status, headers: next.headers });
    }) as typeof fetch,
    getUserMedia: async (c) => {
      calls.push(`getUserMedia ${JSON.stringify(c)}`);
      state.prompt = deferred<void>();
      await state.prompt.promise;
      return { getTracks: () => [{ stop: () => calls.push("track stopped") }] } as unknown as MediaStream;
    },
    loadRoom: async () => (token: MicSessionToken, l: MicListeners): Promise<MicSession> => joinMicRoom(fakeSdk(rooms, opts), token, l, roomEnv),
  };
  const clock = fakeClock();
  const timeout: VoiceTryTimeout = (fn, ms) => {
    const t = { fn, ms };
    timeouts.push(t);
    return () => void timeouts.splice(timeouts.indexOf(t), 1);
  };
  const props = { locale, clock, timeout, makeTransport: (r: VoiceTryReport) => createVoiceTryTransport(locale, r, deps) };
  let m: { render: () => void; result: UseVoiceTry; unmount: () => void } | null = null;
  const rt = createRuntime(() => m!.render());
  m = rt.mount(useVoiceTry, () => props);
  await settle();
  const mm = m;
  return {
    get result() {
      return mm.result;
    },
    unmount: () => mm.unmount(),
    clock,
    calls,
    posts,
    rooms,
    get prompt() {
      return state.prompt;
    },
    timeouts,
    answer: (a) => void (next = a),
  } as Rig;
}
const faceOf = (r: Rig) => r.result.face;
async function step(fn: () => void) {
  fn();
  await settle();
}
async function startTry(r: Rig, grant: "grant" | "refuse" | "none" = "grant") {
  await step(() => r.result.start());
  assert.equal(faceOf(r).face, "asking", "the click → asking (the microphone prompt)");
  if (grant === "grant") await step(() => r.prompt!.resolve());
  if (grant === "refuse") await step(() => r.prompt!.reject(Object.assign(new Error("mock"), { name: "NotAllowedError" })));
  if (grant === "none") await step(() => r.prompt!.reject(Object.assign(new Error("mock"), { name: "NotFoundError" })));
}
/** The worker closes the room: the SDK's own Disconnected event, with one of its own reasons. */
async function workerCloses(r: Rig, reason: DisconnectReason) {
  const room = r.rooms[r.rooms.length - 1];
  await step(() => room.handlers.get(RoomEvent.Disconnected)!(reason));
}

async function main() {
  // ── 1. The route's answers → the card ─────────────────────────────────────
  await check("1. the route's answers: 429 + scope → capped (unknown scope → global), every other status → off; the 200 read field by field", () => {
    assert.deepEqual(voiceTryRefusal(429, { error: "try_rate_limited", scope: "visitor", remaining: 0 }, "3600"), { kind: "capped", scope: "visitor", retryAfterS: 3600 });
    assert.deepEqual(voiceTryRefusal(429, { error: "try_rate_limited", scope: "active" }, "75"), { kind: "capped", scope: "active", retryAfterS: 75 });
    assert.deepEqual(voiceTryRefusal(429, { error: "try_rate_limited", scope: "global" }, null), { kind: "capped", scope: "global", retryAfterS: null });
    assert.deepEqual(voiceTryRefusal(429, { error: "try_rate_limited", scope: "money" }, "1"), { kind: "capped", scope: "global", retryAfterS: 1 }, "an unknown scope → the safest wording");
    assert.deepEqual(voiceTryRefusal(429, { error: "try_rate_limited" }, "1"), { kind: "capped", scope: "global", retryAfterS: 1 });
    assert.deepEqual(voiceTryRefusal(429, null, "1"), { kind: "off" }, "a 429 that is not the route's → off");
    for (const [status, body] of [[400, { error: "invalid_body" }], [403, null], [404, null], [503, { error: "unavailable" }], [500, null], [502, null], [418, null], [201, null]] as const) {
      assert.deepEqual(voiceTryRefusal(status, body, null), { kind: "off" }, `${status} → off (the written demo)`);
    }
    assert.deepEqual(readVoiceTryToken(OK_BODY(1)), { token: { url: "wss://room.example.test", token: "mock-token", roomName: "mock-room", identity: "mock-visitor", maxSeconds: VOICE_TRY_MAX_SECONDS }, remaining: 1, start: "mock-permit" });
    assert.equal(readVoiceTryToken({ ...OK_BODY(1), remaining: undefined })!.remaining, null, "no `remaining` → unknown");
    assert.equal(readVoiceTryToken({ ...OK_BODY(1), remaining: -1 })!.remaining, null);
    assert.equal(readVoiceTryToken({ ...OK_BODY(1), token: "" }), null, "malformed → null");
    assert.equal(readVoiceTryToken({ ...OK_BODY(1), start: undefined }), null, "no permit → null");
    assert.equal(readVoiceTryToken("x"), null);
  });

  // ── 2 + 3. The transport and the real hook on the real room step ──────────
  for (const l of VOX_LOCALES) {
    await check(`${l} 2. the microphone BEFORE the request; POST { locale } exactly; a refused microphone sends nothing`, async () => {
      const r = await rig(l);
      assert.equal(r.calls.length, 0, "nothing asked at load");
      await startTry(r, "none");
      assert.equal(r.calls.length, 1, "only the prompt");
      assert.deepEqual(faceOf(r), { face: "micRefused", reason: "no_microphone" });
      await startTry(r, "refuse");
      assert.deepEqual(faceOf(r), { face: "micRefused", reason: "refused" });
      assert.ok(!r.calls.some((c) => c.startsWith("fetch")), "a refused microphone sends NO request (costs no try)");
      await startTry(r);
      assert.equal(faceOf(r).face, "live");
      const i = r.calls.indexOf(`getUserMedia ${JSON.stringify({ audio: true })}`);
      assert.ok(i >= 0 && r.calls.indexOf(`fetch ${VOICE_TRY_PATH}`) > i, `the prompt (audio only) before the POST: ${r.calls.join(" | ")}`);
      assert.ok(r.calls.indexOf("track stopped") < r.calls.indexOf(`fetch ${VOICE_TRY_PATH}`), "the prompt's stream released at once");
      assert.deepEqual(r.posts, [{ locale: l }, { start: "mock-permit" }], "{ locale } exactly, then { start } exactly");
      assert.equal(r.calls.filter((c) => c === `fetch ${VOICE_TRY_START_PATH}`).length, 1, "asked once");
      r.unmount();
    });
  }

  await check("3. each API code → its face through the real hook (403 / 404 / 400 / 503 / unknown / a network error / a malformed 200 → off; 429 ×3 → its capped face)", async () => {
    const cases: [Answer, VoiceTryFace][] = [
      [{ status: 403 }, { face: "off" }],
      [{ status: 404 }, { face: "off" }],
      [{ status: 400, body: { error: "invalid_body" } }, { face: "off" }],
      [{ status: 503, body: { error: "unavailable" } }, { face: "off" }],
      [{ status: 500 }, { face: "off" }],
      [{ status: 418, body: { error: "teapot" } }, { face: "off" }],
      ["throw", { face: "off" }],
      [{ status: 200, body: { url: "", token: "" } }, { face: "off" }],
      [{ status: 429, body: { error: "try_rate_limited", scope: "visitor", remaining: 0 }, headers: { "Retry-After": "3600" } }, { face: "capped", scope: "visitor" }],
      [{ status: 429, body: { error: "try_rate_limited", scope: "active" }, headers: { "Retry-After": "75" } }, { face: "capped", scope: "active" }],
      [{ status: 429, body: { error: "try_rate_limited", scope: "global" }, headers: { "Retry-After": "600" } }, { face: "capped", scope: "global" }],
    ];
    for (const [answer, face] of cases) {
      const r = await rig("fr");
      r.answer(answer);
      await startTry(r);
      assert.deepEqual(faceOf(r), face, `${JSON.stringify(answer)} → ${JSON.stringify(face)}`);
      assert.equal(r.rooms.length, 0, "no room joined");
      assert.equal(r.result.remaining, null, "no `remaining` read from a refusal");
      r.unmount();
    }
    // 200 then the join fails → « start failed » (the try was counted at the mint)
    const r = await rig("en", { connectFails: true });
    await startTry(r);
    assert.deepEqual(faceOf(r), { face: "error", code: "start_failed" });
    r.unmount();
  });

  await check("3. in the room, the second step refused / failed / unanswered → the room left at once, « off »; a room lost meanwhile too; presence: 204 → live", async () => {
    const timedOut = async () => Promise.reject(new DOMException("mock", "TimeoutError"));
    for (const start of [{ status: 503, body: { error: "unavailable" } }, { status: 410 }, { status: 404 }, { status: 200 }, "throw", timedOut] as const) {
      const r = await rig("fr", { start });
      await startTry(r);
      assert.deepEqual(faceOf(r), { face: "off" }, String(JSON.stringify(start)));
      assert.equal(r.rooms[0].disconnects, 1, "the room is left");
      r.unmount();
    }
    const held = deferred<Response>();
    const r = await rig("fr", { start: () => held.promise });
    await startTry(r);
    assert.equal(faceOf(r).face, "connecting", "never « live » before the answer");
    await workerCloses(r, DisconnectReason.ROOM_DELETED);
    await step(() => held.resolve(new Response(null, { status: 204 })));
    assert.equal(faceOf(r).face === "live", false, "a lost room never goes live");
    r.unmount();
    const ok = await rig("fr");
    await startTry(ok);
    assert.equal(faceOf(ok).face, "live");
    ok.unmount();
  });

  await check("3. the second step on an older browser (no AbortSignal.timeout) → live; no answer within the wait → aborted, the room left; no AbortController at all → the room left", async () => {
    const own = Object.getOwnPropertyDescriptor(AbortSignal, "timeout")!;
    const realSet = globalThis.setTimeout;
    const realClear = globalThis.clearTimeout;
    const RealController = globalThis.AbortController;
    // PROVOKED (declared): the wait's own timer is held and fired by hand; every other timer is the real one.
    const waits = new Map<object, () => void>();
    globalThis.setTimeout = ((fn: () => void, ms?: number, ...a: unknown[]) => {
      if (ms !== VOICE_TRY_START_WAIT_MS) return (realSet as (...x: unknown[]) => unknown)(fn, ms, ...a);
      const id = {};
      waits.set(id, fn);
      return id;
    }) as unknown as typeof setTimeout;
    globalThis.clearTimeout = ((id: never) => (waits.delete(id) ? undefined : realClear(id))) as typeof clearTimeout;
    delete (AbortSignal as unknown as { timeout?: unknown }).timeout;
    try {
      const r = await rig("fr");
      await startTry(r);
      assert.equal(faceOf(r).face, "live", "the talk starts as usual");
      assert.equal(waits.size, 0, "the timer is cleared");
      r.unmount();

      const slow = await rig("fr", { start: (signal) => new Promise((_, reject) => signal.addEventListener("abort", () => reject(new DOMException("mock", "AbortError")))) });
      await startTry(slow);
      assert.equal(faceOf(slow).face, "connecting");
      assert.equal(waits.size, 1);
      await step(() => [...waits.values()][0]());
      assert.deepEqual(faceOf(slow), { face: "off" });
      assert.equal(slow.rooms[0].disconnects, 1, "the room is left");
      slow.unmount();

      (globalThis as { AbortController?: unknown }).AbortController = undefined;
      const none = await rig("fr");
      await startTry(none);
      assert.deepEqual(faceOf(none), { face: "off" });
      assert.equal(none.rooms[0].disconnects, 1, "anything thrown after the join leaves the room");
      none.unmount();
    } finally {
      globalThis.AbortController = RealController;
      globalThis.setTimeout = realSet;
      globalThis.clearTimeout = realClear;
      Object.defineProperty(AbortSignal, "timeout", own);
    }
  });

  await check("3. « active » re-arms at Retry-After (silently, back to idle); visitor / global stay for the page view", async () => {
    const r = await rig("fr");
    r.answer({ status: 429, body: { error: "try_rate_limited", scope: "active" }, headers: { "Retry-After": "75" } });
    await startTry(r);
    assert.deepEqual(faceOf(r), { face: "capped", scope: "active" });
    assert.deepEqual(r.timeouts.map((t) => t.ms), [75_000], "one re-arm, at Retry-After");
    await step(() => r.timeouts[0].fn());
    assert.deepEqual(faceOf(r), { face: "idle" }, "re-armed");
    r.unmount();
    for (const scope of ["visitor", "global"] as const) {
      const g = await rig("fr");
      g.answer({ status: 429, body: { error: "try_rate_limited", scope }, headers: { "Retry-After": "600" } });
      await startTry(g);
      assert.deepEqual(faceOf(g), { face: "capped", scope });
      assert.equal(g.timeouts.length, 0, `${scope}: no re-arm`);
      g.unmount();
    }
  });

  await check("3. a short « full » (every place taken) re-arms at Retry-After; a longer one (the day's) stays", async () => {
    const r = await rig("fr");
    r.answer({ status: 429, body: { error: "try_rate_limited", scope: "global" }, headers: { "Retry-After": String(VOICE_TRY_PLACE_SECONDS) } });
    await startTry(r);
    assert.deepEqual(faceOf(r), { face: "capped", scope: "global" });
    assert.deepEqual(r.timeouts.map((t) => t.ms), [VOICE_TRY_PLACE_SECONDS * 1000]);
    await step(() => r.timeouts[0].fn());
    assert.deepEqual(faceOf(r), { face: "idle" }, "re-armed");
    r.unmount();
    assert.equal(voiceTryRearmAfter({ kind: "capped", scope: "global", retryAfterS: VOICE_TRY_PLACE_SECONDS + 1 }), null);
    assert.equal(voiceTryRearmAfter({ kind: "capped", scope: "global", retryAfterS: null }), null);
    assert.equal(voiceTryRearmAfter({ kind: "capped", scope: "visitor", retryAfterS: 5 }), null);
  });

  await check("3. live → ended (the visitor's « Terminer »), the room closed; the client clock auto-ends at maxSeconds; `remaining` from the 200", async () => {
    const r = await rig("fr");
    await startTry(r);
    assert.equal(r.result.remaining, 1, "`remaining` from the 200");
    await step(() => r.clock.advance(23_400));
    const f = faceOf(r);
    assert.ok(f.face === "live" && f.elapsedMs >= 23_000 && f.limitMs === VOICE_TRY_MAX_SECONDS * 1000, "live, the countdown from the route's constant");
    await step(() => r.result.stop());
    assert.equal(faceOf(r).face, "ended");
    assert.equal((faceOf(r) as { reason: string }).reason, "user");
    assert.equal(r.rooms[0].disconnects, 1, "« Terminer » closes the room");
    // again → the client clock reaches the limit first
    r.answer({ status: 200, body: OK_BODY(0) });
    await startTry(r);
    assert.equal(r.result.remaining, 0);
    for (let i = 0; i < 13; i++) await step(() => r.clock.advance(5_000));
    assert.deepEqual(faceOf(r), { face: "ended", reason: "time_limit", elapsedMs: VOICE_TRY_LIMIT_MS });
    assert.equal(r.rooms[1].disconnects, 1, "the auto-end closes the room");
    r.unmount();
  });

  // ── The tolerance, with the REAL close: the SDK's RoomEvent.Disconnected (its own reasons) ──────
  const edge = (VOICE_TRY_MAX_SECONDS - VOICE_TRY_END_TOLERANCE_S) * 1000;
  async function closeAt(elapsedMs: number, reason: DisconnectReason): Promise<VoiceTryFace> {
    const r = await rig("fr");
    await startTry(r);
    await step(() => r.clock.advance(elapsedMs));
    await workerCloses(r, reason);
    const f = faceOf(r);
    r.unmount();
    return f;
  }
  await check("5. tolerance: a close at or after (maxSeconds − 5 s) = « ended (time limit) », the timer snapped to the limit; earlier = « connection lost » (the SDK's own close)", async () => {
    for (const reason of [DisconnectReason.ROOM_DELETED, DisconnectReason.PARTICIPANT_REMOVED, DisconnectReason.SERVER_SHUTDOWN]) {
      assert.deepEqual(await closeAt(edge, reason), { face: "ended", reason: "time_limit", elapsedMs: VOICE_TRY_LIMIT_MS }, `at maxSeconds − 5 s exactly (${reason})`);
      assert.deepEqual(await closeAt(edge + 1_750, reason), { face: "ended", reason: "time_limit", elapsedMs: VOICE_TRY_LIMIT_MS }, `inside the window (${reason})`);
      assert.deepEqual(await closeAt(edge - 250, reason), { face: "error", code: "lost" }, `just before the window (${reason})`);
      assert.deepEqual(await closeAt(12_000, reason), { face: "error", code: "lost" }, `early (${reason})`);
    }
  });
  await check("5. tolerance mutants: none (0), a strict « after », a wider window are each RED on an edge", () => {
    const live = ([{ type: "start" }, { type: "permission_granted" }, { type: "connected", now: T0 }] as MicEvent[]).reduce<MicState>(micReduce, createMicState(VOICE_TRY_LIMIT_MS));
    const end = (ev: MicEvent) => micReduce(live, ev);
    const at = (ms: number, tol = VOICE_TRY_END_TOLERANCE_S * 1000) => end(toleratedDisconnect(live, T0 + ms, tol)).phase;
    assert.equal(at(edge), "ended");
    assert.equal(at(edge - 1), "error");
    // mutant: no tolerance → the normal stop reads as a lost connection
    assert.equal(at(edge, 0), "error", "mutant (no tolerance) caught at the edge");
    // mutant: a strict « after » (>) → the edge itself is lost
    const strictMutant: typeof toleratedDisconnect = (st, now, tol = 0) =>
      st.phase === "live" && now - st.startedAt > st.limitMs - tol ? { type: "disconnected", now: st.startedAt + st.limitMs } : { type: "disconnected", now };
    assert.equal(end(strictMutant(live, T0 + edge, VOICE_TRY_END_TOLERANCE_S * 1000)).phase, "error", "the strict mutant reads the edge as lost…");
    assert.notEqual(end(strictMutant(live, T0 + edge, VOICE_TRY_END_TOLERANCE_S * 1000)).phase, at(edge), "…so the edge check catches it");
    // mutant: a wider window (10 s) → a drop at −6 s ends instead of « lost »
    assert.notEqual(at(edge - 1_000, 10_000), at(edge - 1_000), "mutant (wider window) caught");
    // No tolerance (the hook's default; the deleted MicTest view used it) is unchanged: the same event as before
    assert.deepEqual(toleratedDisconnect(live, T0 + 5_000), { type: "disconnected", now: T0 + 5_000 });
    assert.deepEqual(toleratedDisconnect(live, T0 + edge), { type: "disconnected", now: T0 + edge });
  });

  // ── 4. The view: each face, fr + en ───────────────────────────────────────
  for (const l of VOX_LOCALES) {
    const v = V(l);
    await check(`${l} 4. each face's sentence; ONE button kept (aria-disabled, never disabled); « off » removes it`, () => {
      const want: Record<string, { status?: string; alert?: string; button: string | null; disabled?: boolean }> = {
        idle: { status: "", button: v.start },
        asking: { status: v.asking, button: v.start, disabled: true },
        connecting: { status: v.connecting, button: v.start, disabled: true },
        live: { status: v.live, button: v.stop },
        endedUser: { status: fill(v.ended.user, { seconds: 23 }), button: v.again },
        endedTimeLimitRemaining1: { status: fill(v.ended.timeLimit, { seconds: VOICE_TRY_MAX_SECONDS }), button: v.again },
        cappedVisitor: { status: noLink(v.capped.visitor), button: v.start, disabled: true },
        cappedActive: { status: v.capped.active, button: v.start, disabled: true },
        cappedGlobal: { status: noLink(v.capped.global), button: v.start, disabled: true },
        off: { status: v.unavailable, button: null },
        micRefused: { status: "", alert: v.error.refused, button: v.retry },
        noMicrophone: { status: "", alert: v.error.noMicrophone, button: v.retry },
        lost: { status: "", alert: v.error.lost, button: v.retry },
        startFailed: { status: "", alert: v.error.startFailed, button: v.retry },
      };
      for (const [name, w] of Object.entries(want)) {
        const html = viewOf(l, VOICE_TRY_FACES[name].face);
        assert.equal(statusOf(html), w.status, `${l} ${name}: the status line`);
        assert.deepEqual(alertsOf(html), w.alert ? [w.alert] : [], `${l} ${name}: the alert`);
        const b = buttonOf(html);
        if (w.button === null) {
          assert.equal(b, null, `${l} ${name}: no button`);
          assert.doesNotMatch(html, /vx-try-voice__limit/, `${l} ${name}: no limit line`);
          continue;
        }
        assert.ok(b, `${l} ${name}: the button`);
        assert.equal(textOf(b![1]), w.button, `${l} ${name}: its label`);
        assert.doesNotMatch(b![0], /\sdisabled(?:=|\s|>)/, `${l} ${name}: never \`disabled\``);
        assert.equal(/aria-disabled="true"/.test(b![0]), !!w.disabled, `${l} ${name}: aria-disabled`);
        // VP 15/12: the kit's light-ground PRIMARY (ultramarine) + a decorative mic glyph; never the selected-chip yellow
        assert.match(b![0], /class="vx-btn vx-btn--primary vx-try-voice__go"/, `${l} ${name}: the kit's primary`);
        // VP 15/12: the mic glyph, a STOP square while live; both decorative
        assert.match(b![1], new RegExp(`^<svg class="vx-try-voice__glyph"[^>]*aria-hidden="true"[^>]*data-vx-glyph="${name === "live" ? "stop" : "mic"}"`), `${l} ${name}: the ${name === "live" ? "stop" : "mic"} glyph, decorative`);
        assert.ok(textOf(html).includes(fill(v.limit, { seconds: VOICE_TRY_MAX_SECONDS })), `${l} ${name}: the limit said, before and through the try`);
        assert.doesNotMatch(html, /vx-try-voice__or/, `${l} ${name}: « ${v.or} » is the card's, between the voice and the writing (22/12)`);
      }
      // the capped sentences link the sign-up page (visitor + global); « active » does not; no money word
      for (const s of ["cappedVisitor", "cappedGlobal"]) assert.match(viewOf(l, VOICE_TRY_FACES[s].face), new RegExp(`<a href="${SIGNUP(l)}">`));
      for (const s of Object.values(v.capped)) assert.doesNotMatch(s, /€|₪|\$|euro|argent|money|coût|cost|budget|prix|price/i, `${l}: never a money mention`);
      // the ended face: the sign-up next step
      assert.match(viewOf(l, VOICE_TRY_FACES.endedUser.face), new RegExp(`class="vx-try-voice__next">[^<]*<a href="${SIGNUP(l)}">`));
      // a written chip in flight: the button waits
      assert.match(buttonOf(viewOf(l, { face: "idle" }, { writtenRunning: true }))![0], /aria-disabled="true"/);
      // mutant: a `disabled` button is caught by the sensor
      assert.match('<button type="button" disabled="" data-vx-try-voice-go="">x</button>', /\sdisabled(?:=|\s|>)/);
    });

    await check(`${l} 4. the timer visible all along; the last ${VOICE_TRY_WARN_SECONDS} s bold + accent (weight / colour, no motion); ONE polite announcement; the meter follows the level`, () => {
      const live = (s: number, level = 0.5) => viewOf(l, { face: "live", elapsedMs: s * 1000, limitMs: VOICE_TRY_LIMIT_MS, level });
      const timer = (html: string) => textOf(/role="timer"[^>]*>([\s\S]*?)<\/span>\s*<span class="vx-bars/.exec(html)?.[1] ?? "");
      assert.equal(timer(live(12)), "0:12 / 1:00");
      assert.equal(timer(live(0)), "0:00 / 1:00");
      const warns: string[] = [];
      for (let s = 0; s <= VOICE_TRY_MAX_SECONDS; s++) {
        const html = live(s);
        assert.match(html, /role="timer"/, `${s}s: the timer`);
        const inWarn = VOICE_TRY_MAX_SECONDS - s <= VOICE_TRY_WARN_SECONDS;
        assert.equal(/data-vx-warn=""/.test(html), inWarn, `${s}s: the emphasis only in the last seconds`);
        warns.push(warnOf(html));
      }
      const said = fill(v.warn, { seconds: VOICE_TRY_WARN_SECONDS });
      // ONE announcement: the polite region goes from empty to the sentence once, and keeps the same text
      const changes = warns.filter((w, i) => i > 0 && w !== warns[i - 1]);
      assert.deepEqual(changes, [said], `one announcement « ${said} »`);
      assert.match(live(55), /<p class="vx-sr" aria-live="polite" data-vx-try-voice-warn="">/);
      // mutant: a per-second announcement is caught by the « one change » sensor
      const chatty = Array.from({ length: 10 }, (_, i) => `${10 - i}`);
      assert.notEqual(chatty.filter((w, i) => i > 0 && w !== chatty[i - 1]).length, 1, "mutant (a countdown spoken every second) caught");
      // the meter: lit bars follow the level (information: no motion involved)
      const lit = (html: string) => (html.match(/<i data-on=""><\/i>/g) ?? []).length;
      assert.equal(lit(live(5, 0)), 0);
      assert.equal(lit(live(5, 0.5)), 4);
      assert.equal(lit(live(5, 1)), 7);
      assert.match(live(5, 0.5), /role="meter"[^>]*aria-valuenow="50"/);
      // the voice bars only while live (driven by the engine)
      for (const [name, f] of Object.entries(VOICE_TRY_FACES)) {
        assert.equal(/vx-try-voice__bars/.test(viewOf(l, f.face)), f.face.face === "live", `${name}: bars only while live`);
      }
    });

    await check(`${l} 4. \`remaining\`: « ${v.remainingOne} » only after a try and only at 1; nothing unknown; never before the first try`, () => {
      const has = (f: VoiceTryFace, remaining: number | null) => textOf(viewOf(l, f, { remaining })).includes(v.remainingOne);
      assert.equal(has({ face: "ended", reason: "user", elapsedMs: 9_000 }, 1), true);
      assert.equal(has({ face: "ended", reason: "time_limit", elapsedMs: VOICE_TRY_LIMIT_MS }, 1), true);
      assert.equal(has({ face: "ended", reason: "user", elapsedMs: 9_000 }, 0), false, "0 → not « one left »");
      assert.equal(has({ face: "ended", reason: "user", elapsedMs: 9_000 }, null), false, "unknown → nothing");
      assert.equal(has({ face: "idle" }, null), false, "never before the first try");
      assert.equal(has({ face: "live", elapsedMs: 1_000, limitMs: VOICE_TRY_LIMIT_MS, level: 0 }, 1), false, "not over the live try");
      assert.equal(has({ face: "capped", scope: "visitor" }, 1), false);
      assert.equal(voiceTryRemainingLine(2, { face: "ended", reason: "user", elapsedMs: 1 }), null, "never a count");
    });
  }

  // VP 15/12: the ended face, each combination (time-limit / user end × remaining 0 / 1 / unknown)
  for (const l of VOX_LOCALES) {
    const v = V(l);
    await check(`${l} 4. ended × remaining 0 / 1 / unknown: its lines, the button label and state; never before the first try; mutants RED`, () => {
      const lines = (html: string) => [statusOf(html), ...[...html.matchAll(/<p class="vx-try-voice__next"[^>]*>([\s\S]*?)<\/p>/g)].map((m) => dec(m[1].replace(/<[^>]+>/g, "")))];
      const timeLimit = fill(v.ended.timeLimit, { seconds: VOICE_TRY_MAX_SECONDS });
      const user = fill(v.ended.user, { seconds: 23 });
      const ends: [string, VoiceTryFace, string][] = [
        ["time limit", { face: "ended", reason: "time_limit", elapsedMs: VOICE_TRY_LIMIT_MS }, timeLimit],
        ["user", { face: "ended", reason: "user", elapsedMs: 23_400 }, user],
      ];
      for (const [what, f, first] of ends) {
        const want: [number | null, string[], string, boolean][] = [
          [0, [first, noLink(v.lastTry)], v.start, true],
          [1, [first, noLink(v.ended.next), v.remainingOne], v.again, false],
          [null, [first, noLink(v.ended.next)], v.again, false],
        ];
        for (const [remaining, ls, label, off] of want) {
          const html = viewOf(l, f, { remaining });
          assert.deepEqual(lines(html), ls, `${l} ${what} × ${remaining}: the lines`);
          const b = buttonOf(html)!;
          assert.equal(textOf(b[1]), label, `${l} ${what} × ${remaining}: the label`);
          assert.equal(/aria-disabled="true"/.test(b[0]), off, `${l} ${what} × ${remaining}: aria-disabled`);
        }
      }
      // « la limite … atteinte » ONLY for the time-limit end; {seconds} from the constant
      assert.ok(!lines(viewOf(l, ends[1][1], { remaining: 0 })).some((x) => x === timeLimit), "the user end keeps its own first line");
      assert.ok(timeLimit.includes(String(VOICE_TRY_MAX_SECONDS)));
      assert.notDeepEqual(copyFigureOffenders(l, [v.ended.timeLimit.replace("{seconds}", "60")]), [], "mutant (a typed 60) RED");
      assert.doesNotMatch(v.lastTry, /aujourd|today/i, "a rolling window: never « today »");
      // after an error with the last try spent: the same last-try line, the button disabled
      const err = viewOf(l, { face: "error", code: "lost" }, { remaining: 0 });
      assert.ok(lines(err).includes(noLink(v.lastTry)));
      assert.match(buttonOf(err)![0], /aria-disabled="true"/);
      // never before the first try (remaining unknown = no try minted in this page view)
      for (const f of [{ face: "idle" }, ends[0][1], { face: "error", code: "lost" }] as VoiceTryFace[]) {
        assert.doesNotMatch(viewOf(l, f, { remaining: null }), /data-vx-try-voice-last/, `${f.face} before a first try → no last-try line`);
      }
      // mutants: the line shown before a first try (unknown read as 0); the button left active at 0
      const mutant = (remaining: number | null | undefined, f: VoiceTryFace) => voiceTryRemainingLine(remaining ?? 0, f);
      assert.notEqual(mutant(null, { face: "idle" }), voiceTryRemainingLine(null, { face: "idle" }), "mutant (shown before the first try) caught");
      assert.notEqual(voiceTryButtonOff(ends[0][1], false, 0), voiceTryButtonOff(ends[0][1], false, null), "mutant (active after the last try) caught: 0 and unknown differ");
    });
  }

  // VP 15/12: at most ONE « créez un compte » link on the card, in EVERY state
  await check("4. ONE sign-up link on the card in every face × remaining (0 / 1 / unknown) × the written limit; the « hear » line hides when the row links; mutant (both) RED", () => {
    const table: string[] = [];
    for (const l of VOX_LOCALES) {
      const voiceWay = { signupHref: SIGNUP(l), micLabel: voxTestCardTitle(l) };
      const count = (html: string) => (html.match(new RegExp(`<a href="${SIGNUP(l)}"`, "g")) ?? []).length;
      for (const [name, f] of Object.entries(VOICE_TRY_FACES)) {
        for (const remaining of [null, 0, 1]) {
          for (const state of [null, { kind: "refused" as const, refused: "sample_rate_limited" as const, retryAfterS: 60 }]) {
            const html = renderPublic(l, h(AgentTesterView, { locale: l, url: "", state, onUrl() {}, onSubmit() {}, sampleAgent: true, choice: "sample", onChoice() {}, voiceWay, voiceTry: { signupHref: SIGNUP(l) }, voiceFace: { face: f.face, remaining } }));
            const n = count(html);
            assert.equal(n, 1, `${l} ${name} × ${remaining}${state ? " × written limit" : ""}: ${n} sign-up links`);
            const where = /data-vx-try-hear/.test(html) ? "hear line" : state ? "written limit" : "voice row";
            if (l === "fr" && !state && (remaining === null || remaining === 0)) table.push(`${name}${remaining === 0 ? "+0" : ""}: 1 (${where})`);
          }
        }
      }
      // mutant: the row's link AND the « hear » line both shown → 2
      const row = renderPublic(l, h(VoiceTryView, { face: VOICE_TRY_FACES.endedUser.face, signupHref: SIGNUP(l), onStart() {}, onStop() {} }));
      const hear = renderPublic(l, h(AgentTesterView, { locale: l, url: "", state: null, onUrl() {}, onSubmit() {}, sampleAgent: true, choice: "sample", onChoice() {}, voiceWay }));
      assert.equal(count(row + hear), 2, "mutant (both links) caught: the sensor counts 2");
    }
    console.log(`    link count (fr, no written limit): ${table.join("; ")}`);
  });

  // VP 15/12: the last seconds' emphasis on the time figure; the « i » target size (WCAG 2.2: ≥ 24 × 24)
  await check("4. CSS: the last seconds make the WHOLE time figure bold + accent; the « i » toggle is ≥ 24 × 24 px (fine pointer) and 44 px on touch", () => {
    const css = strip(read("app/vox-site/vox.css"));
    const rule = (sel: string, from = 0) => {
      const i = css.indexOf(`${sel} {`, from);
      assert.ok(i >= 0, `rule ${sel}`);
      return css.slice(i, css.indexOf("}", i));
    };
    const warn = rule(".vx-try-voice__timer[data-vx-warn],\n  .vx-try-voice__timer[data-vx-warn] .vx-try-voice__max");
    assert.match(warn, /font-weight: var\(--vx-weight-bold\)/);
    assert.match(warn, /color: var\(--vx-accent\)/);
    assert.doesNotMatch(warn, /animation|transition|transform/, "weight and colour, no motion");
    // mutant: the figure's max part left muted is caught (the selector list must include it)
    assert.equal(css.includes(".vx-try-voice__timer[data-vx-warn] .vx-try-voice__max"), true);
    assert.equal("  .vx-try-voice__timer[data-vx-warn] {".includes(".vx-try-voice__max"), false, "mutant (figure only partly emphasised) would be caught");
    const live = viewOf("fr", VOICE_TRY_FACES.liveLastSeconds.face);
    assert.match(live, /role="timer"[^>]*data-vx-warn=""><span class="vx-try-voice__now">0:53<\/span> <span class="vx-try-voice__max">\/ 1:00<\/span>/);
    // the « i »: its BUTTON box (the circle inside is 20 px), measured from the CSS
    const btn = rule(".vx-infotip__btn");
    const [w, hgt] = [Number(/\swidth: (\d+)px;/.exec(btn)![1]), Number(/\sheight: (\d+)px;/.exec(btn)![1])];
    assert.ok(w >= 24 && hgt >= 24, `the « i » target ${w} × ${hgt} px ≥ 24 × 24`);
    console.log(`    the « i » target: ${w} × ${hgt} px (fine pointer), var(--vx-hit) = 44 px on touch; the drawn circle 20 px`);
    assert.ok(/\.vx-infotip__btn \{\s*width: var\(--vx-hit\);\s*height: var\(--vx-hit\);/.test(css), "44 px on touch");
  });

  await check("4. busy faces hold the card: asking / connecting / live; the chips aria-disabled while busy", () => {
    const busy = Object.entries(VOICE_TRY_FACES).filter(([, f]) => voiceTryBusy(f.face)).map(([n]) => n);
    assert.deepEqual(busy, ["asking", "connecting", "live", "liveLastSeconds"]);
    const html = renderPublic("fr", h(AgentTesterView, { locale: "fr", url: "", state: null, onUrl() {}, onSubmit() {}, sampleAgent: true, choice: "sample", onChoice() {}, voiceTry: { signupHref: SIGNUP("fr") }, voiceBusy: true, voiceFace: VOICE_TRY_FACES.live }));
    const chips = html.match(/<button[^>]*data-vx-try-question="[a-z]+"[^>]*>/g) ?? [];
    assert.equal(chips.length, 3);
    for (const c of chips) assert.match(c, /aria-disabled="true"/, "a chip waits while the voice try holds the card");
    // the machine's face mapping keeps a refused microphone apart from a refusal of the route
    const refused = ([{ type: "start" }, { type: "permission_failed", reason: "refused" }] as MicEvent[]).reduce<MicState>(micReduce, createMicState(VOICE_TRY_LIMIT_MS));
    assert.deepEqual(voiceTryFace(refused, null, { kind: "off" }), { face: "micRefused", reason: "refused" });
  });

  // ── 5. The copy reads the constants ───────────────────────────────────────
  await check("6. the copy: VP's FINAL « what is kept » sentence verbatim with {hours} from the constant; {seconds} from the constant; no typed figure (a typed 60 / 48 is RED)", () => {
    const FINAL = {
      fr: "Pour appliquer la limite d'essais, nous utilisons une empreinte de votre adresse de connexion, qui ne permet pas de la relire, conservée au plus {hours} heures.",
      en: "To apply the try limit, we use a fingerprint of your connection address, which cannot be read back, kept for at most {hours} hours.",
    } as const;
    const RECORD = {
      fr: "Pendant l'essai, votre voix est traitée en direct par nos fournisseurs de voix. Nous gardons la date et la durée de l'essai, au plus {days} jours.",
      en: "During the try, your voice is processed live by our voice suppliers. We keep the try's date and length, for at most {days} days.",
    } as const;
    const leaves = (o: unknown): string[] => (typeof o === "string" ? [o] : o && typeof o === "object" ? Object.values(o).flatMap(leaves) : []);
    for (const l of VOX_LOCALES) {
      const v = V(l);
      assert.equal(v.tip.kept, FINAL[l], `${l}: VP's FINAL sentence, verbatim`);
      assert.equal(v.tip.record, RECORD[l], `${l}: VP's record line (15/12 correction: no « not kept » claim), verbatim`);
      assert.doesNotMatch(v.tip.record, /Rien n'est enregistré/, `${l}: never « Rien n'est enregistré »`);
      assert.deepEqual(copyFigureOffenders(l, leaves(v)), [], `${l}: no figure in the voice copy`);
      for (const s of leaves(v)) assert.doesNotMatch(s.replace(/\{\w+\}/g, ""), /\d/, `${l}: « ${s} » carries no digit`);
      // VP 16/12 (the try now runs in « lead »: Tamara answers herself): the try card's words, verbatim as RENDERED.
      const VP_TRY = {
        fr: {
          start: "Essayer la voix de Tamara",
          demo: "Démo : vous parlez à Tamara, une voix d'intelligence artificielle, qui répond au téléphone pour une entreprise.",
          relay: "Vous parlez, Tamara vous répond. 60 secondes, sans compte.",
        },
        en: {
          start: "Try Tamara's voice",
          demo: "Demo: you're talking to Tamara, an AI voice answering the phone for a business.",
          relay: "You talk, Tamara answers. 60 seconds, no account.",
        },
      } as const;
      assert.equal(v.start, VP_TRY[l].start, `${l}: VP's title, verbatim`);
      assert.equal(v.demo, VP_TRY[l].demo, `${l}: VP's demo line, verbatim`);
      assert.equal(fill(v.tip.relay, { seconds: VOICE_TRY_MAX_SECONDS }), VP_TRY[l].relay, `${l}: VP's relay line, verbatim as rendered`);
      assert.match(v.limit, /\{seconds\}/);
      assert.match(v.ended.timeLimit, /\{seconds\}/);
      assert.match(v.warn, /\{seconds\}/);
      // rendered: the numbers are the constants
      const idle = viewOf(l, { face: "idle" });
      assert.ok(textOf(idle).includes(fill(v.limit, { seconds: VOICE_TRY_MAX_SECONDS })), `${l}: the limit = VOICE_TRY_MAX_SECONDS`);
      assert.ok(dec(idle).includes(fill(FINAL[l], { hours: VOICE_TRY_IP_HASH_MAX_HOURS })), `${l}: the « i » holds the kept line with VOICE_TRY_IP_HASH_MAX_HOURS`);
      const note = [...dec(idle).matchAll(/<p class="vx-infotip__line">([\s\S]*?)<\/p>/g)].map((m) => m[1]);
      assert.deepEqual(note, [fill(v.tip.relay, { seconds: VOICE_TRY_MAX_SECONDS }), fill(RECORD[l], { days: VOICE_TRY_RECORD_MAX_DAYS }), fill(FINAL[l], { hours: VOICE_TRY_IP_HASH_MAX_HOURS })], `${l}: the « i »: relay, then the record (VOICE_TRY_RECORD_MAX_DAYS), THEN the fingerprint`);
      assert.notDeepEqual(copyFigureOffenders(l, [v.tip.record.replace("{days}", "31")]), [], `${l}: mutant (a typed 31) RED`);
      assert.ok(textOf(viewOf(l, VOICE_TRY_FACES.liveLastSeconds.face)).includes(fill(v.warn, { seconds: VOICE_TRY_WARN_SECONDS })));
      // mutants: a typed figure in the copy
      assert.notDeepEqual(copyFigureOffenders(l, [v.limit.replace("{seconds}", "60")]), [], `${l}: mutant (a typed 60) RED`);
      assert.notDeepEqual(copyFigureOffenders(l, [v.tip.kept.replace("{hours}", "48")]), [], `${l}: mutant (a typed 48) RED`);
    }
    // the code types none of them either: the constants are imported
    const typed = (src: string) => /(?<![\w.])(?:60|48|31|30|10|5)(?![\w.])/.test(strip(src).replace(/"[^"\n]*"|'[^'\n]*'|`[^`\n]*`/g, '""'));
    for (const f of ["components/vox/VoiceTry.tsx"]) assert.equal(typed(read(f)), false, `${f}: no typed figure (the constants are imported)`);
    const core = strip(read("components/vox/voice-try.ts"));
    assert.match(core, /VOICE_TRY_LIMIT_MS = VOICE_TRY_MAX_SECONDS \* 1000/, "the countdown is the route's constant");
    assert.match(read("components/vox/voice-try.ts"), /from "@\/lib\/voice-try\/policy"/);
    assert.equal(typed('const x = t("limit", { seconds: 60 });'), true, "mutant (a typed 60 in the component) RED");
  });

  // ── 6. The switch off: today's card exactly ───────────────────────────────
  await check("7. switch off (no `voiceTry`): the card exactly as today; on: the row FIRST, « ou », the chips + « votre propre agent »", () => {
    for (const l of VOX_LOCALES) {
      const base = { locale: l, url: "", state: null, onUrl() {}, onSubmit() {}, sampleAgent: true, choice: "sample" as const, onChoice() {} };
      const off = renderPublic(l, h(AgentTesterView, base));
      const on = renderPublic(l, h(AgentTesterView, { ...base, voiceTry: { signupHref: SIGNUP(l) }, voiceFace: VOICE_TRY_FACES.idle }));
      assert.doesNotMatch(off, /vx-try-voice/, `${l}: off → no voice row`);
      const row = /<div class="vx-try-voice"[\s\S]*?data-vx-try-voice-warn=""><\/p><\/div>/.exec(on)?.[0];
      assert.ok(row, `${l}: on → the row`);
      const or = `<p class="vx-try-voice__or"><span>${V(l).or}</span></p>`;
      assert.equal(on.split(or).length, 2, `${l}: on → « ${V(l).or} », once`);
      assert.equal(on.replace(row!, "").replace(or, ""), off, `${l}: on minus the row and « ${V(l).or} » = off, byte for byte`);
      // 22/12 (VP): voice first, written questions second
      const voiceFirst = (html: string) => html.indexOf('class="vx-try-voice"') > 0 && html.indexOf('class="vx-try-voice"') < html.indexOf(or) && html.indexOf(or) < html.indexOf("data-vx-try-ask");
      assert.ok(voiceFirst(on), `${l}: voice → « ${V(l).or} » → the chips`);
      assert.equal(voiceFirst(on.replace(row!, "").replace(or, or + row!)), false, `${l}: mutant caught: the row under « ${V(l).or} »`);
      // the two halves sit side by side from 900 px: no sentence points « above » / « below »
      const said = (o: unknown): string[] => (typeof o === "string" ? [o] : Object.values(o as object).flatMap(said));
      for (const s of said(V(l))) assert.doesNotMatch(s, /ci-dessus|ci-dessous|\babove\b|\bbelow\b/i, `${l}: "${s}" names no direction`);
      // the own-address card never shows the row
      assert.doesNotMatch(renderPublic(l, h(AgentTesterView, { ...base, choice: "own", voiceTry: { signupHref: SIGNUP(l) }, voiceFace: VOICE_TRY_FACES.idle })), /vx-try-voice/, `${l}: « Votre agent » → no row`);
      // « Pour l'entendre »: changes with the voice try on (never contradicts the button)
      const voiceWay = { signupHref: SIGNUP(l), micLabel: voxTestCardTitle(l) };
      const hear = (html: string) => dec(/data-vx-try-hear="">([\s\S]*?)<\/p>/.exec(html)![1].replace(/<[^>]+>/g, ""));
      const hearOff = hear(renderPublic(l, h(AgentTesterView, { ...base, voiceWay })));
      const hearOn = hear(renderPublic(l, h(AgentTesterView, { ...base, voiceWay, voiceTry: { signupHref: SIGNUP(l) }, voiceFace: VOICE_TRY_FACES.idle })));
      assert.equal(hearOff, fill(noLink(VOX_MESSAGES[l].Vox.tryAgent.hear), { micLabel: voiceWay.micLabel }), `${l}: off → today's line`);
      assert.equal(hearOn, fill(noLink(V(l).hear), { micLabel: voiceWay.micLabel }), `${l}: on → « your own agent »`);
      assert.match(hearOn, l === "fr" ? /votre propre agent/ : /your own agent/);
      // VP 15/12: the sample's own limit never says « pour l'entendre » / "to hear it" with the voice try on offer
      const limited = { kind: "refused" as const, refused: "sample_rate_limited" as const, retryAfterS: 60 };
      const resOf = (html: string) => dec(/role="status">([\s\S]*?)<\/p>/.exec(html)![1].replace(/<[^>]+>/g, ""));
      const limOff = resOf(renderPublic(l, h(AgentTesterView, { ...base, state: limited })));
      const limOn = resOf(renderPublic(l, h(AgentTesterView, { ...base, state: limited, voiceTry: { signupHref: SIGNUP(l) }, voiceFace: VOICE_TRY_FACES.idle })));
      assert.equal(limOff, noLink(VOX_MESSAGES[l].Vox.tryAgent.sampleLimited), `${l}: voice off → today's limit sentence`);
      assert.equal(limOn, noLink(V(l).sampleLimited), `${l}: voice on → the reworded sentence`);
      const HEAR_IT = /pour l'entendre|to hear it/i;
      assert.doesNotMatch(limOn, HEAR_IT, `${l}: voice on → no « pour l'entendre »`);
      assert.match(limOff, HEAR_IT, `${l}: presence: the sensor reads today's sentence`);
      assert.match(renderPublic(l, h(AgentTesterView, { ...base, state: limited, voiceTry: { signupHref: SIGNUP(l) }, voiceFace: VOICE_TRY_FACES.idle })), new RegExp(`role="status">[^<]*<a href="${SIGNUP(l)}">`), `${l}: still the sign-up link`);
    }
    // mutant: a row left in the off card is caught
    assert.match('<div class="vx-try-voice" data-vx-try-voice="idle"></div>', /vx-try-voice/);
  });

  console.log(`vox-voice-try: ${passed} checks passed`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
