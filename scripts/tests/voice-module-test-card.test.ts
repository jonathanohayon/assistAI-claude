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

import { connectTestRoom } from "../../components/live-test/connect-test-room";
import { createReceptionStartTest, type ReceptionTestDeps } from "../../components/voice-module-adapters/reception-test";
import { createVoxStartTest } from "../../components/voice-module-adapters/vox-test";
import { createLiveMicTransport, type LiveMicDeps } from "../../components/vox/mic-transport";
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
  const got = [...h.matchAll(/data-vm-line="(agent|caller)"[^>]*><span[^>]*>([^<]*)</g)].map((x) => `${x[1]}:${x[2]}`);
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

test("state: aria-live polite on the state line; ended from the session goes back to « Prêt »", async () => {
  const s = fakeSession(null);
  const { m, html } = mountCard({ locale: "fr", startTest: async () => s });
  assert.match(html(), /role="status" aria-live="polite"[^>]*>.*Prêt/);
  m.result.start();
  await settle();
  assert.match(html(), /aria-live="polite"[^>]*>.*En ligne — parlez/);
  s.state("ended");
  await settle();
  assert.equal(m.result.phase, "ended");
  assert.match(html(), /aria-live="polite"[^>]*>.*Prêt/);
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
  assert.ok(h.includes("מחובר — דברו"));
  assert.match(h, /dir="rtl" lang="he"[^>]*>שלום, כאן תמרה</);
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

const TOKEN = { url: "wss://rooms.example.com", token: "tok-example", roomName: "room-example", identity: "id-example" };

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

test("reception adapter: setMuted toggles the room's local microphone (as LiveTestPanelLK); vox has no setMuted", async () => {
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
  const vox = await createVoxStartTest({ connectorId: "conn-example", profile: {} }, voxDeps([], 200, { ...TOKEN, maxSeconds: 120 }, { stops: 0 }))();
  assert.equal(vox.setMuted, undefined, "vox: no mute (its transport has none)");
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

test("vox adapter: maxSeconds 120 → limitMs 120000; absent → null; no lines; stop + drop states", async () => {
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
