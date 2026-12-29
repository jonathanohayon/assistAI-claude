// The demo voice try holds ONE talk at a time: the real two steps, room end and
// take-over (lib/cc-voice-try), on a virtual clock, over random schedules: late
// starts, agents that join up to 40 min late, sends that time out, deletions that fail (some for an hour), agents that run to the
// worker's own limit, storage errors and
// waits, restarts, two servers during a deploy.
// Fakes only: no network, no database, no real time.
// Run with:  npx tsx scripts/tests/cc-voice-try-one-at-a-time.test.ts
import assert from "node:assert/strict";

import { endRoomIn, endRoomOnce, takeOverRunning, type CcTryCloseDeps } from "../../lib/cc-voice-try/close";
import { ccTryConfigResponse } from "../../lib/cc-voice-try/config";
import type { CcTryConsumeArgs } from "../../lib/cc-voice-try/gate";
import { handleCcVoiceTry } from "../../lib/cc-voice-try/handler";
import { CC_TRY_CLOSE_MS, CC_TRY_LIMITS, ccTryAgentId } from "../../lib/cc-voice-try/policy";
import { handleCcVoiceTryStart } from "../../lib/cc-voice-try/start";
import { ccTryInboundRefusal, ccTryServable } from "../../lib/cc-voice-try/started";
import { callIdOfRoom } from "../../lib/call-id";
import { DEFAULT_ENGINE_LANGUAGES } from "../../lib/engine-languages";
import { decideRateLimit, refundRateLimitEntry, type RateLimitLedger } from "../../lib/rate-limit-db-core";

const SCHEDULES = 60;
const SEC = 1000;
const MIN = 60 * SEC;
const T0 = 1_800_000_000_000;
const SECRET = "mock-cc-voice-try-secret-0123456789";
const ENV = { CC_VOICE_TRY: "on", CC_VOICE_TRY_SECRET: SECRET, AUTH_SECRET: "mock-auth-secret" };

/** A seeded generator (mulberry32): a failing schedule is replayed by its number. */
function seeded(seed: number) {
  let s = seed;
  const next = () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
  };
  return { chance: (p: number) => next() < p, between: (a: number, b: number) => a + next() * (b - a) };
}

interface Agent {
  room: string;
  long: boolean;
  from: number;
  until: number;
}
const seen = { talks: 0, lateStarts: 0, unknownSends: 0, lostDeletions: 0, outageDeletions: 0, longAgents: 0, lateAgents: 0, refusedAgents: 0, servedAgents: 0, restarts: 0, together: 0, unreadableBoots: 0, slowStorage: 0, retried: 0 };

async function schedule(seed: number): Promise<Agent[]> {
  const { chance, between } = seeded(seed);
  /** Some schedules are calm, some very bad. */
  const trouble = between(0, 0.5);
  /**
   * mixed: a bit of everything. tight: somebody always waiting for the slot,
   * who starts at once, while every agent ends as late as it may. stalled: late
   * starts, on a storage that often makes them wait.
   */
  const kind = (["mixed", "tight", "stalled"] as const)[seed % 3];
  const tight = kind === "tight";
  const LENGTH = (kind === "mixed" ? 4 : 1) * 60 * MIN;
  /** How long something that ends takes: the longest in a tight schedule. */
  const atMost = (ms: number) => (tight ? ms : between(0, ms));
  /** In half of them, no room can be deleted for a long while. */
  const outage = T0 + between(0, chance(0.5) ? 2 * 60 * MIN : -1);
  const outageEnd = outage < T0 ? T0 : outage + between(30 * MIN, 90 * MIN);
  let now = T0;
  type Server = { alive: boolean };
  const queue: { at: number; server: Server | null; run: () => void }[] = [];
  const later = (server: Server | null, run: () => void, ms: number) => void queue.push({ at: now + ms, server, run });
  /** A request's duration, on this server: never comes back once the server is dead. */
  const wait = (server: Server, ms: number) => new Promise<void>((done) => later(server, done, ms));

  // The shared storage: atomic, sometimes failing before or after it wrote.
  const ledgers = new Map<string, RateLimitLedger>();
  const storage = async <T,>(server: Server, write: () => T): Promise<T> => {
    // Sometimes a long wait for the row, before anything is read or written.
    const slow = chance(kind === "stalled" ? 0.2 : trouble * 0.1);
    if (slow) seen.slowStorage++;
    await wait(server, slow ? between(5 * SEC, 40 * SEC) : between(1, tight ? 5 : 200));
    if (chance(trouble * 0.1)) throw new Error("mock storage: before");
    const out = write();
    if (chance(trouble * 0.1)) throw new Error("mock storage: after");
    return out;
  };

  // The voice server.
  const rooms = new Set<string>();
  const agents: Agent[] = [];
  const timeout = () => Object.assign(new Error("mock"), { name: "TimeoutError" });
  /**
   * The worker: joins the room (created again if it is gone), asks for its
   * config, then opens its model connection, or deletes the room when refused.
   */
  const agentJoins = (room: string, soonMs: number) => {
    const late = chance(0.3);
    if (late) seen.lateAgents++;
    later(null, () => {
      const visitorThere = rooms.has(room) || chance(0.5);
      rooms.add(room);
      later(null, () => void asksConfig(room, visitorThere), visitorThere ? between(0, tight ? 10 : 500) : 1500);
    }, late ? between(0, chance(0.5) ? 90 * SEC : 40 * MIN) : soonMs);
  };
  const asksConfig = async (room: string, visitorThere: boolean) => {
    const headers = new Headers({ "x-call-id": callIdOfRoom(room) });
    const server = servers[Math.floor(between(0, servers.length))];
    const { running } = wired(server);
    // The visitor's data names the demo's agent; without the visitor, the
    // session does not know what it is and asks for the inbound config.
    const refused = visitorThere
      ? (await ccTryConfigResponse({ headers }, ccTryAgentId("fr", "liat"), (id) => ccTryServable(id, running), ENV, { alert: async () => false, deps: { languages: async () => DEFAULT_ENGINE_LANGUAGES } })).status !== 200
      : (await ccTryInboundRefusal({ headers, nextUrl: new URL("https://core.example.com/") }, async (id) => Object.keys(ledgers.get("cc_try_started") ?? {}).some((r) => callIdOfRoom(r) === id))) !== null;
    if (refused) {
      seen.refusedAgents++;
      return void rooms.delete(room);
    }
    seen.servedAgents++;
    // The answer takes up to the worker's limit on the request.
    later(null, () => {
      const long = chance(trouble);
      if (long) seen.longAgents++;
      agents.push({ room, long, from: now, until: now + (long ? 30 * MIN : tight ? 65 * SEC : between(5 * SEC, 65 * SEC)) });
    }, chance(0.2) ? atMost(5 * SEC) : between(0, tight ? 10 : 300));
  };
  const send = async (server: Server, room: string) => {
    if (chance(trouble * 0.3)) {
      await wait(server, 100);
      throw Object.assign(new Error("mock"), { status: 429 });
    }
    if (chance(trouble)) {
      seen.unknownSends++;
      if (chance(0.7)) agentJoins(room, between(0, 10 * SEC));
      await wait(server, 5 * SEC);
      throw timeout();
    }
    agentJoins(room, between(0, tight ? 50 : 3 * SEC));
    await wait(server, between(50, 4000));
  };
  const remove = async (server: Server, room: string) => {
    await wait(server, between(20, 1000));
    const out = now >= outage && now < outageEnd;
    if (out) seen.outageDeletions++;
    if (out || chance(trouble)) {
      seen.lostDeletions++;
      throw timeout();
    }
    if (!rooms.delete(room)) throw Object.assign(new Error("mock"), { status: 404 });
    // An agent past its own limit closes its model connection within 5 s of
    // its room; one that keeps to it may take up to 20 s.
    for (const a of agents) if (a.room === room) a.until = Math.min(a.until, now + atMost(a.long ? 5 * SEC : 20 * SEC));
    if (chance(trouble)) throw timeout();
  };

  // The servers.
  const servers: Server[] = [];
  const wired = (server: Server) => {
    const close: CcTryCloseDeps & { unreadable(): void } = {
      remove: (room) => remove(server, room),
      release: ({ room, at }) => common.refund({ bucket: "cc_try_running", accountId: room, at }),
      later: (run, ms) => later(server, run, ms),
      failed: () => undefined,
      unreadable: () => void seen.unreadableBoots++,
    };
    const common = {
      env: ENV,
      now: () => now,
      configured: () => true,
      report: async () => undefined,
      consume: (a: CcTryConsumeArgs) =>
        storage(server, () => {
          // The caps of the day are not under test here.
          const rule = a.bucket === "cc_try_ip" || a.bucket === "cc_try_global" ? { ...a, perAccount: 1e6, global: 1e6 } : a;
          const { result, next } = decideRateLimit(ledgers.get(a.bucket) ?? {}, a.accountId, now, rule, a);
          ledgers.set(a.bucket, next);
          return result;
        }),
      refund: (a: { bucket: string; accountId: string; at: number }) =>
        storage(server, () => void ledgers.set(a.bucket, refundRateLimitEntry(ledgers.get(a.bucket) ?? {}, a.accountId, a.at).next)),
    };
    const running = () =>
      storage(server, () => {
        for (const [room, [at]] of Object.entries(ledgers.get("cc_try_running") ?? {})) if (now - at < CC_TRY_LIMITS.running.windowMs) return { room, at, ageMs: now - at };
        return null;
      });
    return { close, common, running };
  };
  const boot = () => {
    const server = { alive: true };
    servers.push(server);
    const { close, running } = wired(server);
    void takeOverRunning(running, close);
  };
  const stop = (server: Server) => {
    server.alive = false;
    servers.splice(servers.indexOf(server), 1);
  };
  const request = (body: unknown, visitor: number) =>
    new Request("https://core.example.com/", {
      method: "POST",
      headers: { "x-cc-voice-try-secret": SECRET, "x-cc-visitor-ip": `203.0.${visitor >> 8}.${visitor & 255}` },
      body: JSON.stringify(body),
    });

  let names = 0;
  const visit = async (visitor: number) => {
    const first = servers[Math.floor(between(0, servers.length))];
    const a = wired(first);
    const res = await handleCcVoiceTry(request({ locale: "fr", voiceId: "liat" }, visitor), {
      ...a.common,
      running: a.running,
      endAgain: (slot) => (seen.retried++, void endRoomOnce(slot, a.close)),
      mint: async () => ({ url: "wss://mock.invalid", token: "mock", room: `cctry-${String(++names).padStart(12, "0")}` }),
    });
    if (res.status !== 200) return;
    const { start } = (await res.json()) as { start: string };
    const delay = tight ? between(0, 100) : kind === "mixed" && chance(0.5) ? between(0, 5 * SEC) : between(40 * SEC, 59 * SEC);
    if (delay > 5 * SEC) seen.lateStarts++;
    const again = () => {
      const server = servers[Math.floor(between(0, servers.length))];
      const b = wired(server);
      void handleCcVoiceTryStart(request({ start }, visitor), {
        ...b.common,
        joined: async (room) => (rooms.add(room), true),
        recorded: (key) => storage(server, () => Object.hasOwn(ledgers.get("cc_try_started") ?? {}, key)),
        send: (room) => send(server, room),
        closeLater: (slot) => endRoomIn(slot, CC_TRY_CLOSE_MS, b.close),
      });
    };
    later(null, again, delay);
    if (chance(0.3)) later(null, again, delay + between(0, 2 * SEC));
  };

  boot();
  // Visitors, often several within a second.
  let visitor = 0;
  for (let t = 0; t < LENGTH; t += between(0, kind !== "mixed" ? 4 * SEC : chance(0.5) ? 2 * SEC : 3 * MIN)) later(null, () => void visit(++visitor), t);
  // A crash and a restart; or a deploy: the new server beside the old one, then alone.
  for (let t = between(0, 20 * MIN); t < LENGTH; t += between(1 * MIN, 60 * MIN)) {
    later(null, () => {
      const old = servers[0];
      seen.restarts++;
      if (chance(0.5)) return stop(old), boot();
      seen.together++;
      boot();
      later(null, () => stop(old), between(0, 60 * SEC));
    }, t);
  }

  while (queue.length) {
    let i = 0;
    for (let k = 1; k < queue.length; k++) if (queue[k].at < queue[i].at) i = k;
    const [next] = queue.splice(i, 1);
    if (next.at > T0 + LENGTH) break;
    now = next.at;
    if (next.server && !next.server.alive) continue;
    next.run();
    for (let k = 0; k < 3; k++) await new Promise((r) => setImmediate(r));
  }
  return agents;
}

async function main() {
  const wanted = process.argv[2] ? [Number(process.argv[2])] : Array.from({ length: SCHEDULES }, (_, i) => i + 1);
  // A long outage may leave a schedule without a talk; not many of them.
  let silent = 0;
  for (const seed of wanted) {
    const agents = (await schedule(seed)).sort((a, b) => a.from - b.from);
    seen.talks += agents.length;
    if (agents.length === 0) silent++;
    let end = 0;
    for (const a of agents) {
      assert.ok(a.from >= end, `schedule ${seed}: two agents at once, for ${Math.round((end - a.from) / SEC)} s`);
      end = Math.max(end, a.until);
    }
  }
  assert.ok(silent <= wanted.length / 20, `${silent} schedules where nobody could talk`);
  if (wanted.length === SCHEDULES) for (const [what, n] of Object.entries(seen)) assert.ok(n > 10, `the schedules exercise ${what} (${n})`);
  console.log(`cc-voice-try-one-at-a-time: ${wanted.length} schedules, never two at once, ${silent} without a talk ${JSON.stringify(seen)}`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
