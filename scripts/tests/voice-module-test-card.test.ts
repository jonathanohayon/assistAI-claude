// The voice module's mic test card (components/voice-module/TestCard.tsx) and the two sites' startTest()
// adapters (components/voice-module-adapters/). No network, no room SDK run: a FAKE VoiceTestSession drives the
// card; the adapters run over a mocked fetch (example.com) and a fake room step.
//   - the limit shown is the SESSION's: 120 s → the countdown reads 2:00 (presence); null → no countdown at all
//     (absence, on the same render path as the presence case); it counts down on the clock; at 0 the card stops;
//   - lines render in order (agent / caller), the empty hint when none;
//   - stop() on « stop », on unmount, on pagehide; a session resolving after unmount is stopped at once;
//   - errors: the module's own sentence for the reason (fr, he), mid-session "error" → connection_lost;
//   - adapters: maxSeconds 120 → limitMs 120000; absent → null; the request bodies are byte-identical to the
//     current clients' (connectTestRoom, createLiveMicTransport).
// Run with:  npx tsx scripts/tests/voice-module-test-card.test.ts

import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { TEST_START_PATH } from "../../components/live-test/ask-agent";
import { connectTestRoom } from "../../components/live-test/connect-test-room";
import { createReceptionStartTest, type ReceptionTestDeps } from "../../components/voice-module-adapters/reception-test";
import { createVoxStartTest } from "../../components/voice-module-adapters/vox-test";
import { createLiveMicTransport, type LiveMicDeps } from "../../components/vox/mic-transport";
import { joinMicRoom, MIC_TRANSCRIPT_MAX_CHARS, parseMicTranscript, type MicRoomEnv, type MicRoomLike, type MicRoomSdk } from "../../components/vox/mic-room-core";
import { receptionTestProfile, receptionVoiceDirty } from "../../components/voice-module-adapters/reception-test";
import { CLIENT_DEFAULT_VOICE, type ClientVoice } from "../../components/bricks/voice/voice-client";
import { micProfileFor, stateForView, voxApply, voxDraft, type VoiceStyleState } from "../../components/voice-module-adapters/vox";
import { tenantVoiceProfile, toBrowserView, type BrowserVoiceView } from "../../lib/voice/connector-voice-view";
import { DEFAULT_VOICE_V2, PACE_TO_SPEED_STOP, parseVoiceV2 } from "tamara-voice";
import { scaleState, styleControls, type StyleViewer } from "tamara-voice/ui-core/voice-style";
import { VOICE_PACES } from "../../lib/voice/public";
import type { VoiceModuleDraft } from "../../components/voice-module/types";
import { TEST_CARD_MESSAGES, VoiceTestError } from "../../components/voice-module/test-messages";
import { TestCardView, useTestCard, type TestCardClock, type TestCardModel, type TestCardProps } from "../../components/voice-module/TestCard";
import type { VoiceModuleLocale, VoiceTestSession, VoiceTestState } from "../../components/voice-module/types";
import { createRuntime, settle } from "./fixtures/headless-hooks/hook-runtime";

let failures = 0;
const tests: { name: string; fn: () => Promise<void> | void }[] = [];
const test = (name: string, fn: () => Promise<void> | void) => tests.push({ name, fn });

// ── fakes ────────────────────────────────────────────────────────────────────

type FakeSession = VoiceTestSession & {
  stops: number;
  line: (who: "agent" | "caller", text: string) => void;
  state: (s: VoiceTestState, d?: { reason?: string }) => void;
};

function fakeSession(limitMs: number | null): FakeSession {
  const lineL = new Set<(l: { who: "agent" | "caller"; text: string }) => void>();
  const stateL = new Set<(s: VoiceTestState, d?: { reason?: string }) => void>();
  const s: FakeSession = {
    limitMs,
    stops: 0,
    onLine(fn) {
      lineL.add(fn);
      return () => void lineL.delete(fn);
    },
    onState(fn) {
      stateL.add(fn);
      return () => void stateL.delete(fn);
    },
    stop() {
      s.stops++;
    },
    line(who, text) {
      for (const fn of [...lineL]) fn({ who, text });
    },
    state(st, d) {
      for (const fn of [...stateL]) fn(st, d);
    },
  };
  return s;
}

function fakeClock() {
  let t = 1_000_000;
  const timers = new Map<number, () => void>();
  let next = 1;
  const clock: TestCardClock & { advance: (ms: number) => void; active: () => number } = {
    now: () => t,
    setInterval: (fn) => {
      const id = next++;
      timers.set(id, fn);
      return id;
    },
    clearInterval: (id) => void timers.delete(id as number),
    advance(ms) {
      t += ms;
      for (const fn of [...timers.values()]) fn();
    },
    active: () => timers.size,
  };
  return clock;
}

function mountCard(props: TestCardProps, clock = fakeClock()) {
  type M = ReturnType<ReturnType<typeof createRuntime>["mount"]> & { result: TestCardModel };
  const box: { m?: M } = {};
  const rt = createRuntime(() => box.m!.render());
  const m = rt.mount((p: TestCardProps) => useTestCard(p, clock), () => props) as M;
  box.m = m;
  const html = () => renderToStaticMarkup(createElement(TestCardView, { locale: props.locale, model: m.result }));
  return { m, html, clock };
}

const countdownOf = (html: string) => /data-vm-test-countdown[^>]*>([^<]*)</.exec(html)?.[1] ?? null;

// ── the card ─────────────────────────────────────────────────────────────────

test("limit: a 120 s session shows the countdown 2:00; a null limit shows no countdown at all", async () => {
  for (const [limit, expected] of [
    [120_000, "2:00"],
    [null, null],
  ] as const) {
    const s = fakeSession(limit);
    const { m, html } = mountCard({ locale: "fr", startTest: async () => s });
    assert.equal(countdownOf(html()), null, "idle: no countdown");
    m.result.start();
    await settle();
    assert.equal(m.result.phase, "live");
    const h = html();
    assert.equal(countdownOf(h), expected, `limit ${limit}`);
    assert.equal(h.includes('role="timer"'), expected !== null, `timer role for limit ${limit}`);
    m.unmount();
  }
});

test("limit: the countdown runs on the clock and the card stops the session at the server's limit", async () => {
  const s = fakeSession(120_000);
  const { m, html, clock } = mountCard({ locale: "en", startTest: async () => s });
  m.result.start();
  await settle();
  clock.advance(61_000);
  await settle();
  assert.equal(countdownOf(html()), "0:59");
  assert.equal(s.stops, 0);
  clock.advance(59_000);
  await settle();
  assert.equal(s.stops, 1, "stopped at the limit");
  assert.equal(m.result.phase, "ended");
  assert.equal(countdownOf(html()), null);
  assert.equal(clock.active(), 0, "the ticker is cleared");
  m.unmount();
});

test("lines: rendered in order, agent / caller, trimmed; empty hint before any line", async () => {
  const s = fakeSession(null);
  const { m, html } = mountCard({ locale: "fr", startTest: async () => s });
  m.result.start();
  await settle();
  assert.ok(html().includes(TEST_CARD_MESSAGES.fr.emptyLive), "empty live hint");
  s.line("agent", "Bonjour, ici Tamara.");
  s.line("caller", "  Je voudrais un rendez-vous ");
  s.line("agent", "Bien sûr.");
  s.line("caller", "   ");
  await settle();
  const h = html();
  const got = [...h.matchAll(/data-vm-line="(agent|caller)"[^>]*><span[^>]*>[^<]*<\/span><p[^>]*>([^<]*)</g)].map((x) => `${x[1]}:${x[2]}`);
  assert.deepEqual(got, ["agent:Bonjour, ici Tamara.", "caller:Je voudrais un rendez-vous", "agent:Bien sûr."]);
  assert.ok(!h.includes(TEST_CARD_MESSAGES.fr.emptyLive));
  m.unmount();
});

test("stop: the button's stop, unmount and pagehide each call session.stop() once", async () => {
  // « stop »
  {
    const s = fakeSession(120_000);
    const { m } = mountCard({ locale: "fr", startTest: async () => s });
    m.result.start();
    await settle();
    m.result.stop();
    await settle();
    assert.equal(s.stops, 1);
    assert.equal(m.result.phase, "ended");
    m.unmount();
    assert.equal(s.stops, 1, "no second stop after the session was released");
  }
  // unmount
  {
    const s = fakeSession(120_000);
    const { m } = mountCard({ locale: "fr", startTest: async () => s });
    m.result.start();
    await settle();
    assert.equal(s.stops, 0, "control: live, not stopped");
    m.unmount();
    assert.equal(s.stops, 1, "stopped on unmount");
  }
  // pagehide
  {
    const g = globalThis as { window?: unknown };
    const prev = g.window;
    const win = new EventTarget();
    g.window = win;
    try {
      const s = fakeSession(120_000);
      const { m } = mountCard({ locale: "fr", startTest: async () => s });
      m.result.start();
      await settle();
      assert.equal(s.stops, 0);
      win.dispatchEvent(new Event("pagehide"));
      await settle();
      assert.equal(s.stops, 1, "stopped on pagehide");
      m.unmount();
    } finally {
      g.window = prev;
    }
  }
  // resolves after unmount → stopped at once
  {
    const s = fakeSession(120_000);
    let resolve!: (v: VoiceTestSession) => void;
    const { m } = mountCard({ locale: "fr", startTest: () => new Promise((r) => (resolve = r)) });
    m.result.start();
    await settle();
    assert.equal(m.result.phase, "connecting");
    m.unmount();
    resolve(s);
    await settle();
    assert.equal(s.stops, 1, "late session stopped");
  }
});

test("errors: a rejected start shows the module's sentence; a mid-session error = connection_lost", async () => {
  const cases: [VoiceModuleLocale, unknown, string][] = [
    ["fr", new VoiceTestError("connect_failed"), TEST_CARD_MESSAGES.fr.errors.connect_failed],
    ["fr", new VoiceTestError("rate_limited", 3), "Trop de tests d'affilée. Réessayez dans 3 min."],
    ["fr", new VoiceTestError("rate_limited", null), TEST_CARD_MESSAGES.fr.errors.rateLimitedNoTime],
    ["en", "mic_refused", TEST_CARD_MESSAGES.en.errors.mic_refused],
    ["en", new Error("wss://sdk.example.com secret detail"), TEST_CARD_MESSAGES.en.errors.failed],
  ];
  for (const [locale, err, sentence] of cases) {
    const { m, html } = mountCard({ locale, startTest: () => Promise.reject(err) });
    m.result.start();
    await settle();
    assert.equal(m.result.phase, "error");
    const h = html();
    assert.ok(h.includes('role="alert"'), "alert role");
    // renderToStaticMarkup escapes the apostrophe.
    assert.ok(h.includes(sentence.replace(/'/g, "&#x27;")), `${locale}: ${sentence}`);
    assert.ok(!h.includes("example.com"), "no transport text");
    m.unmount();
  }
  const s = fakeSession(120_000);
  const { m, html } = mountCard({ locale: "fr", startTest: async () => s });
  m.result.start();
  await settle();
  assert.ok(!html().includes('role="alert"'), "control: no alert while live");
  s.state("error", { reason: "connection_lost" });
  await settle();
  assert.equal(m.result.phase, "error");
  assert.equal(s.stops, 1, "released on error");
  assert.ok(html().includes(TEST_CARD_MESSAGES.fr.errors.connection_lost.replace(/'/g, "&#x27;")));
  m.unmount();
});

test("state: aria-live polite on the state line; ended from the session reads « Terminé » + its reason (never « Prêt »)", async () => {
  const s = fakeSession(null);
  const { m, html } = mountCard({ locale: "fr", startTest: async () => s });
  assert.match(html(), /role="status" aria-live="polite"[^>]*>.*Prêt/);
  m.result.start();
  await settle();
  assert.match(html(), /aria-live="polite"[^>]*>.*Tamara vous écoute/);
  s.state("ended");
  await settle();
  assert.equal(m.result.phase, "ended");
  assert.match(html(), /aria-live="polite"[^>]*>.*Terminé/);
  assert.doesNotMatch(html(), /aria-live="polite"[^>]*>.*Prêt/);
  assert.match(html(), /data-vm-test-end="remote"[^>]*>Tamara a mis fin au test\./);
  m.unmount();
});

test("he: the card speaks Hebrew (title, state, error) and a Hebrew line is dir=rtl", async () => {
  const s = fakeSession(120_000);
  const { m, html } = mountCard({ locale: "he", startTest: async () => s });
  assert.ok(html().includes("בדיקה בזמן אמת"));
  m.result.start();
  await settle();
  s.line("agent", "שלום, כאן תמרה");
  await settle();
  const h = html();
  assert.ok(h.includes("Tamara מקשיבה"));
  assert.match(h, /data-vm-line="agent"[^>]*><span[^>]*>Tamara<\/span><p dir="auto"[^>]*>שלום, כאן תמרה</);
  assert.equal(countdownOf(h), "2:00");
  m.unmount();
  const e = mountCard({ locale: "he", startTest: () => Promise.reject(new VoiceTestError("no_microphone")) });
  e.m.result.start();
  await settle();
  assert.ok(e.html().includes(TEST_CARD_MESSAGES.he.errors.no_microphone));
  e.m.unmount();
});

test("standalone: the module's files import nothing from the sites and no room SDK", async () => {
  const { readFileSync } = await import("node:fs");
  const path = await import("node:path");
  for (const f of ["TestCard.tsx", "test-messages.ts"]) {
    const src = readFileSync(path.resolve(__dirname, "../../components/voice-module", f), "utf8");
    const specs = [...src.matchAll(/from\s+["']([^"']+)["']/g)].map((x) => x[1]);
    assert.ok(specs.length > 0, "control: imports found");
    for (const sp of specs) {
      assert.ok(sp === "react" || sp.startsWith("./"), `${f} imports ${sp}`);
    }
  }
});

test("mute: the toggle shows (aria-pressed) and calls setMuted only when the session has it; absent otherwise", async () => {
  // Presence: a session WITH setMuted.
  const calls: boolean[] = [];
  const s = Object.assign(fakeSession(120_000), { setMuted: (v: boolean) => void calls.push(v) });
  const { m, html } = mountCard({ locale: "fr", startTest: async () => s });
  assert.ok(!html().includes("data-vm-test-mute"), "idle: no toggle");
  m.result.start();
  await settle();
  let h = html();
  assert.match(h, /aria-pressed="false" data-vm-test-mute[^>]*>Couper le micro</);
  m.result.toggleMute();
  await settle();
  h = html();
  assert.match(h, /aria-pressed="true" data-vm-test-mute[^>]*>Micro coupé</);
  m.result.toggleMute();
  await settle();
  assert.deepEqual(calls, [true, false]);
  m.unmount();
  // he label
  const he = mountCard({ locale: "he", startTest: async () => Object.assign(fakeSession(null), { setMuted: () => {} }) });
  he.m.result.start();
  await settle();
  assert.ok(he.html().includes(">השתקת המיקרופון<"));
  he.m.unmount();
  // Absence: the same render path, a session WITHOUT setMuted.
  const bare = fakeSession(120_000);
  const b = mountCard({ locale: "fr", startTest: async () => bare });
  b.m.result.start();
  await settle();
  assert.equal(b.m.result.phase, "live", "control: live like the presence case");
  assert.equal(b.m.result.canMute, false);
  assert.ok(!b.html().includes("data-vm-test-mute"), "no toggle without setMuted");
  assert.ok(!b.html().includes("Couper le micro"));
  b.m.result.toggleMute(); // no-op, no throw
  b.m.unmount();
});

// ── the adapters ─────────────────────────────────────────────────────────────

type Call = { url: string; body: string };
function mockFetch(calls: Call[], status: number, body: unknown): typeof fetch {
  return (async (input: RequestInfo | URL, init?: RequestInit) => {
    if (String(input) === TEST_START_PATH) return new Response(null, { status: 204 }); // the second step
    calls.push({ url: String(input), body: String(init?.body) });
    return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
  }) as typeof fetch;
}

async function withGlobalFetch<T>(f: typeof fetch, run: () => Promise<T>): Promise<T> {
  const prev = globalThis.fetch;
  globalThis.fetch = f;
  try {
    return await run();
  } finally {
    globalThis.fetch = prev;
  }
}

const TOKEN = { url: "wss://rooms.example.com", token: "tok-example", roomName: "room-example", identity: "id-example", start: "mock-permit" };

test("reception adapter: maxSeconds 120 → limitMs 120000; absent → null; lines + states mapped", async () => {
  for (const [body, expected] of [
    [{ ...TOKEN, maxSeconds: 120 }, 120_000],
    [{ ...TOKEN }, null],
  ] as const) {
    let disconnected = 0;
    let fire!: Parameters<typeof connectTestRoom>[0];
    const deps: ReceptionTestDeps = {
      createAudio: () => null,
      // A fake room step: it hands the parsed 200 the way connectTestRoom does (onTokenBody), no SDK.
      load: async () => async (o) => {
        fire = o;
        const room = { disconnect: async () => void disconnected++, setMicrophoneEnabled: async () => undefined };
        o.onCreated(room);
        o.onTokenBody?.(body);
        o.onTranscript({ role: "assistant", text: "early line" });
        return room;
      },
    };
    const session = await createReceptionStartTest({ agentId: "agent-example" }, deps)();
    assert.equal(session.limitMs, expected);
    const got: string[] = [];
    session.onLine((l) => got.push(`${l.who}:${l.text}`));
    const states: string[] = [];
    session.onState((st) => states.push(st));
    fire.onTranscript({ role: "user", text: "bonjour" });
    assert.deepEqual(got, ["agent:early line", "caller:bonjour"], "early line replayed, then live");
    assert.deepEqual(states, ["live"]);
    fire.onDisconnected();
    assert.deepEqual(states, ["live", "ended"]);
    session.stop();
    session.stop();
    await settle();
    assert.equal(disconnected, 1, "stop disconnects once");
  }
});

test("reception adapter: setMuted toggles the room's local microphone (as LiveTestPanelLK)", async () => {
  const mic: boolean[] = [];
  const deps: ReceptionTestDeps = {
    createAudio: () => null,
    load: async () => async (o) => {
      const room = { disconnect: async () => {}, setMicrophoneEnabled: async (on: boolean) => void mic.push(on) };
      o.onCreated(room);
      return room;
    },
  };
  const session = await createReceptionStartTest({}, deps)();
  assert.equal(typeof session.setMuted, "function");
  session.setMuted!(true);
  session.setMuted!(false);
  assert.deepEqual(mic, [false, true], "mute → mic off, unmute → mic on");
  session.stop();
  session.setMuted!(true);
  assert.deepEqual(mic, [false, true], "after stop: no call");
});

test("reception: the real connectTestRoom hands its 200 to onTokenBody (maxSeconds read from the route's answer)", async () => {
  const calls: Call[] = [];
  let seen: unknown = undefined;
  const STOP = new Error("stop before the room");
  await withGlobalFetch(mockFetch(calls, 200, { ...TOKEN, maxSeconds: 120 }), async () => {
    await assert.rejects(
      connectTestRoom({
        audioEl: () => null,
        onTranscript: () => {},
        onDisconnected: () => {},
        onCreated: () => {},
        onTokenBody: (b) => {
          seen = b;
          throw STOP; // never reaches the room SDK (no network)
        },
      }),
    );
  });
  assert.deepEqual(seen, { ...TOKEN, maxSeconds: 120 });
});

test("reception adapter: the token request body is byte-identical to connectTestRoom's; failures map to reasons", async () => {
  for (const opts of [{}, { agentId: "agent-example" }, { asUserId: "user-example" }, { asUserId: "user-example", agentId: "agent-example" }]) {
    const before: Call[] = [];
    await withGlobalFetch(mockFetch(before, 500, { error: "x" }), async () => {
      await assert.rejects(
        connectTestRoom({ ...opts, audioEl: () => null, onTranscript: () => {}, onDisconnected: () => {}, onCreated: () => {} }),
      );
    });
    const after: Call[] = [];
    await withGlobalFetch(mockFetch(after, 500, { error: "x" }), async () => {
      await assert.rejects(createReceptionStartTest(opts)(), (e: unknown) => e instanceof VoiceTestError && e.reason === "failed");
    });
    assert.equal(after.length, 1);
    assert.equal(after[0].url, "/api/live-test/token");
    assert.equal(after[0].body, before[0].body, JSON.stringify(opts));
  }
  const r429: Call[] = [];
  const f = (async (input: RequestInfo | URL, init?: RequestInit) => {
    r429.push({ url: String(input), body: String(init?.body) });
    return new Response(JSON.stringify({ error: "rate_limited" }), { status: 429, headers: { "Retry-After": "120" } });
  }) as typeof fetch;
  await withGlobalFetch(f, async () => {
    await assert.rejects(createReceptionStartTest({})(), (e: unknown) => e instanceof VoiceTestError && e.reason === "rate_limited" && e.minutes === 2);
  });
});

function voxDeps(calls: Call[], status: number, body: unknown, room: { stops: number; dropped?: () => void }): LiveMicDeps {
  return {
    fetch: mockFetch(calls, status, body),
    getUserMedia: async () => ({ getTracks: () => [] }) as unknown as MediaStream,
    loadRoom: async () => async (_token, listeners) => {
      room.dropped = listeners.dropped;
      return { stop: () => void room.stops++ };
    },
  };
}

test("vox adapter: maxSeconds 120 → limitMs 120000; absent → null; stop + drop states", async () => {
  for (const [body, expected] of [
    [{ ...TOKEN, maxSeconds: 120 }, 120_000],
    [{ ...TOKEN }, null],
  ] as const) {
    const calls: Call[] = [];
    const room = { stops: 0 } as { stops: number; dropped?: () => void };
    let t = 0;
    const session = await createVoxStartTest({ connectorId: "conn-example", profile: {}, endToleranceMs: 5_000, now: () => t }, voxDeps(calls, 200, body, room))();
    assert.equal(session.limitMs, expected);
    assert.equal(calls[0].url, "/api/vox/mic-session");
    const states: string[] = [];
    session.onState((st, d) => states.push(d?.reason ? `${st}:${d.reason}` : st));
    t = 10_000;
    room.dropped!();
    assert.deepEqual(states, ["live", "error:connection_lost"], "an early drop is a lost connection");
    session.stop();
    assert.equal(room.stops, 1);
  }
  // A drop within the tolerance of the server's limit is the normal end.
  const room = { stops: 0 } as { stops: number; dropped?: () => void };
  let t = 0;
  const session = await createVoxStartTest(
    { connectorId: "conn-example", profile: {}, endToleranceMs: 5_000, now: () => t },
    voxDeps([], 200, { ...TOKEN, maxSeconds: 120 }, room),
  )();
  const states: string[] = [];
  session.onState((st) => states.push(st));
  t = 116_000;
  room.dropped!();
  assert.deepEqual(states, ["live", "ended"]);
});

test("vox adapter: the request body is byte-identical to createLiveMicTransport's; failures map to reasons", async () => {
  for (const profile of [{}, { voiceId: "voice-example", pace: 3 }]) {
    const before: Call[] = [];
    await createLiveMicTransport("conn-example", voxDeps(before, 200, { ...TOKEN, maxSeconds: 120 }, { stops: 0 })).connect(profile, {
      level: () => {},
      dropped: () => {},
    });
    const after: Call[] = [];
    await createVoxStartTest({ connectorId: "conn-example", profile }, voxDeps(after, 200, { ...TOKEN, maxSeconds: 120 }, { stops: 0 }))();
    assert.equal(after.length, 1);
    assert.equal(after[0].body, before[0].body);
    assert.equal(after[0].body, JSON.stringify({ connectorId: "conn-example", profile }));
  }
  const reasons: [number, unknown, string][] = [
    [429, { error: "rate_limited" }, "rate_limited"],
    [409, { error: "connector_off" }, "connector_off"],
    [500, { error: "x" }, "failed"],
  ];
  for (const [status, body, reason] of reasons) {
    await assert.rejects(
      createVoxStartTest({ connectorId: "conn-example", profile: {} }, voxDeps([], status, body, { stops: 0 }))(),
      (e: unknown) => e instanceof VoiceTestError && e.reason === reason && e.minutes === null,
    );
  }
  const denied: LiveMicDeps = { ...voxDeps([], 200, TOKEN, { stops: 0 }), getUserMedia: async () => Promise.reject(Object.assign(new Error("x"), { name: "NotAllowedError" })) };
  await assert.rejects(createVoxStartTest({ connectorId: "c", profile: {} }, denied)(), (e: unknown) => e instanceof VoiceTestError && e.reason === "mic_refused");
  const none: LiveMicDeps = { ...denied, getUserMedia: async () => Promise.reject(Object.assign(new Error("x"), { name: "NotFoundError" })) };
  await assert.rejects(createVoxStartTest({ connectorId: "c", profile: {} }, none)(), (e: unknown) => e instanceof VoiceTestError && e.reason === "no_microphone");
});

// ── Q1: vox gets the transcript + mute (receive only), and tests what is on screen ─────────────────────────────

const enc = (x: unknown) => new TextEncoder().encode(typeof x === "string" ? x : JSON.stringify(x));
const PUBLISHING = /publish|unpublish|setMetadata|setAttributes|setName|sendText|streamText|sendFile|sendChatMessage|performRpc|registerRpcMethod|createDataStream|streamBytes/;

/** A room SDK fake that records EVERY call on the room and its local participant (the methods a publish would use exist on it). */
function spyingSdk() {
  const calls: string[] = [];
  const handlers = new Map<string, (...a: unknown[]) => void>();
  const record = <T extends object>(target: T, prefix: string): T =>
    new Proxy(target, {
      get(t, k) {
        const v = (t as Record<string | symbol, unknown>)[k];
        if (typeof v === "function") return (...a: unknown[]) => (calls.push(`${prefix}${String(k)}(${a.filter((x) => typeof x !== "function").map((x) => JSON.stringify(x)).join(",")})`), (v as (...x: unknown[]) => unknown).apply(t, a));
        if (v && typeof v === "object" && k === "localParticipant") return record(v as object, `${prefix}${String(k)}.`);
        return v;
      },
    });
  const noop = async () => undefined;
  class FakeRoom {
    localParticipant = {
      setMicrophoneEnabled: async () => ({ track: { mediaStreamTrack: { id: "local-mic" } as unknown as MediaStreamTrack } }),
      publishData: noop,
      publishTrack: noop,
      unpublishTrack: noop,
      setMetadata: noop,
      setAttributes: noop,
      setName: noop,
      sendText: noop,
      streamText: noop,
      performRpc: noop,
      registerRpcMethod: () => {},
    };
    constructor() {
      return record(this, "");
    }
    on(event: string, fn: (...a: unknown[]) => void) {
      handlers.set(event, fn);
      return this;
    }
    async connect() {}
    async disconnect() {}
  }
  const sdk = {
    Room: FakeRoom as unknown as MicRoomSdk["Room"],
    RoomEvent: { TrackSubscribed: "trackSubscribed", Disconnected: "disconnected", DataReceived: "dataReceived" },
    Track: { Kind: { Audio: "audio" } },
  } as MicRoomSdk;
  const env: MicRoomEnv = { meter: () => ({ level: () => 0, stop: () => {} }), setInterval: () => 1, clearInterval: () => {} };
  return { sdk, env, calls, handlers, data: (x: unknown) => handlers.get("dataReceived")!(x) };
}

function voxRealRoomDeps(spy: ReturnType<typeof spyingSdk>, calls: Call[] = []): LiveMicDeps {
  return {
    fetch: mockFetch(calls, 200, { ...TOKEN, maxSeconds: 120 }),
    getUserMedia: async () => ({ getTracks: () => [] }) as unknown as MediaStream,
    loadRoom: async () => (token, listeners) => joinMicRoom(spy.sdk, token, listeners, spy.env),
  };
}

test("vox transcript: valid turns arrive in order with the right speaker; every malformed payload is ignored", async () => {
  const spy = spyingSdk();
  const session = await createVoxStartTest({ connectorId: "conn-example", profile: {} }, voxRealRoomDeps(spy))();
  assert.equal(session.limitMs, 120_000, "caps unchanged: 120 s from maxSeconds");
  const got: string[] = [];
  session.onLine((l) => got.push(`${l.who}:${l.text}`));
  spy.data(enc({ type: "transcript", role: "user", text: " Bonjour " }));
  spy.data(enc("{not json"));                                            // malformed JSON
  spy.data(enc({ type: "chat", role: "user", text: "foreign type" }));     // a foreign type
  spy.data(enc({ type: "transcript", role: "system", text: "unknown" }));  // an unknown role
  spy.data(enc({ type: "transcript", role: "assistant", text: 42 }));      // a non-string text
  spy.data(enc({ type: "transcript", role: "assistant", text: "   " }));   // blank
  spy.data("not bytes");                                                   // not a byte payload
  spy.data(enc({ type: "transcript", role: "assistant", text: "Bonjour, ici Tamara." }));
  spy.data(enc({ type: "transcript", role: "user", text: "x".repeat(MIC_TRANSCRIPT_MAX_CHARS + 50) }));
  assert.deepEqual(got.slice(0, 2), ["caller:Bonjour", "agent:Bonjour, ici Tamara."]);
  assert.equal(got.length, 3, "only the three valid turns");
  assert.equal(got[2], `caller:${"x".repeat(MIC_TRANSCRIPT_MAX_CHARS)}`, "a long turn is cut to the cap");
  session.stop();
  spy.data(enc({ type: "transcript", role: "user", text: "after stop" }));
  assert.equal(got.length, 3, "nothing after stop");
  // The parser alone (each planted case → null; the valid one → a line).
  assert.deepEqual(parseMicTranscript(enc({ type: "transcript", role: "assistant", text: "ok" })), { role: "assistant", text: "ok" });
  for (const bad of [enc("{"), enc({ type: "x", role: "user", text: "a" }), enc({ type: "transcript", role: "bot", text: "a" }), enc({ type: "transcript", role: "user", text: ["a"] }), enc(null), enc([1])]) {
    assert.equal(parseMicTranscript(bad), null);
  }
});

test("vox mute: setMuted → setMicrophoneEnabled(false) then (true); a no-op after stop; NOTHING is published all session", async () => {
  const spy = spyingSdk();
  const session = await createVoxStartTest({ connectorId: "conn-example", profile: {} }, voxRealRoomDeps(spy))();
  assert.equal(typeof session.setMuted, "function");
  spy.data(enc({ type: "transcript", role: "user", text: "allo" }));
  session.setMuted!(true);
  session.setMuted!(false);
  const mic = () => spy.calls.filter((c) => c.startsWith("localParticipant.setMicrophoneEnabled"));
  assert.deepEqual(mic(), ["localParticipant.setMicrophoneEnabled(true)", "localParticipant.setMicrophoneEnabled(false)", "localParticipant.setMicrophoneEnabled(true)"]);
  session.stop();
  session.setMuted!(true);
  await settle();
  assert.equal(mic().length, 3, "no call after stop");
  assert.ok(spy.calls.includes('on("dataReceived")'), "the receive handler is registered");
  assert.deepEqual(spy.calls.filter((c) => PUBLISHING.test(c.split("(")[0])), [], "nothing published (data, metadata, attributes, tracks, text, RPC)");
  // Presence control: the same sensor sees a publish when one happens.
  const probe = spyingSdk();
  const room = new probe.sdk.Room() as MicRoomLike & { localParticipant: { publishData: (d: Uint8Array) => Promise<void>; setAttributes: (a: object) => Promise<void> } };
  await room.localParticipant.publishData(new Uint8Array([1]));
  await room.localParticipant.setAttributes({});
  assert.equal(probe.calls.filter((c) => PUBLISHING.test(c.split("(")[0])).length, 2, "the sensor sees publishData / setAttributes");
});

test("vox card: the module's card shows the mute toggle and the transcript over the vox adapter", async () => {
  const spy = spyingSdk();
  const { m, html } = mountCard({ locale: "fr", startTest: createVoxStartTest({ connectorId: "conn-example", profile: {} }, voxRealRoomDeps(spy)) });
  m.result.start();
  await settle();
  assert.equal(m.result.phase, "live");
  assert.equal(m.result.canMute, true);
  spy.data(enc({ type: "transcript", role: "assistant", text: "Bonjour" }));
  await settle();
  const h = html();
  assert.match(h, /data-vm-test-mute[^>]*>Couper le micro</);
  assert.match(h, /data-vm-line="agent"[^>]*><span[^>]*>Tamara<\/span><p[^>]*>Bonjour</);
  assert.match(h, /data-vm-test-countdown[^>]*>2:00</);
  m.result.toggleMute();
  await settle();
  assert.ok(spy.calls.includes("localParticipant.setMicrophoneEnabled(false)"));
  m.unmount();
});

// ── Q1: « test what you see » ──────────────────────────────────────────────────────────────────────────────

function voxView(viewer: StyleViewer): BrowserVoiceView {
  const r = parseVoiceV2({ ...DEFAULT_VOICE_V2, engine: "openai", voiceId: "dana", style: { speed: 2, warmth: 2 } });
  assert.ok(r.ok);
  const voice = r.value;
  const controls = styleControls("openai", viewer, {}).flatMap((c) => {
    const st = scaleState(voice, c.key);
    return st ? [{ key: c.key, inTest: c.inTest, stop: st.stop, isDefault: st.isDefault, fromPreset: st.fromPreset }] : [];
  });
  return toBrowserView({
    profile: tenantVoiceProfile(voice),
    engine: "openai",
    model: "mock-model-1",
    ifMatch: "0000000000000001",
    display: { controls, languages: [{ code: "fr", isDefault: true }, { code: "en", isDefault: false }] },
  });
}

function edited(viewer: StyleViewer): VoiceStyleState {
  let st = stateForView(voxView(viewer), "dana", false);
  const d = (): VoiceModuleDraft => voxDraft(st);
  st = voxApply(st, { ...d(), voiceId: "liat" }, { kind: "voice" });
  st = voxApply(st, { ...d(), pace: 4 }, { kind: "pace" });
  st = voxApply(st, { ...d(), language: "en" }, { kind: "language" });
  st = voxApply(st, { ...d(), scales: { ...d().scales, warmth: 4 } }, { kind: "scale", key: "warmth" });
  st = voxApply(st, { ...d(), scales: { ...d().scales, emotion: 0 } }, { kind: "scale", key: "emotion" });
  return st;
}

test("vox profile: the request body carries the draft's voiceId / style / language; capability-off keys never", async () => {
  // The tenant's view shows the speed scale only: warmth / emotion are capability-off.
  const st = edited("tenant");
  const calls: Call[] = [];
  const startTest = createVoxStartTest({ connectorId: "conn-example", profile: () => micProfileFor(st) }, voxRealRoomDeps(spyingSdk(), calls));
  const session = await startTest(voxDraft(st));
  session.stop();
  const body = JSON.parse(calls[0].body) as { connectorId: string; profile: { voiceId?: string; style?: Record<string, number>; language?: { preferred: string } } };
  assert.equal(body.connectorId, "conn-example");
  assert.equal(body.profile.voiceId, "liat");
  assert.deepEqual(body.profile.style, { speed: 4 });
  assert.deepEqual(body.profile.language, { preferred: "en" });
  assert.ok(!("warmth" in (body.profile.style ?? {})) && !("emotion" in (body.profile.style ?? {})), "capability-off scales never sent");
  assert.deepEqual(Object.keys(body).sort(), ["connectorId", "profile"], "the route's shape: { connectorId, profile } only");
  // Presence control: an admin's view shows warmth (in test), so the same edit IS sent.
  const admin = micProfileFor(edited("admin"));
  assert.equal(admin.style?.warmth, 4, "the sensor sees warmth when its control is on");
  // Nothing edited → {} (the saved voice), as before.
  assert.deepEqual(micProfileFor(stateForView(voxView("tenant"), "dana", false)), {});
});

test("card: startTest receives the module's live draft; the honest line by site (vox draft / reception saved), only when dirty", async () => {
  const seen: unknown[] = [];
  const draft: VoiceModuleDraft = { engineId: null, language: "fr", voiceId: "liat", preset: null, pace: 3, scales: {} };
  const { m } = mountCard({ locale: "fr", draft, startTest: async (d) => (seen.push(d), fakeSession(null)) });
  m.result.start();
  await settle();
  assert.deepEqual(seen, [draft]);
  m.unmount();
  const view = (testUsesDraft: boolean | undefined, dirty: boolean, locale: VoiceModuleLocale = "fr") =>
    renderToStaticMarkup(
      createElement(TestCardView, {
        locale,
        ...(testUsesDraft !== undefined ? { testUsesDraft } : {}),
        dirty,
        model: { phase: "idle", lines: [], failure: null, remainingMs: null, start() {}, stop() {}, canMute: false, muted: false, toggleMute() {} },
      }),
    );
  assert.match(view(true, true), /data-vm-test-honest="draft"[^>]*>Vous testez vos réglages actuels, pas encore enregistrés\.</);
  assert.match(view(false, true), /data-vm-test-honest="saved"[^>]*><p[^>]*>Le test utilise vos réglages enregistrés, pas vos modifications\.<\/p><p[^>]*>Sauvegardez pour tester vos changements\.</);
  assert.match(view(undefined, true), /data-vm-test-honest="saved"/, "absent = reception's (saved)");
  assert.doesNotMatch(view(true, false), /data-vm-test-honest/, "clean: no line");
  assert.doesNotMatch(view(false, false), /data-vm-test-honest/);
  assert.ok(view(true, true, "he").includes(TEST_CARD_MESSAGES.he.testsDraft));
  assert.ok(view(false, true, "en").includes("Save to test your changes."));
});

test("while the test waits (no voice for this engine), the empty conversation box does not invite to press the button", () => {
  const view = (l: VoiceModuleLocale, hold?: string) =>
    renderToStaticMarkup(createElement(TestCardView, { locale: l, ...(hold ? { hold } : {}), model: { phase: "idle", lines: [], failure: null, remainingMs: null, start() {}, stop() {}, canMute: false, muted: false, toggleMute() {} } }));
  for (const l of ["fr", "en", "he"] as const) {
    assert.ok(view(l).includes(TEST_CARD_MESSAGES[l].emptyIdle), `${l}: ready → the invitation`);
    const held = view(l, "the reason");
    assert.ok(!held.includes(TEST_CARD_MESSAGES[l].emptyIdle), `${l}: waiting → nothing in the box`);
    assert.equal(held.split("the reason").length - 1, 1, `${l}: the reason once, under the button`);
  }
});

test("reception: receptionTestProfile = voiceId + style.speed only (warmth / emotion / language absent)", async () => {
  // The pace notch IS the speed stop (tamara-voice's own mapping).
  VOICE_PACES.forEach((p, i) => assert.equal(PACE_TO_SPEED_STOP[p], i, p));
  const draft: VoiceModuleDraft = { engineId: "std", language: "he", voiceId: "liat", preset: "warm", pace: 1, scales: { warmth: 4, emotion: 0 } };
  assert.deepEqual(receptionTestProfile(draft), { voiceId: "liat", style: { speed: 1 } });
  assert.deepEqual(receptionTestProfile({ ...draft, pace: null, voiceId: "" }), {});
});

// ── #765: the reception flip (the token route takes the draft) ───────────────────────────────────────────────

const RX_DRAFT: VoiceModuleDraft = { engineId: "std", language: "he", voiceId: "liat", preset: "warm", pace: 3, scales: { warmth: 4, emotion: 0 } };
type RxStart = (d?: VoiceModuleDraft) => Promise<VoiceTestSession>;

/** The token body the adapter sends for these options + draft (a 500 stops it before any room). */
async function rxBody(opts: Parameters<typeof createReceptionStartTest>[0], draft: VoiceModuleDraft | undefined = RX_DRAFT): Promise<string> {
  const calls: Call[] = [];
  await withGlobalFetch(mockFetch(calls, 500, { error: "x" }), async () => {
    await assert.rejects((createReceptionStartTest(opts) as RxStart)(draft));
  });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, "/api/live-test/token");
  return calls[0].body;
}
/** Today's body, from today's client (connectTestRoom with no profile). */
async function todayBody(opts: { asUserId?: string; agentId?: string }): Promise<string> {
  const calls: Call[] = [];
  await withGlobalFetch(mockFetch(calls, 500, { error: "x" }), async () => {
    await assert.rejects(connectTestRoom({ ...opts, audioEl: () => null, onTranscript: () => {}, onDisconnected: () => {}, onCreated: () => {} }));
  });
  return calls[0].body;
}

test("reception flip: dirty → the body carries profile {voiceId, style:{speed}} and nothing else", async () => {
  for (const asUserId of [undefined, "user-example"]) {
    const body = JSON.parse(await rxBody({ asUserId, dirty: true })) as Record<string, unknown>;
    assert.deepEqual(body, { ...(asUserId ? { asUserId } : {}), profile: { voiceId: "liat", style: { speed: 3 } } });
    const p = body.profile as Record<string, unknown>;
    assert.deepEqual(Object.keys(p).sort(), ["style", "voiceId"], "no warmth / emotion / language / engine");
    assert.deepEqual(Object.keys(p.style as object), ["speed"]);
  }
});

test("reception flip: untouched → the body is byte-identical to today's; agentId → never a profile, even dirty", async () => {
  for (const opts of [{}, { asUserId: "user-example" }]) {
    assert.equal(await rxBody({ ...opts, dirty: false }), await todayBody(opts), `clean ${JSON.stringify(opts)}`);
    assert.equal(await rxBody({ ...opts }), await todayBody(opts), `dirty absent ${JSON.stringify(opts)}`);
  }
  for (const opts of [{ agentId: "agent-example" }, { asUserId: "user-example", agentId: "agent-example" }]) {
    const sent = await rxBody({ ...opts, dirty: true });
    assert.equal(sent, await todayBody(opts), `agentId dirty ${JSON.stringify(opts)}`);
    assert.ok(!sent.includes("profile"));
  }
  // The client alone: connectTestRoom never sends a profile beside an agentId.
  const calls: Call[] = [];
  await withGlobalFetch(mockFetch(calls, 500, { error: "x" }), async () => {
    await assert.rejects(connectTestRoom({ agentId: "agent-example", profile: { voiceId: "liat" }, audioEl: () => null, onTranscript: () => {}, onDisconnected: () => {}, onCreated: () => {} }));
  });
  assert.equal(calls[0].body, JSON.stringify({ agentId: "agent-example" }));
  // Presence control: the same sensor sees the profile when dirty without agentId.
  assert.ok((await rxBody({ dirty: true })).includes('"profile"'));
});

test("reception flip: each draft refusal → its own sentence (fr / en / he); the card shows it", async () => {
  const cases: [number, unknown, string][] = [
    [409, { error: "not_testable" }, "not_testable"],
    [400, { error: "invalid_voice_config", fields: ["voice.warmth"] }, "invalid_voice_config"],
    [403, { error: "admin_only", fields: ["voice.voiceId"] }, "admin_only"],
    [400, { error: "invalid_voice_config", fields: ["profile"] }, "invalid_voice_config"],
  ];
  for (const [status, body, reason] of cases) {
    await withGlobalFetch(mockFetch([], status, body), async () => {
      await assert.rejects((createReceptionStartTest({ dirty: true }) as RxStart)(RX_DRAFT), (e: unknown) => e instanceof VoiceTestError && e.reason === reason);
    });
  }
  for (const reason of ["not_testable", "invalid_voice_config", "admin_only"] as const) {
    const sentences = (["fr", "en", "he"] as const).map((l) => TEST_CARD_MESSAGES[l].errors[reason]);
    assert.ok(sentences.every((x) => typeof x === "string" && x.length > 10), reason);
    assert.notEqual(sentences[0], TEST_CARD_MESSAGES.fr.errors.failed, `${reason}: not the generic sentence`);
  }
  assert.equal(TEST_CARD_MESSAGES.fr.errors.invalid_voice_config, "Ces réglages ne peuvent pas être testés ici. Enregistrez-les pour voir ce qui doit être corrigé.");
  // The card: a 409 reads its sentence (he).
  await withGlobalFetch(mockFetch([], 409, { error: "not_testable" }), async () => {
    const { m, html } = mountCard({ locale: "he", draft: RX_DRAFT, startTest: createReceptionStartTest({ dirty: true }) as RxStart });
    m.result.start();
    await settle();
    assert.equal(m.result.phase, "error");
    assert.ok(html().includes(TEST_CARD_MESSAGES.he.errors.not_testable));
    m.unmount();
  });
  // A non-draft 400 / 403 (no draft code) keeps today's mapping (generic failed).
  await withGlobalFetch(mockFetch([], 403, { error: "Forbidden" }), async () => {
    await assert.rejects((createReceptionStartTest({}) as RxStart)(RX_DRAFT), (e: unknown) => e instanceof VoiceTestError && e.reason === "failed");
  });
});

test("reception flip: the card's line on reception, dirty = the vox draft sentence", async () => {
  const line = (locale: VoiceModuleLocale) =>
    renderToStaticMarkup(
      createElement(TestCardView, {
        locale,
        testUsesDraft: true,
        dirty: true,
        model: { phase: "idle", lines: [], failure: null, remainingMs: null, start() {}, stop() {}, canMute: false, muted: false, toggleMute() {} } as never,
      }),
    );
  for (const l of ["fr", "en", "he"] as const) assert.ok(line(l).includes(TEST_CARD_MESSAGES[l].testsDraft.replace(/'/g, "&#x27;")), l);
  const { readFileSync } = await import("node:fs");
  const path = await import("node:path");
  const src = readFileSync(path.resolve(__dirname, "../../components/bricks/voice/ReceptionVoiceModule.tsx"), "utf8");
  // Rendered in voice-module-reception-mount.test.ts (draft line on reception, saved line for an outbound agent).
  assert.match(src, /testUsesDraft: !agentId\b/, "the reception voice tile passes testUsesDraft (no agent)");
  assert.match(src, /createReceptionStartTest\(\{ asUserId: asUserId \?\? undefined, \.\.\.\(agentId \? \{ agentId \} : \{\}\), dirty: voiceDirty \}\)/, "its VOICE dirtiness to the adapter");
  assert.match(src, /\bdirty: agentId \? dirty : voiceDirty\b/, "and to the card");
});

test("reception flip, VOICE-only dirty: a non-voice edit → no profile, no draft line; a voice edit → both; reverted → clean", async () => {
  const saved: ClientVoice = { ...CLIENT_DEFAULT_VOICE, voiceId: "liat", style: "warm", pace: "normal" };
  const line = (dirty: boolean) =>
    renderToStaticMarkup(
      createElement(TestCardView, {
        locale: "fr",
        testUsesDraft: true,
        dirty,
        model: { phase: "idle", lines: [], failure: null, remainingMs: null, start() {}, stop() {}, canMute: false, muted: false, toggleMute() {} } as never,
      }),
    );
  // The tile's path (ReceptionVoiceModule): voiceDirty = receptionVoiceDirty(saved, current) → the adapter's dirty AND the card's dirty.
  const scenario = async (current: ClientVoice) => {
    const voiceDirty = receptionVoiceDirty(saved, current);
    return { voiceDirty, body: await rxBody({ dirty: voiceDirty }), html: line(voiceDirty) };
  };
  // 1. Only a non-voice field changed (hours, persona…: not in the voice): the form is dirty, the voice is not.
  const hoursOnly = await scenario({ ...saved });
  assert.equal(hoursOnly.voiceDirty, false);
  assert.equal(hoursOnly.body, await todayBody({}), "no profile: today's body");
  assert.doesNotMatch(hoursOnly.html, /data-vm-test-honest/, "no draft line (and no « save first » line)");
  // 2. A voice change: profile + the draft line.
  const faster = await scenario({ ...saved, pace: "fast" });
  assert.equal(faster.voiceDirty, true);
  assert.deepEqual(JSON.parse(faster.body), { profile: { voiceId: "liat", style: { speed: 3 } } });
  assert.match(faster.html, /data-vm-test-honest="draft"[^>]*>Vous testez vos réglages actuels, pas encore enregistrés\./);
  assert.doesNotMatch(faster.html, /Sauvegardez pour tester/);
  // 3. Changed, then put back to the saved value: clean again.
  const reverted = await scenario({ ...{ ...saved, pace: "fast" }, pace: "normal" });
  assert.equal(reverted.voiceDirty, false);
  assert.equal(reverted.body, await todayBody({}));
  assert.doesNotMatch(reverted.html, /data-vm-test-honest/);
  // An advanced (developer) key counts too, as in the save's voicePatch.
  assert.equal(receptionVoiceDirty(saved, { ...saved, advanced: { ...saved.advanced, speed: 1.1 } }), true);
});

test("reception 400 invalid_voice_config: the save refuses the same draft AND now SHOWS the field error (Q2) → the sentence + « Enregistrez-les… »", async () => {
  const { readFileSync } = await import("node:fs");
  const path = await import("node:path");
  const { planReceptionDraft } = await import("../../lib/live-test/reception-draft");
  const { planReceptionVoiceV2Write } = await import("../../lib/voice/reception-v2-write");
  const { setVoiceContractFallbackSink } = await import("../../lib/voice/read");
  const { receptionVoiceFieldErrors } = await import("../../components/voice-module-adapters/reception");
  const { fieldErrorPlacement } = await import("../../components/voice-module/field-errors");
  setVoiceContractFallbackSink(() => {});
  const COLUMNS = { voice: "marin", model: "gpt-realtime-2", speed: 1, realtimeProvider: null, voiceProfile: null, noiseReductionLevel: 8 };
  // The same invalid draft through the REAL gates: the token route's dry run and the save (PUT /api/dashboard/config
  // → lib/voice/route-writes.ts inboundVoiceConfigUpdates → the same planReceptionVoiceV2Write).
  const profile = receptionTestProfile({ engineId: null, language: null, voiceId: "no-such-voice-xyz", preset: null, pace: 2, scales: {} });
  const test400 = planReceptionDraft({ profile, storedVoiceConfig: null, storedColumns: COLUMNS, actor: "tenant" });
  const save400 = planReceptionVoiceV2Write({ storedVoiceConfig: null, storedColumns: COLUMNS, v1Patch: { voiceId: "no-such-voice-xyz", pace: "normal" }, actor: "tenant" });
  assert.ok(!test400.ok && !save400.ok);
  assert.equal(test400.status, 400);
  assert.deepEqual(test400.body, save400.body, "the save refuses it too, same { error, fields }");
  assert.equal((save400.body as { error: string }).error, "invalid_voice_config");
  assert.ok(((save400.body as { fields: string[] }).fields ?? []).length > 0, "the save's 400 carries field ids");
  // …and the config form now READS them (Q2): the adapter maps them to neutral ids, handed to the module.
  const ids = receptionVoiceFieldErrors(400, save400.body);
  assert.ok(ids && ids.includes("voiceId"), `the save's 400 → the voice id (${JSON.stringify(ids)})`);
  // On reception's tile the voice cards are on screen: the module places it (no generic sentence needed).
  const placed = fieldErrorPlacement(ids!, {
    capabilities: { engineRow: false, languageRow: false, presets: false, pace: true, fineScales: [], moreSettings: true, developer: false, admin: false, micTest: true },
    value: { engineId: null, language: null, voiceId: "liat", preset: null, pace: 2, scales: {} },
    voices: [{ id: "liat", name: "Liat", gender: "female" }],
  });
  assert.deepEqual(placed, { placed: ["voiceId"], unplaced: [] });
  const form = readFileSync(path.resolve(__dirname, "../../app/[locale]/dashboard/config-form.tsx"), "utf8");
  assert.match(form, /receptionVoiceFieldErrors\(res\.status, data\)/, "the voice save's 400 reads its fields");
  assert.match(form, /fieldErrors=\{voiceFieldErrors\}/, "…and hands them to the module");
  assert.match(form, /data\?\.error === "invalid_voice_config"[\s\S]{0,120}\? t\("errVoiceSave"\)/, "a 400 with no field → errVoiceSave, as before");
  // So VP's addition is TRUE now: the card appends it (fr / en / he).
  assert.equal(TEST_CARD_MESSAGES.fr.errors.invalid_voice_config, "Ces réglages ne peuvent pas être testés ici. Enregistrez-les pour voir ce qui doit être corrigé.");
  assert.equal(TEST_CARD_MESSAGES.en.errors.invalid_voice_config, "These settings can't be tested here. Save them to see what needs fixing.");
  assert.equal(TEST_CARD_MESSAGES.he.errors.invalid_voice_config, "לא ניתן לבדוק כאן את ההגדרות האלה. שמרו אותן כדי לראות מה צריך לתקן.");
  await withGlobalFetch(mockFetch([], 400, test400.body), async () => {
    const { m, html } = mountCard({ locale: "fr", draft: RX_DRAFT, startTest: createReceptionStartTest({ dirty: true }) as RxStart });
    m.result.start();
    await settle();
    const h = html().replace(/&#x27;/g, "'");
    assert.ok(h.includes("Ces réglages ne peuvent pas être testés ici. Enregistrez-les pour voir ce qui doit être corrigé."));
    m.unmount();
  });
});

(async () => {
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
