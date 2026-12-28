// The signed-in tests' second step: the route (lib/live-test/start.ts), the
// token's permit, and the dashboard's room step (components/live-test/
// connect-test-room.ts). Provoked states (declared): the room SDK's connect /
// disconnect / microphone calls and the global fetch are fakes; no network.
// Run with:  npx tsx scripts/tests/live-test-start.test.ts
import assert from "node:assert/strict";

import { LocalParticipant, Room, RoomEvent } from "livekit-client";

import { connectTestRoom } from "../../components/live-test/connect-test-room";
import { LiveTestError } from "../../components/live-test/live-test-error";
import { callIdOfRoom } from "../../lib/call-id";
import { mintLiveTestToken, mintReceptionDraftToken, mintVoiceTestToken } from "../../lib/live-test/mint";
import { handleTestStart } from "../../lib/live-test/start";
import { decideRateLimit, type RateLimitLedger } from "../../lib/rate-limit-db-core";
import { voiceTryKey } from "../../lib/voice-try/handler";
import { VOICE_TRY_START_TTL_SEC } from "../../lib/voice-try/policy";
import { signStartPermit, testPermitKey } from "../../lib/voice-try/start-permit";
import { voiceTryConfigRefusal } from "../../lib/voice-try/started";

const USER = "00000000-0000-4000-8000-0000000000a1";
const CONNECTOR = "00000000-0000-4000-8000-0000000000b4";
const CREDS = { url: "wss://mock.invalid", apiKey: "mock_key", apiSecret: "mock_secret_0123456789abcdef0123456789" };
const KEY = testPermitKey(CREDS.apiSecret);

function world(over: { user?: string | null; key?: Buffer | null; sendFails?: boolean; storageFails?: boolean } = {}) {
  let ledger: RateLimitLedger = {};
  let ahead = 0;
  const sent: string[] = [];
  const failures: unknown[] = [];
  const started = async (k: string) => Object.hasOwn(ledger, k);
  const call = async (body: unknown) => {
    const res = await handleTestStart(new Request("http://localhost/api/live-test/start", { method: "POST", body: JSON.stringify(body) }), {
      session: async () => (over.user === undefined ? USER : over.user),
      key: () => (over.key === undefined ? KEY : over.key),
      now: () => Date.now() + ahead,
      consume: async (a) => {
        if (over.storageFails) throw new Error("mock storage");
        const d = decideRateLimit(ledger, a.accountId, Date.now(), a);
        ledger = d.next;
        return d.result;
      },
      started,
      send: async (room) => {
        sent.push(room);
        if (over.sendFails) throw new Error("mock send");
      },
      logFailure: async (userId, reason) => void failures.push([userId, reason]),
    });
    const text = await res.text();
    assert.equal(res.headers.get("cache-control"), "no-store");
    return [res.status, text ? (JSON.parse(text) as { error: string }).error : null];
  };
  return { call, sent, failures, started, advance: (ms: number) => (ahead += ms) };
}

let passed = 0;
async function test(name: string, fn: () => Promise<void> | void) {
  await fn();
  passed++;
  console.log(`  ok - ${name}`);
}

async function main() {
  const mints = {
    "the dashboard test": () => mintLiveTestToken(CREDS, { userId: USER, email: null, testAgentId: null }),
    "an outbound agent": () => mintLiveTestToken(CREDS, { userId: USER, email: null, testAgentId: CONNECTOR }),
    "the reception draft": () => mintReceptionDraftToken(CREDS, { userId: USER, email: null, profile: {}, ttlSec: 60 }),
    "the vox microphone test": () => mintVoiceTestToken(CREDS, { userId: USER, email: null, connectorId: CONNECTOR, profile: {} }),
  };
  for (const [name, mint] of Object.entries(mints)) {
    await test(`${name}: its token only joins; its permit sends one agent to its room, however often it is used`, async () => {
      const t = await mint();
      assert.equal(JSON.parse(Buffer.from(t.token.split(".")[1], "base64url").toString("utf8")).roomConfig, undefined);
      const w = world();
      const all = await Promise.all(Array.from({ length: 20 }, () => w.call({ start: t.start })));
      all.push(await w.call({ start: t.start }));
      assert.ok(all.every(([s]) => s === 204));
      assert.deepEqual(w.sent, [t.roomName]);
      // A session of that room that knows no account is refused; the account's own request is not concerned.
      const config = (query: string, room: string) =>
        voiceTryConfigRefusal({ headers: new Headers({ "x-call-id": callIdOfRoom(room) }), nextUrl: new URL(`http://localhost/api/agent/config?${query}`) }, w.started);
      assert.equal((await config("", t.roomName))?.status, 404);
      assert.equal(await config("", "another-room"), null);
      assert.equal(await config(`userId=${USER}`, t.roomName), null);
    });
  }

  await test("refusals: signed out 401, body 400, no signer 503, a permit expired / altered / of the vox home's try 410; no agent", async () => {
    const t = await mints["the dashboard test"]();
    const cases: [ReturnType<typeof world>, unknown, [number, string]][] = [
      [world({ user: null }), { start: t.start }, [401, "Unauthorized"]],
      [world(), { start: t.start, more: 1 }, [400, "invalid_body"]],
      [world(), { start: 3 }, [400, "invalid_body"]],
      [world({ key: null }), { start: t.start }, [503, "unavailable"]],
      [world(), { start: `${t.start}x` }, [410, "expired"]],
      [world(), { start: signStartPermit(KEY, "votry-AbCdEfGh_-12", Date.now()) }, [410, "expired"]],
      [world(), { start: signStartPermit(voiceTryKey({ AUTH_SECRET: "mock" })!, t.roomName, Date.now()) }, [410, "expired"]],
      [world(), { start: signStartPermit(KEY, "campaign__x__y", Date.now()) }, [410, "expired"]],
    ];
    for (const [w, body, want] of cases) {
      assert.deepEqual(await w.call(body), want);
      assert.equal(w.sent.length, 0);
    }
    const late = world();
    late.advance(VOICE_TRY_START_TTL_SEC * 1000 + 1000);
    assert.deepEqual(await late.call({ start: t.start }), [410, "expired"]);
  });

  await test("the storage or the send fails → 503, one event; a repeat after a failed send is 503 too", async () => {
    const t = await mints["the vox microphone test"]();
    const storage = world({ storageFails: true });
    assert.deepEqual(await storage.call({ start: t.start }), [503, "unavailable"]);
    assert.deepEqual([storage.sent.length, storage.failures], [0, [[USER, "limiter"]]]);
    const send = world({ sendFails: true });
    for (let i = 0; i < 2; i++) assert.deepEqual(await send.call({ start: t.start }), [503, "unavailable"]);
    assert.deepEqual([send.sent.length, send.failures], [1, [[USER, "send"]]]);
  });

  await test("the dashboard's room step: the agent asked for in the room, before the microphone; refused, failed or unanswered → the room left", async () => {
    const order: string[] = [];
    let drop: () => void = () => {};
    const saved = { on: Room.prototype.on, mic: LocalParticipant.prototype.setMicrophoneEnabled, fetch: globalThis.fetch };
    // The SDK sets these two on each room: an accessor on the prototype keeps the fakes in place.
    for (const k of ["connect", "disconnect"]) Object.defineProperty(Room.prototype, k, { configurable: true, get: () => async () => void order.push(k), set() {} });
    Room.prototype.on = function (this: Room, event, listener) {
      if (event === RoomEvent.Disconnected) drop = listener as () => void;
      return saved.on.call(this, event, listener) as Room;
    } as Room["on"];
    LocalParticipant.prototype.setMicrophoneEnabled = async () => (order.push("microphone"), undefined);
    const run = async (start: () => Response) => {
      order.length = 0;
      globalThis.fetch = (async (url: string, init: RequestInit) => {
        if (url === "/api/live-test/token") return Response.json({ url: "wss://mock.invalid", token: "t", roomName: "r", identity: "i", start: "mock-permit" });
        assert.equal(url, "/api/live-test/start");
        assert.deepEqual(JSON.parse(String(init.body)), { start: "mock-permit" });
        order.push("start");
        return start();
      }) as typeof fetch;
      return connectTestRoom({ audioEl: () => null, onTranscript() {}, onDisconnected() {}, onCreated() {} });
    };
    try {
      await run(() => new Response(null, { status: 204 }));
      assert.deepEqual(order, ["connect", "start", "microphone"]);
      const throws = () => {
        throw new Error("mock network");
      };
      const roomLost = () => {
        drop();
        return new Response(null, { status: 204 });
      };
      for (const bad of [() => new Response(null, { status: 503 }), () => new Response(null, { status: 410 }), throws, roomLost]) {
        await assert.rejects(run(bad), (e: unknown) => e instanceof LiveTestError && e.code === "connect_failed");
        assert.deepEqual(order, ["connect", "start", "disconnect"], "the microphone never opens");
      }
    } finally {
      for (const k of ["connect", "disconnect"] as const) delete (Room.prototype as Partial<Room>)[k];
      Room.prototype.on = saved.on;
      LocalParticipant.prototype.setMicrophoneEnabled = saved.mic;
      globalThis.fetch = saved.fetch;
    }
  });

  console.log(`live-test-start: ${passed} ok`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
