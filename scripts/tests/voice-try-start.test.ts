// The voice try's second step (lib/voice-try/start.ts) and the call config's
// check (lib/voice-try/started.ts). Fakes only: no network, no database.
// Run with:  npx tsx scripts/tests/voice-try-start.test.ts
import assert from "node:assert/strict";

import { callIdOfRoom } from "../../lib/call-id";
import { decideRateLimit, type RateLimitLedger } from "../../lib/rate-limit-db-core";
import { voiceTryKey, type VoiceTryConsumeArgs, type VoiceTryEvent } from "../../lib/voice-try/handler";
import { TRY_ACCOUNT_ID } from "../../lib/voice-try/ids";
import { VOICE_TRY_BUCKETS, VOICE_TRY_SEND_TIMEOUT_SEC, VOICE_TRY_START_TTL_SEC, VOICE_TRY_START_WAIT_MS, VOICE_TRY_STARTED_KEEP_MS } from "../../lib/voice-try/policy";
import { handleVoiceTryStart } from "../../lib/voice-try/start";
import { readStartPermit, signStartPermit } from "../../lib/voice-try/start-permit";
import { voiceTryConfigRefusal } from "../../lib/voice-try/started";

const ENV = {
  SITE_HOSTS: "reception=aitamara.example.com;leads=leads.aitamara.example.com;vox=vox.aitamara.example.com",
  SITE_PROXY_SECRET: "vt-mock-proxy-secret",
  AUTH_SECRET: "vt-mock-auth-secret",
  VOICE_TRY: "on",
};
const KEY = voiceTryKey(ENV)!;
const ROOM = "votry-AbCdEfGh_-12";
const NOW = 1_800_000_000_000;
const permit = signStartPermit(KEY, ROOM, NOW);

function request(body: unknown, headers: Record<string, string | null> = {}): Request {
  const h: Record<string, string | null> = {
    host: "aitamara.example.com",
    origin: "https://vox.aitamara.example.com",
    "content-type": "application/json",
    "x-tamara-site-host": "vox.aitamara.example.com",
    "x-tamara-site-proxy-secret": ENV.SITE_PROXY_SECRET,
    "x-tamara-client-ip": "198.51.100.7",
    ...headers,
  };
  const kept = Object.fromEntries(Object.entries(h).filter((e): e is [string, string] => e[1] !== null));
  return new Request("https://aitamara.example.com/api/public/voice-try/start", { method: "POST", headers: kept, body: typeof body === "string" ? body : JSON.stringify(body) });
}

function world(over: { env?: Record<string, string>; send?: () => Promise<unknown>; consumeFails?: boolean } = {}) {
  let ledger: RateLimitLedger = {};
  let now = NOW;
  const sent: string[] = [];
  const reports: VoiceTryEvent[] = [];
  const buckets = new Set<string>();
  const call = async (body: unknown = { start: permit }, headers?: Record<string, string | null>) => {
    const res = await handleVoiceTryStart(request(body, headers), {
      env: over.env ?? ENV,
      now: () => now,
      consume: async (a: VoiceTryConsumeArgs) => {
        if (over.consumeFails) throw new Error("mock storage");
        buckets.add(a.bucket);
        const d = decideRateLimit(ledger, a.accountId, now, a);
        ledger = d.next;
        return d.result;
      },
      started: async (k) => Object.hasOwn(ledger, k),
      send: async (room) => {
        sent.push(room);
        return over.send?.();
      },
      report: async (e) => void reports.push(e),
    });
    const text = await res.text();
    await new Promise((r) => setImmediate(r));
    assert.equal(res.headers.get("cache-control"), "no-store");
    return { status: res.status, body: text ? (JSON.parse(text) as unknown) : null };
  };
  return { call, sent, reports, buckets, advance: (ms: number) => (now += ms), get ledger() { return ledger; } };
}

let passed = 0;
async function test(name: string, fn: () => Promise<void> | void) {
  await fn();
  passed++;
  console.log(`  ok - ${name}`);
}

async function main() {
  await test("a permit → 204 and one agent, in the room it names; the record holds a hash, not the room", async () => {
    const w = world();
    assert.deepEqual(await w.call(), { status: 204, body: null });
    assert.deepEqual(w.sent, [ROOM]);
    assert.deepEqual(Object.keys(w.ledger), [callIdOfRoom(ROOM)]);
    assert.deepEqual([...w.buckets], [VOICE_TRY_BUCKETS.started]);
  });

  await test("a repeat, or 20 at once → every answer 204, still one agent", async () => {
    const w = world();
    const all = await Promise.all(Array.from({ length: 20 }, () => w.call()));
    all.push(await w.call());
    assert.ok(all.every((r) => r.status === 204));
    assert.equal(w.sent.length, 1);
  });

  await test("the send fails → 503, reported; a repeat is 503 too and sends nothing", async () => {
    const w = world({ send: async () => Promise.reject(new Error("mock")) });
    assert.deepEqual(await w.call(), { status: 503, body: { error: "unavailable" } });
    assert.deepEqual(w.reports, [{ event: "voice_try_unavailable", metadata: { reason: "send" } }]);
    assert.equal((await w.call()).status, 503);
    assert.equal(w.sent.length, 1);
  });

  await test("the storage fails → 503, no agent", async () => {
    const w = world({ consumeFails: true });
    assert.equal((await w.call()).status, 503);
    assert.equal(w.sent.length, 0);
    assert.deepEqual(w.reports, [{ event: "voice_try_unavailable", metadata: { reason: "limiter" } }]);
  });

  await test("the permit: valid until its expiry; altered in any part, another key's, or malformed → 410; no agent", async () => {
    const late = world();
    late.advance(VOICE_TRY_START_TTL_SEC * 1000 - 1);
    assert.equal((await late.call()).status, 204, "presence: the last instant");
    const [room, exp, sig] = permit.split(".");
    const other = signStartPermit(voiceTryKey({ ...ENV, AUTH_SECRET: "another" })!, ROOM, NOW);
    for (const bad of [`votry-AbCdEfGh_-13.${exp}.${sig}`, `${room}.${Number(exp) + 60}.${sig}`, `${room}.${exp}.${sig.slice(0, -2)}xx`, `${room}.${exp}`, `${permit}.x`, "", other]) {
      const w = world();
      assert.deepEqual(await w.call({ start: bad }), { status: 410, body: { error: "expired" } }, bad);
      assert.equal(w.sent.length, 0);
    }
    const w = world();
    w.advance(VOICE_TRY_START_TTL_SEC * 1000);
    assert.equal((await w.call()).status, 410);
    assert.equal(readStartPermit(KEY, signStartPermit(KEY, "livetest-x", NOW), NOW), null, "a try room only");
  });

  await test("the record outlives the permit; the page waits longer than the server", () => {
    assert.ok(VOICE_TRY_STARTED_KEEP_MS > VOICE_TRY_START_TTL_SEC * 1000 * 2);
    assert.ok(VOICE_TRY_START_WAIT_MS > VOICE_TRY_SEND_TIMEOUT_SEC * 1000);
  });

  await test("the body is { start } exactly", async () => {
    for (const bad of [{}, { start: 1 }, { start: permit, room: "x" }, { locale: "fr" }, [], "no", "x".repeat(2000)]) {
      const w = world();
      assert.equal((await w.call(bad)).status, 400, JSON.stringify(bad).slice(0, 40));
      assert.equal(w.sent.length, 0);
    }
  });

  await test("the first step's gates: switch off, not relayed, another site, no visitor address → 404; another Origin or none → 403", async () => {
    const cases: [number, Record<string, string | null>, Record<string, string>?][] = [
      [404, {}, { ...ENV, VOICE_TRY: "off" }],
      [404, { "x-tamara-site-proxy-secret": null }],
      [404, { "x-tamara-site-proxy-secret": "wrong" }],
      [404, { "x-tamara-site-host": "leads.aitamara.example.com" }],
      [404, { "x-tamara-client-ip": null }],
      [403, { origin: null }],
      [403, { origin: "https://aitamara.example.com" }],
    ];
    for (const [status, headers, env] of cases) {
      const w = world(env ? { env } : {});
      assert.equal((await w.call(undefined, headers)).status, status, JSON.stringify(headers));
      assert.equal(w.sent.length, 0);
    }
  });

  // ── The call config ────────────────────────────────────────────────────
  const CALL = callIdOfRoom(ROOM);
  const config = async (query: string, callId: string | null, started: (k: string) => Promise<boolean>) => {
    let reads = 0;
    const res = await voiceTryConfigRefusal(
      { headers: new Headers(callId ? { "x-call-id": callId } : {}), nextUrl: new URL(`https://aitamara.example.com/api/agent/config?${query}`) },
      (k) => (reads++, started(k)),
    );
    return { reads, answer: res ? [res.status, await res.json()] : null };
  };
  const yes = async (k: string) => k === CALL;
  const broken = async () => Promise.reject(new Error("mock storage"));
  const REFUSED = [404, { error: "unknown_number" }];

  await test("callIdOfRoom = the worker's own id for a room (a fixed vector)", () => {
    assert.equal(callIdOfRoom("votry-AbCdEfGh_-12"), "27e37c3845a4fd00");
  });

  await test("the try account: served for a started room, twice too; refused for another room, no id, or a storage failure", async () => {
    const q = `userId=${TRY_ACCOUNT_ID}`;
    for (let i = 0; i < 2; i++) assert.equal((await config(q, CALL, yes)).answer, null);
    assert.deepEqual((await config(q, "0123456789abcdef", yes)).answer, REFUSED);
    assert.deepEqual((await config(q, null, yes)).answer, REFUSED);
    assert.deepEqual((await config(q, CALL, broken)).answer, REFUSED);
  });

  await test("no account and no number: refused for a started room only; any other id, none, or a storage failure → not concerned", async () => {
    assert.deepEqual((await config("", CALL, yes)).answer, REFUSED);
    assert.deepEqual((await config("phone=", CALL, yes)).answer, REFUSED);
    for (const [id, s] of [["0123456789abcdef", yes], [null, yes], [CALL, broken]] as const) assert.equal((await config("", id, s)).answer, null);
  });

  await test("a phone call, a signed-in test, reception: not concerned, and not one read", async () => {
    for (const q of ["phone=%2B15550100", "phone=%2B15550100&caller=%2B15550101", "userId=00000000-0000-4000-8000-0000000009a1", "userId=00000000-0000-4000-8000-0000000009a1&voiceTest=e30"]) {
      for (const s of [yes, broken, async () => true]) assert.deepEqual(await config(q, CALL, s), { reads: 0, answer: null }, q);
    }
  });

  console.log(`voice-try-start: ${passed} ok`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
