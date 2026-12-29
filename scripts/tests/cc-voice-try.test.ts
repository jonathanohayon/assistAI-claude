// The call-center demo's capped voice try (lib/cc-voice-try): the two steps,
// the token, the room's end and the call config. Fakes and dummy keys only: no
// network, no database.
// Run with:  npx tsx scripts/tests/cc-voice-try.test.ts
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { mapSession, resolveVoiceProfile } from "tamara-voice/engine";

import { callIdOfRoom } from "../../lib/call-id";
import { bootCcVoiceTry } from "../../lib/cc-voice-try/boot";
import { endRoomIn, endRoomOnce, takeOverRunning, type CcTryCloseDeps, type CcTrySlot } from "../../lib/cc-voice-try/close";
import { ccTryConfigResponse } from "../../lib/cc-voice-try/config";
import { ccTryEventMetadata, isCcTryEvent, isCcTryUnknownEvent } from "../../lib/cc-voice-try/events";
import { ccTryKeys, visitorKey, visitorNetwork, type CcTryConsumeArgs, type CcTryReport } from "../../lib/cc-voice-try/gate";
import { handleCcVoiceTry } from "../../lib/cc-voice-try/handler";
import { mintCcTryToken } from "../../lib/cc-voice-try/mint";
import { readPermit, signPermit } from "../../lib/cc-voice-try/permit";
import { CC_TRY_CLOSE_MS, CC_TRY_CONFIG_MS, CC_TRY_DAILY_LIMIT, CC_TRY_GREETING, CC_TRY_INSTRUCTIONS, CC_TRY_LIMITS, CC_TRY_MAX_MINUTES, CC_TRY_RELEASE_MS, CC_TRY_WORKER_LIMIT_MIN, ccTryAgentId, isCcTryRoom } from "../../lib/cc-voice-try/policy";
import { failedKey, handleCcVoiceTryStart, surelyNotDone } from "../../lib/cc-voice-try/start";
import { ccTryInboundRefusal, ccTryServable } from "../../lib/cc-voice-try/started";
import { DEFAULT_ENGINE_LANGUAGES } from "../../lib/engine-languages";
import { decideRateLimit, refundRateLimitEntry, type RateLimitLedger } from "../../lib/rate-limit-db-core";
import { VOICE_SLUGS } from "../../lib/voice/public";
import { voiceTryKey } from "../../lib/voice-try/handler";
import { signStartPermit } from "../../lib/voice-try/start-permit";

const SECRET = "mock-cc-voice-try-secret-0123456789";
const ENV: Record<string, string> = { CC_VOICE_TRY: "on", CC_VOICE_TRY_SECRET: SECRET, AUTH_SECRET: "mock-auth-secret" };
const CREDS = { url: "wss://mock.invalid", apiKey: "mock_key", apiSecret: "mock_secret_0123456789abcdef0123456789" };
const NOW = 1_800_000_000_000;
const SEC = 1000;
const HOUR = 3600 * SEC;
const DAY = 24 * HOUR;
const BODY = { locale: "fr", voiceId: "liat" };
const IP = "198.51.100.7";
const timeout = () => Object.assign(new Error("mock"), { name: "TimeoutError" });
const refusedByServer = () => Object.assign(new Error("mock"), { status: 401 });

type Headers_ = Record<string, string | null>;
interface World {
  env?: Record<string, string>;
  /** Bucket whose consume throws. */
  broken?: string;
  mint?: () => Promise<never>;
  joined?: () => Promise<boolean>;
  send?: () => Promise<unknown>;
  configured?: boolean;
  /** The running slot cannot be read. */
  unreadable?: boolean;
}

function world(o: World = {}) {
  const ledgers = new Map<string, RateLimitLedger>();
  const clock = { now: NOW };
  const sent: string[] = [];
  const closing: string[] = [];
  const endedAgain: CcTrySlot[] = [];
  const reports: CcTryReport[] = [];
  const consumed: string[] = [];
  let sessions = 0;
  const common = {
    env: o.env ?? ENV,
    now: () => clock.now,
    configured: () => o.configured ?? true,
    report: async (e: CcTryReport) => void reports.push(e),
    consume: async (a: CcTryConsumeArgs) => {
      if (o.broken === a.bucket) throw new Error("mock storage");
      consumed.push(a.bucket);
      const { result, next } = decideRateLimit(ledgers.get(a.bucket) ?? {}, a.accountId, clock.now, a, a);
      ledgers.set(a.bucket, next);
      return result;
    },
    refund: async (a: { bucket: string; accountId: string; at: number }) => {
      ledgers.set(a.bucket, refundRateLimitEntry(ledgers.get(a.bucket) ?? {}, a.accountId, a.at).next);
    },
  };
  const post = (body: unknown, headers: Headers_) => {
    const h: Headers_ = { "x-cc-voice-try-secret": SECRET, "x-cc-visitor-ip": IP, ...headers };
    return new Request("https://core.example.com/api/public/cc-voice-try", {
      method: "POST",
      headers: Object.entries(h).filter((e): e is [string, string] => e[1] !== null),
      body: typeof body === "string" ? body : JSON.stringify(body),
    });
  };
  const read = async (res: Response) => {
    assert.equal(res.headers.get("cache-control"), "no-store");
    const text = await res.text();
    await new Promise((r) => setImmediate(r));
    return { status: res.status, retry: res.headers.get("retry-after"), body: text ? (JSON.parse(text) as Record<string, unknown>) : null };
  };
  const token = async (body: unknown = BODY, headers: Headers_ = {}) =>
    read(
      await handleCcVoiceTry(post(body, headers), {
        ...common,
        mint: async () => (o.mint ? o.mint() : { url: CREDS.url, token: "mock-token", room: `cctry-${String(++sessions).padStart(12, "0")}` }),
        running: async () => {
          if (o.unreadable) throw new Error("mock storage");
          const [slot] = Object.entries(ledgers.get("cc_try_running") ?? {}).filter(([, [at]]) => clock.now - at < CC_TRY_LIMITS.running.windowMs);
          return slot ? { room: slot[0], at: slot[1][0], ageMs: clock.now - slot[1][0] } : null;
        },
        endAgain: (slot) => void endedAgain.push(slot),
      }),
    );
  const start = async (permit: unknown, headers: Headers_ = {}) =>
    read(
      await handleCcVoiceTryStart(post(typeof permit === "string" ? { start: permit } : permit, headers), {
        ...common,
        joined: o.joined ?? (async () => true),
        recorded: async (k) => Object.hasOwn(ledgers.get("cc_try_started") ?? {}, k),
        send: async (room) => {
          sent.push(room);
          return o.send?.();
        },
        closeLater: ({ room }) => void closing.push(room),
      }),
    );
  /** Every count held now (inside its window), by bucket. */
  const windowOf = (b: string) => Object.values(CC_TRY_LIMITS).find((l) => l.bucket === b)!.windowMs;
  const held = () => Object.fromEntries([...ledgers].map(([b, l]) => [b, Object.values(l).flat().filter((t) => clock.now - t < windowOf(b)).length]).filter(([, n]) => n));
  return { token, start, sent, closing, endedAgain, reports, consumed, ledgers, held, clock };
}

const TAKEN = { cc_try_active: 1, cc_try_busy: 1, cc_try_ip: 1, cc_try_global: 1 };
let passed = 0;
async function test(name: string, fn: () => Promise<void> | void) {
  await fn();
  passed++;
  console.log(`  ok - ${name}`);
}

async function main() {
  // ── The first step ─────────────────────────────────────────────────────
  await test("a try → exactly the five fields, the four counts taken in order, no address kept", async () => {
    const w = world();
    const r = await w.token();
    assert.equal(r.status, 200);
    assert.deepEqual(Object.keys(r.body!).sort(), ["maxSeconds", "remaining", "start", "token", "url"]);
    assert.deepEqual([r.body!.maxSeconds, r.body!.remaining, r.body!.url], [60, 1, CREDS.url]);
    assert.deepEqual(w.consumed, ["cc_try_active", "cc_try_busy", "cc_try_ip", "cc_try_global"]);
    assert.deepEqual(w.held(), TAKEN);
    assert.ok(!JSON.stringify([...w.ledgers]).includes(IP));
    assert.ok(!Buffer.from(String(r.body!.start).split(".")[0], "base64url").toString().includes(IP));
  });

  const bothRefuse = async (o: World, headers: Headers_, why: string) => {
    const w = world(o);
    const permit = String((await world().token()).body!.start);
    for (const r of [await w.token(BODY, headers), await w.start(permit, headers)]) assert.deepEqual([r.status, r.body], [404, null], why);
    assert.deepEqual([w.held(), w.sent], [{}, []], why);
    return w;
  };
  await test("the switch: anything but « on » → the empty 404 on both steps; reported only for the holder of the secret", async () => {
    for (const v of ["", "off", "1", "true"]) {
      const w = await bothRefuse({ env: { ...ENV, CC_VOICE_TRY: v } }, {}, `switch ${v}`);
      assert.deepEqual(w.reports[0], { event: "cc_voice_try_off_requested", metadata: {} });
    }
    assert.deepEqual((await bothRefuse({ env: { ...ENV, CC_VOICE_TRY: "" } }, { "x-cc-voice-try-secret": "x" }, "stray")).reports, []);
  });
  await test("the secret: wrong, missing, unset or short → the same empty 404", async () => {
    await bothRefuse({}, { "x-cc-voice-try-secret": `${SECRET}x` }, "wrong");
    await bothRefuse({}, { "x-cc-voice-try-secret": null }, "missing");
    await bothRefuse({ env: { ...ENV, CC_VOICE_TRY_SECRET: "" } }, { "x-cc-voice-try-secret": "" }, "unset");
    const short = "s".repeat(31);
    await bothRefuse({ env: { ...ENV, CC_VOICE_TRY_SECRET: short } }, { "x-cc-voice-try-secret": short }, "short");
  });
  await test("the visitor's address: missing or not an IP → the empty 404; IPv6 is one", async () => {
    for (const ip of [null, "", "unknown", "198.51.100.7, 10.0.0.1", "198.51.100"]) await bothRefuse({}, { "x-cc-visitor-ip": ip }, String(ip));
    assert.equal((await world().token(BODY, { "x-cc-visitor-ip": "2001:db8::1" })).status, 200);
  });
  await test("the body: exactly { locale, voiceId }, our languages, our 13 voices; nothing counted", async () => {
    const w = world();
    for (const bad of [{}, { locale: "fr" }, { ...BODY, x: 1 }, { ...BODY, locale: "he" }, { ...BODY, voiceId: 1 }, [], "no", { ...BODY, voiceId: "x".repeat(1100) }]) {
      assert.deepEqual([(await w.token(bad)).status, (await w.token(bad)).body], [400, { error: "invalid_body" }], JSON.stringify(bad).slice(0, 40));
    }
    for (const voiceId of ["marin", "Liat", "toString", ""]) assert.deepEqual((await w.token({ ...BODY, voiceId })).body, { error: "voice_not_available" }, voiceId);
    assert.deepEqual(w.held(), {});
    assert.equal(VOICE_SLUGS.length, 13);
    for (const voiceId of VOICE_SLUGS) assert.equal((await world().token({ locale: "en", voiceId })).status, 200, voiceId);
  });

  const other = (n: number) => ({ "x-cc-visitor-ip": `203.0.113.${n}` });
  const limitedBy = async (w: ReturnType<typeof world>, headers: Headers_, scope: string, retry: number) => {
    const before = w.held();
    const r = await w.token(BODY, headers);
    assert.deepEqual([r.status, r.body, r.retry], [429, { error: "try_rate_limited", scope }, String(retry)]);
    assert.deepEqual(w.held(), before, `${scope}: the earlier counts are given back`);
    assert.deepEqual(w.reports.at(-1), { event: "cc_voice_try_cap_hit", metadata: { scope } });
  };
  await test("one talk at a time: the visitor's own → active, someone else's → busy; free again after 75 s", async () => {
    const w = world();
    await w.token();
    w.clock.now += 15 * SEC;
    await limitedBy(w, {}, "active", 60);
    await limitedBy(w, other(1), "busy", 60);
    w.clock.now = NOW + 75 * SEC;
    assert.equal((await w.token(BODY, other(1))).status, 200);
  });
  await test("2 per visitor and 24 h, then the daily cap for everyone", async () => {
    const w = world();
    assert.equal((await w.token()).body!.remaining, 1);
    w.clock.now += 100 * SEC;
    assert.equal((await w.token()).body!.remaining, 0);
    w.clock.now += 100 * SEC;
    await limitedBy(w, {}, "visitor", 24 * 3600 - 200);
    for (let i = 0; i < CC_TRY_DAILY_LIMIT - 2; i++) {
      assert.equal((await w.token(BODY, other(i))).status, 200, `try ${i + 3}`);
      w.clock.now += 100 * SEC;
    }
    await limitedBy(w, other(99), "global", 24 * 3600 - CC_TRY_DAILY_LIMIT * 100);
    w.clock.now = NOW + DAY;
    assert.equal((await w.token(BODY, other(99))).status, 200);
  });
  await test("a limiter error at any count, a failed token, a missing setting → 503, everything given back", async () => {
    for (const broken of Object.keys(TAKEN)) {
      const w = world({ broken });
      assert.deepEqual([(await w.token()).status, w.held()], [503, {}], broken);
      assert.deepEqual(w.reports, [{ event: "cc_voice_try_unavailable", metadata: { reason: "limiter" } }]);
    }
    const m = world({ mint: async () => Promise.reject(new Error("mock")) });
    assert.deepEqual([(await m.token()).body, m.held()], [{ error: "unavailable" }, {}]);
    for (const o of [{ configured: false }, { env: { CC_VOICE_TRY: "on", CC_VOICE_TRY_SECRET: SECRET } }]) {
      const w = world(o);
      assert.deepEqual([(await w.token()).status, w.consumed], [503, []]);
    }
  });

  // ── The token ──────────────────────────────────────────────────────────
  await test("the token joins this room only, for 30 s: it hears, and publishes a microphone only; no agent in it, no account", async () => {
    const seen = new Set<string>();
    for (const voice of ["liat", "noam"]) {
      const { token, room, url } = await mintCcTryToken(CREDS, { locale: "en", voice });
      const jwt = JSON.parse(Buffer.from(token.split(".")[1], "base64url").toString()) as Record<string, unknown> & { exp: number; nbf: number };
      assert.equal(url, CREDS.url);
      assert.ok(isCcTryRoom(room) && isCcTryRoom(String(jwt.sub)) && jwt.sub !== room);
      assert.deepEqual(jwt.video, { roomJoin: true, room, canPublish: true, canPublishSources: ["microphone"], canSubscribe: true, canPublishData: false, canUpdateOwnMetadata: false });
      assert.ok(!("roomConfig" in jwt) && !("roomPreset" in jwt));
      assert.equal(jwt.exp - jwt.nbf, 30);
      assert.deepEqual(JSON.parse(String(jwt.metadata)), { source: "outbound_test", agentId: `cc-try:en:${voice}`, userId: "" });
      seen.add(room).add(String(jwt.sub));
    }
    assert.equal(seen.size, 4, "random names");
  });

  // ── The second step ────────────────────────────────────────────────────
  const begun = async (o: World = {}) => {
    const w = world(o);
    const permit = String((await w.token()).body!.start);
    return { w, permit, room: readPermit(ccTryKeys(ENV)!.start, permit, NOW)!.room };
  };
  await test("a start → 204, one agent in the room, its end scheduled; repeats, and 20 at once, send nothing more", async () => {
    const { w, permit, room } = await begun();
    assert.deepEqual(await w.start(permit), { status: 204, retry: null, body: null });
    for (const r of await Promise.all(Array.from({ length: 20 }, () => w.start(permit)))) assert.equal(r.status, 204);
    assert.deepEqual([w.sent, w.closing], [[room], [room]]);
    assert.deepEqual(Object.keys(w.ledgers.get("cc_try_started")!), [room]);
  });
  await test("the visitor not in the room → 409, nothing used up: the same permit works afterwards", async () => {
    let there = false;
    const { w, permit } = await begun({ joined: async () => there });
    assert.deepEqual((await w.start(permit)).body, { error: "not_joined" });
    assert.deepEqual([w.sent, w.closing, w.held()], [[], [], TAKEN]);
    there = true;
    assert.equal((await w.start(permit)).status, 204);
    const down = await begun({ joined: async () => Promise.reject(timeout()) });
    assert.deepEqual([(await down.w.start(down.permit)).status, down.w.sent, down.w.held()], [503, [], TAKEN]);
  });
  await test("the permit: valid 60 s; altered, another key's, the vox try's, malformed → 410, no agent", async () => {
    const { w, permit, room } = await begun();
    const keys = ccTryKeys(ENV)!;
    const content = readPermit(keys.start, permit, NOW)!;
    const [payload, sig] = permit.split(".");
    const forged = Buffer.from(JSON.stringify([room, NOW + DAY, "x", 1, 1, 1, 1])).toString("base64url");
    const elsewhere = ccTryKeys({ ...ENV, AUTH_SECRET: "another" })!;
    const bad = {
      forged: `${forged}.${sig}`,
      unsigned: payload,
      extra: `${permit}.x`,
      empty: "",
      "another secret": signPermit(elsewhere.start, content, NOW),
      "the visitor key": signPermit(keys.visitor, content, NOW),
      "the vox try's": signStartPermit(voiceTryKey(ENV)!, "votry-AbCdEfGh_-12", NOW),
      "another room name": signPermit(keys.start, { ...content, room: "votry-AbCdEfGh_-12" }, NOW),
    };
    for (const [why, p] of Object.entries(bad)) assert.deepEqual([(await w.start(p)).status, (await w.start(p)).body], [410, { error: "expired" }], why);
    w.clock.now = NOW + 60 * SEC;
    assert.equal((await w.start(permit)).status, 410, "at 60 s");
    assert.deepEqual(w.sent, []);
    w.clock.now -= 1;
    assert.equal((await w.start(permit)).status, 204, "presence: the last instant");
    for (const b of [{}, { start: 1 }, { start: permit, room }, []]) assert.equal((await w.start(b)).status, 400);
  });
  await test("the send surely failed → 503, the try given back; it timed out → 503, the try stays spent; a repeat is 503 and sends nothing", async () => {
    for (const [error, held] of [[refusedByServer(), {}], [timeout(), { ...TAKEN, cc_try_running: 1 }]] as const) {
      const { w, permit, room } = await begun({ send: async () => Promise.reject(error) });
      assert.deepEqual((await w.start(permit)).body, { error: "unavailable" });
      assert.deepEqual(w.held(), { ...held, cc_try_started: 2 }, error.message);
      assert.deepEqual(w.reports, [{ event: "cc_voice_try_unavailable", metadata: { reason: "send" } }]);
      assert.equal((await w.start(permit)).status, 503);
      assert.deepEqual([w.sent, w.closing], [[room], [room]]);
      assert.ok(Object.hasOwn(w.ledgers.get("cc_try_started")!, failedKey(room)));
    }
  });
  await test("only a refusal or no connection at all is a sure failure", () => {
    for (const e of [{ status: 401 }, { status: 404 }, { status: 429 }, { cause: { code: "ECONNREFUSED" } }]) assert.ok(surelyNotDone(e), JSON.stringify(e));
    for (const e of [timeout(), { status: 408 }, { status: 409 }, { status: 500 }, { status: 503 }, { cause: { code: "ECONNRESET" } }, null, undefined]) assert.ok(!surelyNotDone(e), JSON.stringify(e));
  });
  await test("the started record cannot be written → 503, no agent", async () => {
    const { w, permit } = await begun({ broken: "cc_try_started" });
    assert.deepEqual([(await w.start(permit)).status, w.sent, w.closing], [503, [], []]);
  });

  await test("one talk at a time: the running slot held → no agent, everything given back; free again → the next one starts", async () => {
    const { w, permit, room } = await begun();
    const slot = { other: [NOW] };
    w.ledgers.set("cc_try_running", slot);
    assert.deepEqual((await w.start(permit)).body, { error: "unavailable" });
    assert.deepEqual([w.sent, w.closing], [[], []]);
    assert.deepEqual(w.held(), { cc_try_running: 1, cc_try_started: 2 });
    assert.deepEqual(w.ledgers.get("cc_try_running"), slot, "the slot of the other talk stays");
    assert.equal((await w.start(permit)).status, 503, "a repeat");
    w.ledgers.set("cc_try_running", {});
    const next = String((await w.token()).body!.start);
    assert.equal((await w.start(next)).status, 204);
    assert.equal(w.sent.length, 1);
    assert.notEqual(w.sent[0], room);
    const down = await begun({ broken: "cc_try_running" });
    assert.deepEqual([(await down.w.start(down.permit)).status, down.w.sent, down.w.held()], [503, [], { cc_try_started: 2 }]);
  });
  await test("no token while the running slot is held: busy, nothing counted; past its time, its room's deletion is tried again", async () => {
    const { w, permit, room } = await begun();
    w.clock.now += 50 * SEC;
    assert.equal((await w.start(permit)).status, 204);
    const at = w.clock.now;
    w.clock.now = NOW + 80 * SEC;
    await limitedBy(w, other(1), "busy", 45 + 8);
    assert.deepEqual(w.endedAgain, []);
    w.clock.now = at + 75 * SEC;
    await limitedBy(w, other(1), "busy", 8);
    assert.deepEqual(w.endedAgain, [{ room, at }]);
    w.clock.now = at + 34 * 60 * SEC;
    await limitedBy(w, other(1), "busy", 8);
    w.clock.now = at + 35 * 60 * SEC;
    assert.equal((await w.token(BODY, other(1))).status, 200);
    const down = world({ unreadable: true });
    assert.deepEqual([(await down.token()).status, down.held()], [503, {}]);
  });
  await test("the slot outlives the longest session of the worker", () => {
    assert.equal(mapSession(resolveVoiceProfile(undefined)).maxDurationMs, CC_TRY_WORKER_LIMIT_MIN * 60 * SEC);
    assert.equal(CC_TRY_LIMITS.running.windowMs, 35 * 60 * SEC);
  });

  // ── The room's end ─────────────────────────────────────────────────────
  const ROOM = "cctry-AbCdEfGh_-12";
  const SLOT = { room: ROOM, at: NOW };
  const ender = (remove: (n: number) => Promise<unknown>, release: (n: number) => Promise<unknown> = async () => undefined) => {
    const timers: { at: number; run: () => void }[] = [];
    const removed: [string, number][] = [];
    const released: [CcTrySlot, number][] = [];
    const count = { failed: 0, unreadable: 0 };
    let now = 0;
    const deps: CcTryCloseDeps & { unreadable(): void } = {
      remove: async (room) => remove(removed.push([room, now])),
      release: async (slot) => release(released.push([slot, now])),
      later: (run, ms) => void timers.push({ at: now + ms, run }),
      failed: () => void count.failed++,
      unreadable: () => void count.unreadable++,
    };
    const run = async (until: number) => {
      for (;;) {
        await new Promise((r) => setImmediate(r));
        timers.sort((a, b) => a.at - b.at);
        if (!timers.length || timers[0].at > until) break;
        const t = timers.shift()!;
        now = t.at;
        t.run();
      }
    };
    return { deps, run, removed, released, count };
  };
  const down = async () => Promise.reject(new Error("mock"));
  await test("a room is deleted at 75 s, not before; its slot released 8 s after; already gone = done", async () => {
    assert.equal(CC_TRY_RELEASE_MS, 8 * SEC);
    const e = ender(async () => undefined);
    endRoomIn(SLOT, CC_TRY_CLOSE_MS, e.deps);
    await e.run(75 * SEC - 1);
    assert.deepEqual(e.removed, []);
    await e.run(83 * SEC - 1);
    assert.deepEqual([e.removed, e.released], [[[ROOM, 75 * SEC]], []]);
    await e.run(DAY);
    assert.deepEqual([e.removed.length, e.released, e.count.failed], [1, [[SLOT, 83 * SEC]], 0]);
    for (const gone of [{ status: 404 }, { code: "not_found" }]) {
      const g = ender(async () => Promise.reject(Object.assign(new Error("mock"), gone)));
      endRoomIn(SLOT, 0, g.deps);
      await g.run(DAY);
      assert.deepEqual([g.removed.length, g.released, g.count.failed], [1, [[SLOT, 8 * SEC]], 0]);
    }
  });
  await test("a deletion that fails is tried 3 times, then reported: the slot stays held; one more try releases it", async () => {
    const e = ender(down);
    endRoomIn(SLOT, 0, e.deps);
    await e.run(DAY);
    assert.deepEqual([e.removed.length, e.released, e.count.failed], [3, [], 1]);
    const once = ender(down);
    void endRoomOnce(SLOT, once.deps);
    await once.run(DAY);
    assert.deepEqual([once.removed.length, once.released], [1, []]);
    const good = ender(async () => undefined);
    void endRoomOnce(SLOT, good.deps);
    await good.run(DAY);
    assert.deepEqual([good.removed.length, good.released.length], [1, 1]);
    const stuck = ender(async () => undefined, (n) => (n === 1 ? down() : Promise.resolve()));
    endRoomIn(SLOT, 0, stuck.deps);
    await stuck.run(DAY);
    assert.deepEqual([stuck.removed.length, stuck.released.length, stuck.count.failed], [2, 2, 0], "a release that fails is tried again");
  });
  await test("a server that starts: the running room at its remaining time, at once when overdue; a read that fails is tried again, 35 min at most", async () => {
    for (const [ageMs, at] of [[20 * SEC, 55 * SEC], [600 * SEC, 0]]) {
      const e = ender(async () => undefined);
      await takeOverRunning(async () => ({ ...SLOT, ageMs }), e.deps);
      await e.run(DAY);
      assert.deepEqual([e.removed, e.released], [[[ROOM, at]], [[SLOT, at + 8 * SEC]]]);
    }
    const none = ender(async () => undefined);
    await takeOverRunning(async () => null, none.deps);
    await none.run(DAY);
    assert.deepEqual(none.removed, []);
    let reads = 0;
    const late = ender(async () => undefined);
    await takeOverRunning(async () => (++reads < 4 ? down() : { ...SLOT, ageMs: 600 * SEC }), late.deps);
    await late.run(DAY);
    assert.deepEqual([reads, late.removed, late.count.unreadable], [4, [[ROOM, 90 * SEC]], 1]);
    reads = 0;
    const never = ender(async () => undefined);
    await takeOverRunning(async () => (reads++, down()), never.deps);
    await never.run(DAY);
    assert.deepEqual([reads, never.count.unreadable], [71, 1]);
  });
  await test("at server start: run whatever the switch says; a failure or a hang never reaches the start", async () => {
    let runs = 0;
    const saved = process.env.CC_VOICE_TRY;
    process.env.CC_VOICE_TRY = "off";
    bootCcVoiceTry(async () => void runs++);
    await new Promise((r) => setImmediate(r));
    if (saved === undefined) delete process.env.CC_VOICE_TRY;
    else process.env.CC_VOICE_TRY = saved;
    assert.equal(runs, 1);
    const error = console.error;
    const logged: unknown[] = [];
    console.error = (...a: unknown[]) => void logged.push(a);
    assert.equal(bootCcVoiceTry(() => (runs++, Promise.reject(new Error("mock")))), undefined);
    assert.equal(bootCcVoiceTry(() => { runs++; throw new Error("mock"); }), undefined);
    assert.equal(bootCcVoiceTry(() => (runs++, new Promise(() => {}))), undefined);
    await new Promise((r) => setImmediate(r));
    console.error = error;
    assert.deepEqual([runs, logged.length], [4, 2]);
    const src = readFileSync(new URL("../../instrumentation.ts", import.meta.url), "utf8");
    assert.ok(src.indexOf("bootCcVoiceTry()") > src.indexOf('NEXT_RUNTIME === "nodejs"'), "inside the Node.js branch");
  });

  // ── The call config ────────────────────────────────────────────────────
  const CALL = callIdOfRoom(ROOM);
  const yes = async (id: string) => id === CALL;
  const broken = async () => Promise.reject(new Error("mock storage"));
  const REFUSED = [404, { error: "unknown_number" }];
  const table = async () => DEFAULT_ENGINE_LANGUAGES;
  const config = async (agentId: string, callId: string | null = CALL, started = yes, env: Record<string, string> = ENV, languages = table) => {
    const res = await ccTryConfigResponse({ headers: new Headers(callId ? { "x-call-id": callId } : {}) }, agentId, started, env, { alert: async () => false, deps: { languages } });
    return [res.status, await res.json()] as [number, Record<string, unknown>];
  };
  await test("the config: our text and first words, the voice asked for, one minute, every tool off, nothing of an account", async () => {
    for (const locale of ["fr", "en"] as const) {
      const [status, c] = await config(ccTryAgentId(locale, "liat"));
      assert.equal(status, 200);
      assert.ok(String(c.instructions).startsWith(`${CC_TRY_INSTRUCTIONS[locale]}\n\n`), "our text, then the language rule");
      assert.equal(c.greetingInstructions, CC_TRY_GREETING[locale]);
      assert.equal(c.primaryLanguage, locale);
      assert.equal(new Intl.DateTimeFormat("en", { timeZone: String(c.timeZone) }).resolvedOptions().timeZone, "Europe/Paris");
      assert.deepEqual(c.features, { calendar: false, crm: false, whatsapp_confirm: false, whatsapp_recap: false });
      // As the worker reads it: the defaults, but one minute.
      const profile = resolveVoiceProfile(c.voiceProfile);
      assert.deepEqual(profile, { ...resolveVoiceProfile(undefined), maxDurationMin: 1 });
      assert.equal(mapSession(profile).maxDurationMs, 60_000);
      assert.deepEqual(Object.keys(c).sort(), [
        "agentName", "features", "greetingFallbackTemplate", "greetingInstructions", "instructions", "maxResponseTokens",
        "model", "noiseReductionLevel", "primaryLanguage", "speed", "timeZone", "updatedAt", "voice", "voiceConfig", "voiceProfile",
      ]);
    }
    const voices = new Set<unknown>();
    for (const slug of VOICE_SLUGS) voices.add((await config(ccTryAgentId("fr", slug)))[1].voice);
    assert.equal(voices.size, 13, "each slug its own voice");
  });
  await test("the config is refused: switch off, another room or none, a language, voice or id not ours, any error", async () => {
    const id = ccTryAgentId("fr", "liat");
    assert.equal((await config(id))[0], 200, "presence");
    assert.deepEqual(await config(id, CALL, yes, { ...ENV, CC_VOICE_TRY: "" }), REFUSED);
    assert.deepEqual(await config(id, "0123456789abcdef"), REFUSED);
    assert.deepEqual(await config(id, null, async () => true), REFUSED);
    assert.deepEqual(await config(id, CALL, broken), REFUSED);
    assert.deepEqual(await config(id, CALL, yes, ENV, broken), REFUSED);
    for (const bad of ["cc-try:", "cc-try:fr", "cc-try:he:liat", "cc-try:fr:marin", "cc-try:fr:toString", "cc-try:fr:liat:x", "cc-try:FR:liat"]) assert.deepEqual(await config(bad), REFUSED, bad);
  });
  await test("the config is served to the running room only, for 10 s from its start; the slot is read last", async () => {
    const id = ccTryAgentId("fr", "liat");
    const at = (ageMs: number | null, slotRoom = ROOM) => (callId: string) => ccTryServable(callId, async () => (ageMs === null ? null : { room: slotRoom, at: NOW, ageMs }));
    for (const age of [0, 9999]) assert.equal((await config(id, CALL, at(age)))[0], 200, String(age));
    for (const age of [10_000, 74 * SEC, 75 * SEC, 34 * 60 * SEC, null]) assert.deepEqual(await config(id, CALL, at(age)), REFUSED, String(age));
    assert.deepEqual(await config(id, CALL, at(0, "cctry-another_room")), REFUSED, "another room holds the slot");
    // Served last, the agent ends by its own limit (+ 5 s for the answer, 2 s between two checks) before the slot's release.
    const ownEnd = CC_TRY_CONFIG_MS + 5 * SEC + mapSession(resolveVoiceProfile({ maxDurationMin: CC_TRY_MAX_MINUTES })).maxDurationMs + 2 * SEC;
    assert.ok(ownEnd + 5 * SEC < CC_TRY_CLOSE_MS + CC_TRY_RELEASE_MS);
    const order: string[] = [];
    await config(id, CALL, async () => (order.push("slot"), true), ENV, async () => (order.push("config"), DEFAULT_ENGINE_LANGUAGES));
    assert.deepEqual(order, ["config", "slot"]);
  });
  await test("the inbound config: no account and no number, for a started room only; an account or a number costs no read", async () => {
    let reads = 0;
    const inbound = async (query: string, callId: string | null, started: (id: string) => Promise<boolean>) => {
      const res = await ccTryInboundRefusal(
        { headers: new Headers(callId ? { "x-call-id": callId } : {}), nextUrl: new URL(`https://core.example.com/api/agent/config?${query}`) },
        (id) => (reads++, started(id)),
      );
      return res && [res.status, await res.json()];
    };
    for (const q of ["", "phone=", "userId="]) assert.deepEqual(await inbound(q, CALL, yes), REFUSED, q);
    for (const [id, s] of [["0123456789abcdef", yes], [null, yes], [CALL, broken]] as const) assert.equal(await inbound("", id, s), null);
    reads = 0;
    for (const q of ["phone=%2B15550100", "userId=00000000-0000-4000-8000-0000000009a1"]) assert.equal(await inbound(q, CALL, async () => true), null);
    assert.equal(reads, 0);
  });

  // ── The events ─────────────────────────────────────────────────────────
  await test("an event of the try: its agent id and no account; only ids and numbers are kept", () => {
    const origin = { kind: "outbound_test", agentId: "cc-try:fr:liat", userId: "" };
    assert.ok(isCcTryEvent({ metadata: { origin } }));
    for (const b of [{}, { metadata: {} }, { metadata: { origin: null } }, { userId: "u", metadata: { origin } }, { metadata: { origin: { ...origin, userId: "u" } } }, { metadata: { origin: { ...origin, agentId: "00000000-0000-4000-8000-0000000009a1" } } }]) {
      assert.ok(!isCcTryEvent(b as never), JSON.stringify(b));
    }
    const words = { callId: CALL, origin, text: "mock words", inputTokens: 5 };
    assert.deepEqual(ccTryEventMetadata("call_ended", words), { originalEvent: "call_ended", callId: CALL });
    assert.deepEqual(ccTryEventMetadata("mock words", { callId: "+15550100" }), { originalEvent: "other" });
    assert.deepEqual(ccTryEventMetadata("openai_usage", { ...words, outputTokens: "7", cachedTokens: 2, durationSeconds: 40, costUsd: -1 }), {
      originalEvent: "openai_usage", callId: CALL, provider: "openai", inputTokens: 5, cachedTokens: 2, durationSeconds: 40,
    });
  });

  await test("a session that could not tell its origin: ours by its call id only; an account, a number, another origin cost no read", async () => {
    let reads = 0;
    const ours = (body: Parameters<typeof isCcTryUnknownEvent>[0], started = yes) => isCcTryUnknownEvent(body, (id) => (reads++, started(id)));
    const metadata = { origin: { kind: "unknown" }, callId: CALL };
    assert.ok(await ours({ metadata }));
    assert.ok(!(await ours({ metadata: { ...metadata, callId: "0123456789abcdef" } })));
    assert.ok(!(await ours({ metadata }, broken)));
    reads = 0;
    for (const b of [{}, { userId: "u", metadata }, { metadata: { ...metadata, toNumber: "+15550100" } }, { metadata: { callId: CALL } }, { metadata: { ...metadata, origin: { kind: "sip" } } }, { metadata: { origin: metadata.origin } }]) assert.ok(!(await ours(b, async () => true)), JSON.stringify(b));
    assert.equal(reads, 0);
  });
  await test("one visitor: an IPv4 address however written, an IPv6 /64", () => {
    for (const [ip, want] of [
      ["198.51.100.7", "198.51.100.7"], ["::ffff:198.51.100.7", "198.51.100.7"], ["::FFFF:c633:6407", "198.51.100.7"], ["0:0:0:0:0:ffff:c633:6407", "198.51.100.7"],
      ["2001:db8:1:2::1", "2001:db8:1:2::/64"], ["2001:DB8:1:2:ffff:ffff:ffff:ffff", "2001:db8:1:2::/64"], ["2001:0db8:0001:0002::", "2001:db8:1:2::/64"],
      ["2001:db8:1:3::1", "2001:db8:1:3::/64"], ["2001:db8::1", "2001:db8:0:0::/64"], ["::1", "0:0:0:0::/64"], ["::", "0:0:0:0::/64"], ["fe80::1%eth0", "fe80:0:0:0::/64"],
    ]) assert.equal(visitorNetwork(ip), want, ip);
    const { visitor } = ccTryKeys(ENV)!;
    assert.equal(visitorKey(visitor, "2001:db8:1:2::1"), visitorKey(visitor, "2001:db8:1:2::2"));
    assert.notEqual(visitorKey(visitor, "2001:db8:1:2::1"), visitorKey(visitor, "2001:db8:1:3::1"));
  });
  await test("the visitor's hash has its own key", () => {
    const keys = ccTryKeys(ENV)!;
    assert.ok(!keys.visitor.equals(keys.start) && !keys.visitor.equals(voiceTryKey(ENV)!) && !keys.start.equals(voiceTryKey(ENV)!));
    assert.notEqual(visitorKey(keys.visitor, IP), visitorKey(keys.visitor, "198.51.100.8"));
  });

  console.log(`cc-voice-try: ${passed} ok`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
