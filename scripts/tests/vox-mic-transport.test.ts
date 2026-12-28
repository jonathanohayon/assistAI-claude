// B4: the LIVE transport of « Tester au micro » (components/vox/mic-transport.ts
// createLiveMicTransport + components/vox/mic-room-core.ts joinMicRoom), with a
// fake fetch, a fake browser prompt and a FAKE room SDK (a spy):
//   1. the request: POST /api/vox/mic-session with EXACTLY { connectorId,
//      profile }; each answer of #581's contract → its failure kind (409
//      connector_off, 429 + Retry-After, anything else = a plain failed start;
//      no server text kept); a malformed 200 is a failed start;
//   2. the prompt: asked, then released at once; NotAllowedError → refused,
//      NotFoundError → no microphone;
//   3. the room: it calls ONLY room.connect, localParticipant.
//      setMicrophoneEnabled(true), room.on (the subscribe handlers) and
//      room.disconnect; the agent's audio plays; the meter reads the LOCAL
//      track; stop / a drop release everything; a failed connect disconnects;
//   4. no data publishing of any kind in the mic's files (a source scan);
//   5. mutants: a data call on the room, an extra Room method, a raw server
//      text in an error: each caught.
// Mock data only; no room, no network.
// Run with:  npx tsx scripts/tests/vox-mic-transport.test.ts
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";

import { TEST_START_PATH } from "../../components/live-test/ask-agent";

import { joinMicRoom, MIC_LEVEL_MS, type MicRemoteTrack, type MicRoomEnv, type MicRoomLike, type MicRoomSdk } from "../../components/vox/mic-room-core";
import {
  createLiveMicTransport,
  MIC_SESSION_PATH,
  micFailureKind,
  MicTransportError,
  type LiveMicDeps,
  type MicListeners,
  type MicSession,
  type MicSessionToken,
} from "../../components/vox/mic-transport";

const ROOT = path.resolve(__dirname, "..", "..");
const CONNECTOR = "00000000-0000-4000-8000-0000000000b4";
const TOKEN: MicSessionToken = { url: "wss://room.example.test", token: "mock-token", roomName: "mock-room", identity: "mock-identity", maxSeconds: 120 };
const GRANT = { ...TOKEN, start: "mock-permit" };

async function main() {
  // ── 1. The request and the answers ────────────────────────────────────────
  type Call = { url: string; init: RequestInit };
  const started: Call[] = []; // the second step's requests
  let startStatus = 204;
  const fetchOf = (status: number, body: unknown, headers: Record<string, string> = {}, calls: Call[] = []): typeof fetch =>
    (async (url: string, init: RequestInit) => {
      if (url === TEST_START_PATH) return started.push({ url, init }), new Response(null, { status: startStatus });
      calls.push({ url, init });
      return new Response(typeof body === "string" ? body : JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });
    }) as unknown as typeof fetch;
  const joined: MicSessionToken[] = [];
  let left = 0;
  const okJoin = async (t: MicSessionToken): Promise<MicSession> => (joined.push(t), { stop: () => void left++ });
  const depsOf = (f: typeof fetch, over: Partial<LiveMicDeps> = {}): LiveMicDeps => ({
    fetch: f,
    getUserMedia: async () => ({ getTracks: () => [] }) as unknown as MediaStream,
    loadRoom: async () => okJoin,
    ...over,
  });
  const LISTEN: MicListeners = { level() {}, dropped() {} };
  const failureOf = async (p: Promise<unknown>) => {
    try {
      await p;
    } catch (e) {
      assert.ok(e instanceof MicTransportError, "a MicTransportError");
      assert.ok(!/SECRET-BODY|stack|Error:/i.test(e.message), "no server text in the error");
      return { kind: e.kind, retry: e.retryAfterMinutes };
    }
    assert.fail("expected a failure");
  };
  {
    const calls: Call[] = [];
    const profile = { style: { speed: 4 } };
    const s = await createLiveMicTransport(CONNECTOR, depsOf(fetchOf(200, GRANT, {}, calls))).connect(profile, LISTEN);
    assert.ok(typeof s.stop === "function");
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, MIC_SESSION_PATH);
    assert.equal(MIC_SESSION_PATH, "/api/vox/mic-session");
    assert.equal(calls[0].init.method, "POST");
    assert.deepEqual(JSON.parse(String(calls[0].init.body)), { connectorId: CONNECTOR, profile }, "EXACTLY { connectorId, profile }");
    assert.deepEqual(joined.pop(), TOKEN, "the room gets url + token");
    // The second step: once, in the room, with the permit only.
    assert.deepEqual(started.map((c) => [c.init.method, JSON.parse(String(c.init.body))]), [["POST", { start: "mock-permit" }]]);
    for (const status of [200, 401, 410, 503]) {
      startStatus = status;
      const before = left;
      assert.deepEqual(await failureOf(createLiveMicTransport(CONNECTOR, depsOf(fetchOf(200, GRANT))).connect({}, LISTEN)), { kind: "start_failed", retry: null }, `second step ${status}`);
      assert.equal(left, before + 1, `second step ${status}: the room is left`);
      joined.pop();
    }
    startStatus = 204;
    const lostJoin = async (_t: MicSessionToken, l: MicListeners): Promise<MicSession> => (l.dropped(), { stop: () => void left++ });
    assert.deepEqual(await failureOf(createLiveMicTransport(CONNECTOR, depsOf(fetchOf(200, GRANT), { loadRoom: async () => lostJoin })).connect({}, LISTEN)), { kind: "start_failed", retry: null }, "the room lost meanwhile");
  }
  const CASES: [string, number, unknown, Record<string, string>, { kind: string; retry: number | null }][] = [
    ["409 connector_off", 409, { error: "connector_off" }, {}, { kind: "connector_off", retry: null }],
    ["403 trial_ended", 403, { error: "trial_ended" }, {}, { kind: "trial_ended", retry: null }],
    ["403 trial_not_started", 403, { error: "trial_not_started" }, {}, { kind: "trial_not_started", retry: null }],
    ["403 subscription_expired", 403, { error: "subscription_expired" }, {}, { kind: "subscription_expired", retry: null }],
    ["403 another code", 403, { error: "email_unverified" }, {}, { kind: "start_failed", retry: null }],
    ["500 naming an account code (the status must agree)", 500, { error: "trial_ended" }, {}, { kind: "start_failed", retry: null }],
    ["409 not_testable", 409, { error: "not_testable" }, {}, { kind: "start_failed", retry: null }],
    ["429 agent + Retry-After 1200 s", 429, { error: "rate_limited", scope: "agent" }, { "Retry-After": "1200" }, { kind: "limited", retry: 20 }],
    ["429 account, no Retry-After", 429, { error: "rate_limited", scope: "account" }, {}, { kind: "limited", retry: null }],
    ["400 invalid_profile", 400, { error: "invalid_profile" }, {}, { kind: "start_failed", retry: null }],
    ["400 invalid_body", 400, { error: "invalid_body" }, {}, { kind: "start_failed", retry: null }],
    ["401", 401, { error: "Unauthorized" }, {}, { kind: "start_failed", retry: null }],
    ["404 (switch off)", 404, { error: "not_found" }, {}, { kind: "start_failed", retry: null }],
    ["500 not_configured", 500, { error: "not_configured" }, {}, { kind: "start_failed", retry: null }],
    ["503 unavailable", 503, { error: "unavailable" }, {}, { kind: "start_failed", retry: null }],
    ["502 HTML body", 502, "<html>SECRET-BODY gateway</html>", {}, { kind: "start_failed", retry: null }],
    ["200 without a permit", 200, TOKEN, {}, { kind: "start_failed", retry: null }],
    ["200 malformed", 200, { url: "", token: 3 }, {}, { kind: "start_failed", retry: null }],
  ];
  for (const [label, status, body, headers, want] of CASES) {
    const before = joined.length;
    assert.deepEqual(await failureOf(createLiveMicTransport(CONNECTOR, depsOf(fetchOf(status, body, headers))).connect({}, LISTEN)), want, label);
    assert.equal(joined.length, before, `${label}: no room`);
  }
  const netDown = (async () => {
    throw new TypeError("SECRET-BODY network");
  }) as unknown as typeof fetch;
  assert.deepEqual(await failureOf(createLiveMicTransport(CONNECTOR, depsOf(netDown)).connect({}, LISTEN)), { kind: "start_failed", retry: null }, "network");
  const loadFails = depsOf(fetchOf(200, GRANT), { loadRoom: async () => Promise.reject(new Error("SECRET-BODY chunk")) });
  assert.deepEqual(await failureOf(createLiveMicTransport(CONNECTOR, loadFails).connect({}, LISTEN)), { kind: "start_failed", retry: null }, "the room code fails to load");
  const joinFails = depsOf(fetchOf(200, GRANT), { loadRoom: async () => async () => Promise.reject(new Error("SECRET-BODY could not establish pc connection")) });
  assert.deepEqual(await failureOf(createLiveMicTransport(CONNECTOR, joinFails).connect({}, LISTEN)), { kind: "start_failed", retry: null }, "the room refuses");
  // Mutant: an error that kept the server's text is caught by the check.
  await assert.rejects(failureOf(Promise.reject(Object.assign(new MicTransportError("start_failed"), { message: "SECRET-BODY" }))), /no server text/);
  console.log("✓ request: { connectorId, profile } exactly; #581's answers → connector_off / limited (Retry-After) / a plain failed start; no server text");

  // ── 2. The prompt ─────────────────────────────────────────────────────────
  {
    let stopped = 0;
    const asked: MediaStreamConstraints[] = [];
    const t = createLiveMicTransport(CONNECTOR, depsOf(fetchOf(200, GRANT), { getUserMedia: async (c) => (asked.push(c), { getTracks: () => [{ stop: () => stopped++ }] }) as unknown as MediaStream }));
    await t.askMicrophone();
    assert.deepEqual(asked, [{ audio: true }], "audio only");
    assert.equal(stopped, 1, "the prompt's stream is released at once");
    const deny = (name: string) => createLiveMicTransport(CONNECTOR, depsOf(fetchOf(200, GRANT), { getUserMedia: async () => Promise.reject(Object.assign(new Error("SECRET-BODY"), { name })) }));
    for (const [name, kind] of [["NotAllowedError", "refused"], ["SecurityError", "refused"], ["NotFoundError", "no_microphone"], ["OverconstrainedError", "no_microphone"]] as const) {
      const e = await deny(name).askMicrophone().then(() => null, (x: unknown) => x);
      assert.equal(micFailureKind(e, "permission").kind, kind, name);
    }
  }
  console.log("✓ prompt: audio only, released at once; NotAllowedError → refused, NotFoundError → no microphone");

  // ── 3. The room, through a spy ────────────────────────────────────────────
  type Spy = { calls: string[]; handlers: Map<string, (...a: unknown[]) => void>; room: MicRoomLike | null; options: unknown[] };
  const ALLOWED_CALLS = new Set(["on", "connect", "localParticipant.setMicrophoneEnabled", "disconnect"]);
  const offendingCalls = (calls: string[]) => calls.filter((c) => !ALLOWED_CALLS.has(c.split("(")[0]));
  function fakeSdk(spy: Spy, over: { connect?: () => Promise<void>; micTrack?: boolean } = {}): MicRoomSdk {
    const record = <T extends object>(target: T, prefix: string): T =>
      new Proxy(target, {
        get(t, k) {
          const v = (t as Record<string | symbol, unknown>)[k];
          if (typeof v === "function") return (...a: unknown[]) => (spy.calls.push(`${prefix}${String(k)}(${a.filter((x) => typeof x !== "function").map((x) => JSON.stringify(x)).join(",")})`), (v as (...x: unknown[]) => unknown).apply(t, a));
          if (v && typeof v === "object") return record(v as object, `${prefix}${String(k)}.`);
          return v;
        },
      });
    class FakeRoom {
      localParticipant = {
        setMicrophoneEnabled: async () => (over.micTrack === false ? undefined : { track: { mediaStreamTrack: { id: "local-mic" } as unknown as MediaStreamTrack } }),
      };
      constructor(options?: object) {
        spy.options.push(options);
        const proxied = record(this, "");
        spy.room = proxied as unknown as MicRoomLike;
        return proxied;
      }
      on(event: string, fn: (...a: unknown[]) => void) {
        spy.handlers.set(event, fn);
        return this;
      }
      async connect() {
        if (over.connect) await over.connect();
      }
      async disconnect() {}
    }
    return { Room: FakeRoom as unknown as MicRoomSdk["Room"], RoomEvent: { TrackSubscribed: "trackSubscribed", Disconnected: "disconnected" }, Track: { Kind: { Audio: "audio" } } };
  }
  function fakeEnv() {
    const timers = new Map<number, () => void>();
    let n = 0;
    const meters: { track: MediaStreamTrack; stopped: boolean }[] = [];
    let value = 0.42;
    const env: MicRoomEnv = {
      meter: (track) => {
        const m = { track, stopped: false };
        meters.push(m);
        return { level: () => value, stop: () => void (m.stopped = true) };
      },
      setInterval: (fn, ms) => (assert.equal(ms, MIC_LEVEL_MS), timers.set(++n, fn), n),
      clearInterval: (id) => void timers.delete(id as number),
    };
    return { env, timers, meters, setLevel: (v: number) => void (value = v) };
  }
  const track = (kind: string) => {
    const t = { kind, attached: 0, detached: 0, played: 0 } as MicRemoteTrack & { attached: number; detached: number; played: number };
    t.attach = () => (t.attached++, { play: async () => void t.played++ } as unknown as HTMLMediaElement);
    t.detach = () => void t.detached++;
    return t;
  };
  {
    const spy: Spy = { calls: [], handlers: new Map(), room: null, options: [] };
    const levels: number[] = [];
    let drops = 0;
    const fx = fakeEnv();
    const session = await joinMicRoom(fakeSdk(spy), TOKEN, { level: (v) => levels.push(v), dropped: () => drops++ }, fx.env);
    assert.deepEqual(spy.calls, ['on("trackSubscribed")', 'on("disconnected")', `connect("${TOKEN.url}","${TOKEN.token}")`, "localParticipant.setMicrophoneEnabled(true)"], "connect with url + token, the microphone ONLY");
    assert.deepEqual(offendingCalls(spy.calls), []);
    assert.deepEqual(spy.options, [{ audioCaptureDefaults: { autoGainControl: true, echoCancellation: true, noiseSuppression: true } }]);
    // The level meter: the LOCAL microphone track, read every MIC_LEVEL_MS.
    assert.equal(fx.meters.length, 1);
    assert.equal((fx.meters[0].track as unknown as { id: string }).id, "local-mic");
    [...fx.timers.values()][0]();
    fx.setLevel(0.9);
    [...fx.timers.values()][0]();
    assert.deepEqual(levels, [0.42, 0.9]);
    // The agent's audio plays; a video track is ignored.
    const audio = track("audio");
    const video = track("video");
    spy.handlers.get("trackSubscribed")!(audio);
    spy.handlers.get("trackSubscribed")!(video);
    await new Promise((r) => setTimeout(r, 0));
    assert.deepEqual([audio.attached, audio.played, video.attached], [1, 1, 0], "the agent's audio is attached and played");
    // stop(): disconnect once, everything released; the SDK's own Disconnected after it is not a drop.
    session.stop();
    session.stop();
    assert.equal(spy.calls.filter((c) => c.startsWith("disconnect")).length, 1, "disconnect once");
    assert.ok(fx.meters[0].stopped && fx.timers.size === 0 && audio.detached === 1, "meter, poll and audio released");
    spy.handlers.get("disconnected")!();
    assert.equal(drops, 0, "a disconnect we asked for is not a drop");
    assert.deepEqual(offendingCalls(spy.calls), [], "only the four allowed calls");
  }
  {
    // A drop the user did not ask for: reported once, everything released.
    const spy: Spy = { calls: [], handlers: new Map(), room: null, options: [] };
    let drops = 0;
    const fx = fakeEnv();
    await joinMicRoom(fakeSdk(spy), TOKEN, { level() {}, dropped: () => drops++ }, fx.env);
    spy.handlers.get("disconnected")!();
    spy.handlers.get("disconnected")!();
    assert.equal(drops, 1);
    assert.ok(fx.meters[0].stopped && fx.timers.size === 0);
  }
  {
    // A failed connect: the room is disconnected, the error goes up (the transport words it).
    const spy: Spy = { calls: [], handlers: new Map(), room: null, options: [] };
    const fx = fakeEnv();
    await assert.rejects(joinMicRoom(fakeSdk(spy, { connect: async () => Promise.reject(new Error("mock connect failure")) }), TOKEN, { level() {}, dropped() {} }, fx.env));
    assert.ok(spy.calls.some((c) => c.startsWith("disconnect")), "disconnected after a failed connect");
    assert.equal(fx.meters.length, 0, "no meter");
    assert.deepEqual(offendingCalls(spy.calls), []);
  }
  {
    // No local track (a browser quirk): live without a meter, never a crash.
    const spy: Spy = { calls: [], handlers: new Map(), room: null, options: [] };
    const fx = fakeEnv();
    const s = await joinMicRoom(fakeSdk(spy, { micTrack: false }), TOKEN, { level() {}, dropped() {} }, fx.env);
    assert.equal(fx.meters.length, 0);
    s.stop();
  }
  // Mutants: a data call or any other Room method is an offender.
  assert.deepEqual(offendingCalls(['localParticipant.publishData("x")', 'localParticipant.setMetadata("x")', "registerRpcMethod()", "localParticipant.setMicrophoneEnabled(true)"]), ['localParticipant.publishData("x")', 'localParticipant.setMetadata("x")', "registerRpcMethod()"], "mutant: data / metadata / RPC calls are caught");
  console.log("✓ room: only connect, setMicrophoneEnabled(true), the subscribe handlers and disconnect; audio plays; the meter reads the local track; stop / drop / failed connect release");

  // ── 4. No data publishing of any kind in the mic's files ──────────────────
  const MIC_FILES = [
    // (components/vox/MicTest.tsx, the old view, is deleted: the voice module's mic card replaced it.)
    "components/vox/use-mic-test.ts",
    "components/vox/mic-transport.ts",
    "components/vox/mic-transport-mock.ts",
    "components/vox/mic-room.ts",
    "components/vox/mic-room-core.ts",
    "components/voice-module-adapters/vox-test.ts",
  ];
  const DATA_API = /publishData|sendText|streamText|performRpc|registerRpcMethod|setMetadata|setAttributes|lk\.chat/g;
  const strip = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`])\/\/.*$/gm, "$1");
  const hits = MIC_FILES.flatMap((f) => [...strip(readFileSync(path.join(ROOT, f), "utf8")).matchAll(DATA_API)].map((m) => `${f}: ${m[0]}`));
  assert.deepEqual(hits, [], "no data publishing in the mic's files");
  assert.equal([..."room.localParticipant.publishData(x); await room.localParticipant.sendText('hi', { topic: 'lk.chat' })".matchAll(DATA_API)].length, 3, "mutant: the scan sees publishData, sendText and lk.chat");
  console.log("✓ no publishData / sendText / streamText / performRpc / registerRpcMethod / setMetadata / setAttributes / lk.chat in the mic's files");
}

main().then(
  () => console.log("ALL VOX MIC TRANSPORT TESTS PASSED"),
  (e) => {
    console.error(e);
    process.exit(1);
  },
);
