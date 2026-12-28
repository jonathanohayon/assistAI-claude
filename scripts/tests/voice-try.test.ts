// POST /api/public/voice-try (issue #669, lib/voice-try/handler.ts): the vox
// home's capped real-voice try for a signed-out visitor. Every I/O is
// injected: the limiter is the REAL decision (lib/rate-limit-db-core.ts) over
// in-memory ledgers with a controlled clock, the try account's ensure and the
// reports are fakes, tokens are signed and verified with DUMMY keys (never
// real ones). No DB, no network. Mock data only (documentation IP ranges,
// example.com hosts).
// Run with:  npx tsx scripts/tests/voice-try.test.ts

import assert from "node:assert/strict";
import { createHmac, hkdfSync } from "node:crypto";

import { TokenVerifier } from "livekit-server-sdk";
import { DEFAULT_VOICE_V2 } from "tamara-voice";
import { PgDialect } from "drizzle-orm/pg-core";

import { credentialsAuthorize, type CredentialsAuthorizeDeps } from "../../lib/auth/credentials-authorize";
import { mintVoiceTryToken } from "../../lib/live-test/mint";
import { voiceTestVoiceSafely, type VoiceTestCallDeps } from "../../lib/live-test/voice-test-call";
import { testVoiceEdit } from "../../lib/live-test/voice-test-profile";
import { decideRateLimit, refundRateLimitEntry, type RateLimitLedger } from "../../lib/rate-limit-db-core";
import { SAMPLE_AGENT_URL } from "../../lib/sample-agent";
import { users } from "../../lib/db/schema";
import { effectiveCallLanguage } from "../../lib/voice/engine";
import {
  TRY_ACCOUNT_EMAIL,
  TRY_ACCOUNT_PASSWORD_HASH,
  tryConnectorMatches,
  tryUserMatches,
  type EnsureTryAccountResult,
} from "../../lib/voice-try/account";
import {
  handleVoiceTry,
  voiceTryDailyCap,
  voiceTryEnabled,
  voiceTryKey,
  voiceTryLimits,
  voiceTryVisitorKey,
  type VoiceTryConsumeArgs,
  type VoiceTryDeps,
  type VoiceTryEvent,
} from "../../lib/voice-try/handler";
import { isTryAccount, TRY_ACCOUNT_ID, TRY_CONNECTOR_ID } from "../../lib/voice-try/ids";
import {
  VOICE_TRY_ACTIVE_MARGIN_SECONDS,
  VOICE_TRY_BUCKETS,
  VOICE_TRY_DAILY_CAP_DEFAULT,
  VOICE_TRY_IP_HASH_MAX_HOURS,
  VOICE_TRY_JOIN_MARGIN_SECONDS,
  VOICE_TRY_MAX_SECONDS,
  VOICE_TRY_PLACE_SECONDS,
  VOICE_TRY_PLACES,
  VOICE_TRY_START_TTL_SEC,
  VOICE_TRY_TOKEN_TTL_SEC,
  VOICE_TRY_VISITOR_LIMIT,
  VOICE_TRY_VISITOR_WINDOW_HOURS,
} from "../../lib/voice-try/policy";
import { notTryAccount } from "../../lib/voice-try/predicate";
import { voiceTryConnectorVoice } from "../../lib/voice-try/seed";
import { pruneLedger, runVoiceTryCleanup, VOICE_TRY_HISTORY_HOUR_UTC, VOICE_TRY_PURGE_BATCH } from "../../lib/voice-try/purge";

for (const k of Object.keys(process.env)) assert.ok(!k.startsWith("LIVEKIT"), "run without any signer env");

const HOSTS = "reception=aitamara.example.com,www.aitamara.example.com;leads=leads.aitamara.example.com;vox=vox.aitamara.example.com";
const PROXY_SECRET = "vt-mock-proxy-secret";
const AUTH_SECRET = "vt-mock-auth-secret";
const ENV = { SITE_HOSTS: HOSTS, SITE_PROXY_SECRET: PROXY_SECRET, AUTH_SECRET, VOICE_TRY: "on" };
const VOX_ORIGIN = "https://vox.aitamara.example.com";
const IP_A = "198.51.100.7"; // documentation range: mock visitors
const IP_B = "198.51.100.8";
const UA = "MockBrowser/1.0 (example)";
const DUMMY = { url: "wss://mock.invalid", apiKey: "mock_key", apiSecret: "mock_secret_0123456789abcdef0123456789" };
const verify = (jwt: string) => new TokenVerifier(DUMMY.apiKey, DUMMY.apiSecret).verify(jwt);

function relayed(
  body: unknown,
  opts: { origin?: string | null; site?: string; secret?: string | null; clientIp?: string | null; extra?: Record<string, string>; url?: string } = {},
): Request {
  const headers: Record<string, string> = { host: "aitamara.example.com", "content-type": "application/json", "user-agent": UA };
  const secret = opts.secret === undefined ? PROXY_SECRET : opts.secret;
  if (opts.site !== undefined || secret !== null) headers["x-tamara-site-host"] = opts.site ?? "vox.aitamara.example.com";
  if (secret !== null) headers["x-tamara-site-proxy-secret"] = secret;
  const ip = opts.clientIp === undefined ? IP_A : opts.clientIp;
  if (ip !== null) headers["x-tamara-client-ip"] = ip;
  const origin = opts.origin === undefined ? VOX_ORIGIN : opts.origin;
  if (origin !== null) headers.origin = origin;
  Object.assign(headers, opts.extra ?? {});
  return new Request(opts.url ?? "https://aitamara.example.com/api/public/voice-try", {
    method: "POST",
    headers,
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

function world(over: { env?: Record<string, string | undefined>; consume?: VoiceTryDeps["consume"]; ensure?: () => Promise<EnsureTryAccountResult>; configured?: boolean; mint?: VoiceTryDeps["mint"] } = {}) {
  const ledgers: Record<string, RateLimitLedger> = {};
  let clock = 1_800_000_000_000;
  const consumed: VoiceTryConsumeArgs[] = [];
  const minted: { locale: string }[] = [];
  const reports: VoiceTryEvent[] = [];
  let ensured = 0;
  const refunds: { bucket: string; accountId: string; at: number }[] = [];
  // Same decision and refund as lib/rate-limit-db.ts, in memory, one ledger per bucket.
  const consume = async (a: VoiceTryConsumeArgs) => {
    consumed.push(a);
    const d = decideRateLimit(ledgers[a.bucket] ?? {}, a.accountId, clock, a, { withCount: a.withCount, withAt: a.withAt });
    ledgers[a.bucket] = d.next;
    return d.result;
  };
  const refund = async (r: { bucket: string; accountId: string; at: number }) => {
    refunds.push(r);
    const d = refundRateLimitEntry(ledgers[r.bucket] ?? {}, r.accountId, r.at);
    ledgers[r.bucket] = d.next;
    return d.refunded;
  };
  /** How many entries a bucket holds now (every account). */
  const count = (bucket: string) => Object.values(ledgers[bucket] ?? {}).reduce((n, l) => n + l.length, 0);
  const deps: VoiceTryDeps = {
    env: over.env ?? ENV,
    consume: over.consume ?? consume,
    refund,
    ensureAccount: async () => {
      ensured++;
      return over.ensure ? over.ensure() : { ok: true };
    },
    configured: () => over.configured ?? true,
    mint: over.mint ?? (async (input) => {
      minted.push(input);
      return mintVoiceTryToken(DUMMY, input);
    }),
    report: async (e) => {
      reports.push(e);
    },
  };
  const call = async (req: Request) => {
    const res = await handleVoiceTry(req, deps);
    const text = await res.text();
    // Let fire-and-forget reports land.
    await new Promise((r) => setImmediate(r));
    return { status: res.status, text, json: text ? (JSON.parse(text) as Record<string, unknown>) : null, headers: res.headers };
  };
  return { call, consumed, minted, reports, ledgers, refunds, count, get ensured() { return ensured; }, advance: (ms: number) => (clock += ms) };
}

let passed = 0;
async function test(name: string, fn: () => Promise<void> | void) {
  await fn();
  passed++;
  console.log(`  ok - ${name}`);
}

const HOUR = 3_600_000;
const ACTIVE_MS = (VOICE_TRY_MAX_SECONDS + VOICE_TRY_ACTIVE_MARGIN_SECONDS) * 1000;

async function main() {
  // ── The policy constants, tied to what the handler and the mint read ─────
  await test("policy: 60 s, 24 h window, 2 per visitor, cap default 30, hash bound 48 h; the limits READ them", () => {
    assert.equal(VOICE_TRY_MAX_SECONDS, 60);
    assert.equal(VOICE_TRY_VISITOR_WINDOW_HOURS, 24);
    assert.equal(VOICE_TRY_IP_HASH_MAX_HOURS, 48);
    assert.equal(VOICE_TRY_IP_HASH_MAX_HOURS, VOICE_TRY_VISITOR_WINDOW_HOURS * 2, "the window + one daily purge period");
    assert.equal(VOICE_TRY_TOKEN_TTL_SEC, VOICE_TRY_MAX_SECONDS + VOICE_TRY_JOIN_MARGIN_SECONDS);
    const l = voiceTryLimits({});
    assert.equal(l.visitor.windowMs, VOICE_TRY_VISITOR_WINDOW_HOURS * HOUR);
    assert.equal(l.global.windowMs, VOICE_TRY_VISITOR_WINDOW_HOURS * HOUR);
    assert.equal(l.visitor.perAccount, VOICE_TRY_VISITOR_LIMIT);
    assert.equal(l.visitor.bucket, "voice_try_ip");
    assert.equal(l.global.bucket, "voice_try_global");
    assert.equal(l.active.windowMs, ACTIVE_MS);
    assert.equal(l.active.perAccount, 1);
    assert.equal(l.global.perAccount, VOICE_TRY_DAILY_CAP_DEFAULT);
    assert.equal(VOICE_TRY_DAILY_CAP_DEFAULT, 30);
  });

  await test("VOICE_TRY_DAILY_CAP: a positive integer up to 1000, anything else = 30", () => {
    assert.equal(voiceTryDailyCap({ VOICE_TRY_DAILY_CAP: "5" }), 5);
    assert.equal(voiceTryDailyCap({ VOICE_TRY_DAILY_CAP: " 1000 " }), 1000);
    for (const bad of [undefined, "", "0", "-3", "2.5", "abc", "1001", "1e3"]) assert.equal(voiceTryDailyCap({ VOICE_TRY_DAILY_CAP: bad }), 30, String(bad));
  });

  await test("the switch: VOICE_TRY=on (any case) only", () => {
    assert.equal(voiceTryEnabled({ VOICE_TRY: "ON" }), true);
    for (const v of [undefined, "", "off", "1", "true"]) assert.equal(voiceTryEnabled({ VOICE_TRY: v }), false);
  });

  // ── The gates ───────────────────────────────────────────────────────────
  await test("presence control: the full happy path answers 200 with a token", async () => {
    const w = world();
    const r = await w.call(relayed({ locale: "fr" }));
    assert.equal(r.status, 200, r.text);
    assert.deepEqual(Object.keys(r.json!).sort(), ["identity", "maxSeconds", "remaining", "roomName", "start", "token", "url"]);
    assert.equal(r.json!.maxSeconds, VOICE_TRY_MAX_SECONDS);
    assert.equal(r.json!.remaining, 1);
    assert.equal(r.headers.get("cache-control"), "no-store");
    assert.equal(w.ensured, 1);
  });

  await test("switch off → 404 empty, nothing counted; a relayed vox request is reported once (voice_try_off_requested), a stray one is not", async () => {
    const w = world({ env: { ...ENV, VOICE_TRY: "off" } });
    const r = await w.call(relayed({ locale: "fr" }));
    assert.equal(r.status, 404);
    assert.equal(r.text, "");
    assert.equal(w.consumed.length, 0);
    assert.deepEqual(w.reports, [{ event: "voice_try_off_requested", metadata: {} }]);
    const stray = await w.call(relayed({ locale: "fr" }, { secret: null, site: undefined }));
    assert.equal(stray.status, 404);
    assert.equal(w.reports.length, 1, "a non-relayed request is not reported");
  });

  await test("not via the relay → 404 (a direct vox Host, a wrong relay secret, another site)", async () => {
    const w = world();
    const direct = new Request("https://vox.aitamara.example.com/api/public/voice-try", {
      method: "POST",
      headers: { host: "vox.aitamara.example.com", origin: VOX_ORIGIN, "x-tamara-client-ip": IP_A, "x-real-ip": IP_A },
      body: JSON.stringify({ locale: "fr" }),
    });
    assert.equal((await w.call(direct)).status, 404);
    assert.equal((await w.call(relayed({ locale: "fr" }, { secret: "wrong" }))).status, 404);
    for (const site of ["aitamara.example.com", "leads.aitamara.example.com"]) {
      assert.equal((await w.call(relayed({ locale: "fr" }, { site }))).status, 404, site);
    }
    assert.equal(w.consumed.length, 0);
    assert.equal(w.minted.length, 0);
  });

  await test("Origin missing / not the vox origin exactly → 403 empty", async () => {
    const w = world();
    for (const origin of [null, "https://aitamara.example.com", "https://vox.aitamara.example.com.evil.example", "http://vox.aitamara.example.com", "null"]) {
      const r = await w.call(relayed({ locale: "fr" }, { origin }));
      assert.equal(r.status, 403, String(origin));
      assert.equal(r.text, "");
    }
    assert.equal(w.consumed.length, 0);
  });

  await test("no AUTH_SECRET or no relayed client IP → 404, nothing counted", async () => {
    const w = world({ env: { ...ENV, AUTH_SECRET: undefined } });
    assert.equal((await w.call(relayed({ locale: "fr" }))).status, 404);
    const w2 = world();
    assert.equal((await w2.call(relayed({ locale: "fr" }, { clientIp: null, extra: { "x-real-ip": IP_A, "x-forwarded-for": IP_A } }))).status, 404);
    assert.equal(w.consumed.length + w2.consumed.length, 0);
  });

  await test("the body: { locale: fr | en } exactly; anything else 400 invalid_body (he, {}, extra keys, not JSON)", async () => {
    const w = world();
    const bad: unknown[] = [{}, { locale: "he" }, { locale: "FR" }, { locale: "fr", url: "https://agent.example.com" }, { locale: 1 }, [], "nope", "", { profile: {} }];
    for (const b of bad) {
      const r = await w.call(relayed(b));
      assert.equal(r.status, 400, JSON.stringify(b));
      assert.deepEqual(r.json, { error: "invalid_body" });
    }
    const big = await w.call(relayed(JSON.stringify({ locale: "fr", pad: "x".repeat(2000) })));
    assert.equal(big.status, 400);
    assert.equal(w.consumed.length, 0, "a refused body is never counted");
    assert.equal((await w.call(relayed({ locale: "en" }))).status, 200, "presence: en passes");
  });

  // ── The caps, each both ways ────────────────────────────────────────────
  await test("per visitor: 2 per 24 h → the 3rd is 429 visitor with remaining 0 + Retry-After; another visitor still passes; after 24 h it passes again", async () => {
    const w = world();
    const r1 = await w.call(relayed({ locale: "fr" }));
    assert.equal(r1.status, 200);
    assert.equal(r1.json!.remaining, 1);
    w.advance(ACTIVE_MS);
    const r2 = await w.call(relayed({ locale: "fr" }));
    assert.equal(r2.status, 200);
    assert.equal(r2.json!.remaining, 0);
    w.advance(ACTIVE_MS);
    const r3 = await w.call(relayed({ locale: "fr" }));
    assert.equal(r3.status, 429);
    assert.deepEqual(r3.json, { error: "try_rate_limited", scope: "visitor", remaining: 0 });
    assert.ok(Number(r3.headers.get("retry-after")) > 0);
    assert.equal(w.minted.length, 2);
    // Presence control: another visitor is not limited by A's count.
    assert.equal((await w.call(relayed({ locale: "fr" }, { clientIp: IP_B }))).status, 200);
    w.advance(24 * HOUR);
    assert.equal((await w.call(relayed({ locale: "fr" }))).status, 200, "the window rolled");
    assert.ok(w.reports.some((e) => e.event === "voice_try_cap_hit" && e.metadata.scope === "visitor"));
  });

  await test("1 active per visitor: a second try within maxSeconds + 15 s → 429 active; at 75 s it passes", async () => {
    const w = world();
    assert.equal((await w.call(relayed({ locale: "fr" }))).status, 200);
    w.advance(ACTIVE_MS - 1000);
    const busy = await w.call(relayed({ locale: "fr" }));
    assert.equal(busy.status, 429);
    assert.deepEqual(busy.json, { error: "try_rate_limited", scope: "active" });
    assert.ok(Number(busy.headers.get("retry-after")) >= 1);
    // The refused "active" try used none of the visitor's 2.
    w.advance(1000);
    const again = await w.call(relayed({ locale: "fr" }));
    assert.equal(again.status, 200);
    assert.equal(again.json!.remaining, 0, "the 2nd try, not the 3rd");
  });

  await test("global: VOICE_TRY_DAILY_CAP=2 → the 3rd visitor is 429 global; presence control: the default (30) lets it through", async () => {
    const env = { ...ENV, VOICE_TRY_DAILY_CAP: "2" };
    const w = world({ env });
    assert.equal((await w.call(relayed({ locale: "fr" }, { clientIp: "198.51.100.1" }))).status, 200);
    assert.equal((await w.call(relayed({ locale: "fr" }, { clientIp: "198.51.100.2" }))).status, 200);
    const third = await w.call(relayed({ locale: "fr" }, { clientIp: "198.51.100.3" }));
    assert.equal(third.status, 429);
    assert.deepEqual(third.json, { error: "try_rate_limited", scope: "global" });
    assert.ok(Number(third.headers.get("retry-after")) > 0);
    assert.ok(w.reports.some((e) => e.event === "voice_try_cap_hit" && e.metadata.scope === "global"));
    const d = world();
    for (const ip of ["198.51.100.1", "198.51.100.2", "198.51.100.3"]) {
      assert.equal((await d.call(relayed({ locale: "fr" }, { clientIp: ip }))).status, 200, ip);
      d.advance(VOICE_TRY_PLACE_SECONDS * 1000);
    }
  });

  await test("places: 2 tries at once, all visitors together → the 3rd is 429 global, spends nothing and gets its 2 tries once a place frees itself", async () => {
    assert.equal(VOICE_TRY_PLACES, 2);
    assert.equal(VOICE_TRY_PLACE_SECONDS, VOICE_TRY_START_TTL_SEC + VOICE_TRY_MAX_SECONDS + VOICE_TRY_ACTIVE_MARGIN_SECONDS, "covers the latest start and the whole session");
    const w = world();
    const go = (n: number) => w.call(relayed({ locale: "fr" }, { clientIp: `198.51.100.${n}` }));
    assert.equal((await go(1)).status, 200);
    w.advance(10_000);
    assert.equal((await go(2)).status, 200);
    const before = structuredClone(w.ledgers);
    const full = await go(3);
    assert.deepEqual([full.status, full.json], [429, { error: "try_rate_limited", scope: "global" }]);
    assert.equal(full.headers.get("retry-after"), String(VOICE_TRY_PLACE_SECONDS - 10), "when the first place frees");
    assert.deepEqual(w.ledgers, before, "nothing spent: the visitor's, the day's and the places' counts are as before");
    assert.equal(w.minted.length, 2);
    assert.deepEqual(w.reports, [{ event: "voice_try_cap_hit", metadata: { scope: "places" } }]);
    w.advance((VOICE_TRY_PLACE_SECONDS - 10) * 1000 - 1);
    assert.equal((await go(3)).status, 429, "still held just before");
    w.advance(1);
    const ok = await go(3);
    assert.deepEqual([ok.status, ok.json!.remaining], [200, 1], "its first try, not its second");
    assert.equal((await go(4)).status, 429, "one place freed, one taken: full again");
  });

  await test("places: a failure after the place was taken gives it back; the visitor's own limits answer first", async () => {
    const w = world({ mint: async () => { throw new Error("mock mint"); } });
    for (let i = 0; i < 3; i++) assert.equal((await w.call(relayed({ locale: "fr" }))).status, 503);
    assert.equal(w.count(VOICE_TRY_BUCKETS.places), 0);
    const v = world();
    for (const ip of [IP_A, IP_B]) assert.equal((await v.call(relayed({ locale: "fr" }, { clientIp: ip }))).status, 200);
    assert.equal((await v.call(relayed({ locale: "fr" }))).json!.scope, "active", "a visitor whose own try runs reads that sentence");
  });

  await test("the caps are consumed in order global → active → visitor → places, keyed by the HMAC of the relayed IP (never the raw IP)", async () => {
    const w = world();
    await w.call(relayed({ locale: "fr" }));
    assert.deepEqual(w.consumed.map((c) => c.bucket), [VOICE_TRY_BUCKETS.global, VOICE_TRY_BUCKETS.active, VOICE_TRY_BUCKETS.visitor, VOICE_TRY_BUCKETS.places]);
    const expected = createHmac("sha256", Buffer.from(hkdfSync("sha256", AUTH_SECRET, Buffer.alloc(0), "tamara-voice-try-v1", 32)))
      .update(`ip:${IP_A}`, "utf8")
      .digest("base64url");
    assert.equal(voiceTryVisitorKey(voiceTryKey(ENV)!, IP_A), expected);
    assert.equal(w.consumed[0].accountId, "all");
    assert.equal(w.consumed[1].accountId, expected);
    assert.equal(w.consumed[2].accountId, expected);
    assert.equal(w.consumed[3].accountId, "all", "no visitor in the places");
    assert.ok(!JSON.stringify(w.ledgers).includes(IP_A), "the raw IP is stored nowhere");
  });

  // ── Fail closed ─────────────────────────────────────────────────────────
  await test("FAIL CLOSED: a limiter throw at any step → 503 unavailable, no token; presence control: no throw → 200", async () => {
    for (const failing of [VOICE_TRY_BUCKETS.active, VOICE_TRY_BUCKETS.visitor, VOICE_TRY_BUCKETS.places, VOICE_TRY_BUCKETS.global]) {
      const base = world();
      const w = world({
        consume: async (a) => {
          if (a.bucket === failing) throw new Error("db down");
          return { ok: true, ...(a.withCount ? { used: 1 } : {}), ...(a.withAt ? { at: 1 } : {}) };
        },
      });
      const r = await w.call(relayed({ locale: "fr" }));
      assert.equal(r.status, 503, failing);
      assert.deepEqual(r.json, { error: "unavailable" });
      assert.equal(w.minted.length, 0);
      assert.equal(w.ensured, 0);
      assert.deepEqual(w.reports, [{ event: "voice_try_unavailable", metadata: { reason: "limiter" } }]);
      assert.equal((await base.call(relayed({ locale: "fr" }))).status, 200);
    }
  });

  await test("FAIL CLOSED: a limiter that omits the asked-for count or timestamp → 503", async () => {
    const w = world({ consume: async () => ({ ok: true }) });
    assert.equal((await w.call(relayed({ locale: "fr" }))).status, 503);
    assert.equal(w.minted.length, 0);
    const w2 = world({ consume: async (a) => ({ ok: true, ...(a.withAt ? { at: 1 } : {}) }) });
    assert.equal((await w2.call(relayed({ locale: "fr" }))).status, 503, "no `used` on the visitor step");
  });

  // ── A try is spent ONLY when a session is minted (#678) ─────────────────
  const B = VOICE_TRY_BUCKETS;
  await test("presence control: a minted try IS counted once in each bucket", async () => {
    const w = world();
    assert.equal((await w.call(relayed({ locale: "fr" }))).status, 200);
    assert.deepEqual([w.count(B.global), w.count(B.active), w.count(B.visitor)], [1, 1, 1]);
    assert.equal(w.refunds.length, 0);
  });

  await test("global refused → NO active / visitor entry is written", async () => {
    const w = world({ env: { ...ENV, VOICE_TRY_DAILY_CAP: "1" } });
    assert.equal((await w.call(relayed({ locale: "fr" }, { clientIp: IP_B }))).status, 200);
    const r = await w.call(relayed({ locale: "fr" }));
    assert.equal(r.status, 429);
    assert.equal(r.json!.scope, "global");
    const visitorA = voiceTryVisitorKey(voiceTryKey(ENV)!, IP_A);
    assert.equal(w.ledgers[B.active]?.[visitorA], undefined);
    assert.equal(w.ledgers[B.visitor]?.[visitorA], undefined);
    assert.deepEqual([w.count(B.global), w.count(B.active), w.count(B.visitor)], [1, 1, 1], "only B's try");
  });

  await test("active refused → no visitor entry, the global count refunded", async () => {
    const w = world();
    assert.equal((await w.call(relayed({ locale: "fr" }))).status, 200);
    const busy = await w.call(relayed({ locale: "fr" }));
    assert.equal(busy.status, 429);
    assert.equal(busy.json!.scope, "active");
    assert.deepEqual([w.count(B.global), w.count(B.active), w.count(B.visitor)], [1, 1, 1], "unchanged by the refusal");
    assert.deepEqual(w.refunds.map((r) => r.bucket), [B.global]);
  });

  await test("visitor refused → the global and active counts refunded", async () => {
    const w = world();
    for (let i = 0; i < 2; i++) {
      assert.equal((await w.call(relayed({ locale: "fr" }))).status, 200);
      w.advance(ACTIVE_MS);
    }
    const before = [w.count(B.global), w.count(B.visitor)];
    const r = await w.call(relayed({ locale: "fr" }));
    assert.equal(r.status, 429);
    assert.equal(r.json!.scope, "visitor");
    assert.deepEqual([w.count(B.global), w.count(B.visitor)], before);
    assert.equal(w.count(B.active), 0, "the active marker of the refused try given back (the earlier ones left the window)");
    assert.deepEqual(w.refunds.map((x) => x.bucket).sort(), [B.active, B.global].sort());
  });

  for (const [label, over] of [
    ["the mint fails", { mint: async () => Promise.reject(new Error("sign failed")) }],
    ["the ensure throws", { ensure: async () => Promise.reject(new Error("db down")) }],
    ["a drift", { ensure: async () => ({ ok: false as const, drift: ["users" as const] }) }],
  ] as const) {
    await test(`${label} → 503 and EVERY bucket refunded (the visitor keeps both tries)`, async () => {
      const w = world(over as never);
      const r = await w.call(relayed({ locale: "fr" }));
      assert.equal(r.status, 503);
      assert.deepEqual([w.count(B.global), w.count(B.active), w.count(B.visitor), w.count(B.places)], [0, 0, 0, 0]);
      assert.equal(w.refunds.length, 4);
    });
  }

  await test("the signer not configured → nothing consumed, nothing to refund", async () => {
    const w = world({ configured: false });
    assert.equal((await w.call(relayed({ locale: "fr" }))).status, 503);
    assert.equal(w.consumed.length + w.refunds.length, 0);
  });

  await test("a limiter throw after earlier counts → those counts refunded (and only those)", async () => {
    const ledgers: Record<string, RateLimitLedger> = {};
    const w = world({
      consume: async (a) => {
        if (a.bucket === B.visitor) throw new Error("db down");
        const d = decideRateLimit(ledgers[a.bucket] ?? {}, a.accountId, 1, a, { withCount: a.withCount, withAt: a.withAt });
        ledgers[a.bucket] = d.next;
        return d.result;
      },
    });
    const r = await w.call(relayed({ locale: "fr" }));
    assert.equal(r.status, 503);
    assert.deepEqual(w.refunds.map((x) => x.bucket), [B.active, B.global], "the later count first");
    assert.deepEqual(w.refunds.map((x) => x.at), [1, 1], "the recorded instants exactly");
  });

  await test("refundRateLimitEntry removes exactly ONE entry of that account at that instant", () => {
    const l = { a: [5, 7, 7], b: [7] };
    assert.deepEqual(refundRateLimitEntry(l, "a", 7), { next: { a: [5, 7], b: [7] }, refunded: true });
    assert.deepEqual(refundRateLimitEntry({ a: [7] }, "a", 7), { next: {}, refunded: true });
    assert.deepEqual(refundRateLimitEntry(l, "a", 6), { next: l, refunded: false });
    assert.deepEqual(refundRateLimitEntry(l, "c", 7), { next: l, refunded: false });
  });

  await test("FAIL CLOSED: the signer not configured → 503 before anything is counted", async () => {
    const w = world({ configured: false });
    const r = await w.call(relayed({ locale: "fr" }));
    assert.equal(r.status, 503);
    assert.equal(w.consumed.length, 0);
    assert.deepEqual(w.reports, [{ event: "voice_try_unavailable", metadata: { reason: "signer" } }]);
  });

  await test("FAIL CLOSED: the ensure throws → 503; a mint throw → 503", async () => {
    const w = world({ ensure: async () => Promise.reject(new Error("db down")) });
    assert.equal((await w.call(relayed({ locale: "fr" }))).status, 503);
    assert.equal(w.minted.length, 0);
    assert.deepEqual(w.reports, [{ event: "voice_try_unavailable", metadata: { reason: "account" } }]);
    const m = world({ mint: async () => Promise.reject(new Error("sign failed")) });
    const r = await m.call(relayed({ locale: "fr" }));
    assert.equal(r.status, 503);
    assert.deepEqual(r.json, { error: "unavailable" });
    assert.deepEqual(m.reports, [{ event: "voice_try_unavailable", metadata: { reason: "mint" } }]);
  });

  await test("DRIFT → 503 unavailable + ONE voice_try_account_drift event (table names only), no token; presence control: ok → 200", async () => {
    const w = world({ ensure: async () => ({ ok: false, drift: ["users", "connectors"] }) });
    const r = await w.call(relayed({ locale: "fr" }));
    assert.equal(r.status, 503);
    assert.deepEqual(r.json, { error: "unavailable" });
    assert.equal(w.minted.length, 0);
    assert.deepEqual(w.reports, [{ event: "voice_try_account_drift", metadata: { tables: ["users", "connectors"] } }]);
    assert.equal((await world().call(relayed({ locale: "fr" }))).status, 200);
  });

  // ── The token ──────────────────────────────────────────────────────────
  await test("the token's metadata is EXACTLY { source, userId, connectorId, profile.language, maxSeconds }, no agent in it, the grants are the mic test's", async () => {
    const w = world();
    const r = await w.call(relayed({ locale: "en" }));
    assert.equal(r.status, 200);
    const claims = await verify(String(r.json!.token));
    const meta = JSON.parse(String(claims.metadata));
    assert.deepEqual(meta, {
      source: "voice_test",
      userId: TRY_ACCOUNT_ID,
      connectorId: TRY_CONNECTOR_ID,
      profile: { language: { preferred: "en" } },
      maxSeconds: 60,
    });
    assert.deepEqual(Object.keys(meta), ["source", "userId", "connectorId", "profile", "maxSeconds"]);
    assert.equal(meta.maxSeconds, VOICE_TRY_MAX_SECONDS, "the mint reads the policy constant");
    assert.equal(claims.roomConfig, undefined, "the token only joins the room: the agent is sent by the second step");
    assert.deepEqual(claims.video, {
      roomJoin: true,
      room: r.json!.roomName,
      canPublish: true,
      canSubscribe: true,
      canPublishData: false,
      canUpdateOwnMetadata: false,
    });
    assert.match(String(r.json!.roomName), /^votry-[A-Za-z0-9_-]{12}$/);
    assert.match(String(r.json!.identity), /^votry-[A-Za-z0-9_-]{12}$/);
    assert.equal(claims.sub, r.json!.identity);
    assert.ok(!("attributes" in claims));
  });

  await test("the TTL = 60 s + the join margin (90 s)", async () => {
    // The LiveKit SDK reads the clock twice (exp = now + ttl, then nbf = now): a second boundary
    // between the two gives ttl - 1. One frozen instant for this mint (as live-test-token-limit).
    const RealDate = globalThis.Date;
    // A REAL instant (the token is verified against the real clock): mid-second, just in the past.
    const FROZEN = Math.floor(RealDate.now() / 1000) * 1000 - 500;
    class FrozenDate extends RealDate {
      constructor(...args: unknown[]) {
        if (args.length === 0) super(FROZEN);
        else super(...(args as [string | number | Date]));
      }
      static now() {
        return FROZEN;
      }
    }
    globalThis.Date = FrozenDate as DateConstructor;
    let t: Awaited<ReturnType<typeof mintVoiceTryToken>>;
    try {
      t = await mintVoiceTryToken(DUMMY, { locale: "fr" });
    } finally {
      globalThis.Date = RealDate;
    }
    const c = await verify(t.token);
    assert.equal(Number(c.exp) - Number(c.nbf), VOICE_TRY_TOKEN_TTL_SEC);
    assert.equal(VOICE_TRY_TOKEN_TTL_SEC, 90);
  });

  await test("each mint: a new room and identity", async () => {
    const a = await mintVoiceTryToken(DUMMY, { locale: "fr" });
    const b = await mintVoiceTryToken(DUMMY, { locale: "fr" });
    assert.notEqual(a.roomName, b.roomName);
    assert.notEqual(a.identity, b.identity);
  });

  await test("NO browser input reaches the token but the locale: other headers, cookies, query strings and IPs give the same metadata", async () => {
    const metaOf = async (req: Request) => {
      const w = world();
      const r = await w.call(req);
      assert.equal(r.status, 200, r.text);
      return String((await verify(String(r.json!.token))).metadata);
    };
    const plain = await metaOf(relayed({ locale: "fr" }));
    const noisy = await metaOf(
      relayed(
        { locale: "fr" },
        {
          clientIp: IP_B,
          url: `https://aitamara.example.com/api/public/voice-try?userId=${"00000000-0000-4000-8000-000000000001"}&connectorId=x&maxSeconds=999`,
          extra: { cookie: "authjs.session-token=mock", "x-user-id": "00000000-0000-4000-8000-000000000001", "user-agent": "Other/2.0" },
        },
      ),
    );
    assert.equal(noisy, plain);
    const en = JSON.parse(await metaOf(relayed({ locale: "en" })));
    assert.deepEqual({ ...en, profile: null }, { ...JSON.parse(plain), profile: null }, "only the language differs");
  });

  // ── The locale reaches the served language (the session config side) ────
  await test("profile { language: { preferred } } is accepted by the shared voice edit and becomes the call's language; a bare string is refused", async () => {
    const deps = {
      view: async () => ({ engine: "openai" as const, model: "mock-model" }),
      accountVoice: async () => DEFAULT_VOICE_V2,
      opened: async () => ({}),
    };
    for (const locale of ["fr", "en"] as const) {
      const r = await testVoiceEdit(TRY_ACCOUNT_ID, TRY_CONNECTOR_ID, null, { language: { preferred: locale } }, deps);
      assert.ok(r.ok, locale);
      if (r.ok) assert.deepEqual(effectiveCallLanguage(r.value.v2, "fr"), { language: locale, fromAgent: true });
    }
    // The shape the shared edit needs (tamara-voice: only language.preferred).
    const bare = await testVoiceEdit(TRY_ACCOUNT_ID, TRY_CONNECTOR_ID, null, { language: "en" }, deps);
    assert.deepEqual(bare, { ok: false, reason: "invalid_profile" });
  });

  await test("the session config's test voice for the try connector serves the minted language; presence control: a call routed elsewhere ignores it", async () => {
    const t = await mintVoiceTryToken(DUMMY, { locale: "en" });
    const meta = JSON.parse(String((await verify(t.token)).metadata));
    const deps: VoiceTestCallDeps = {
      view: async () => ({ engine: "openai", model: "mock-model" }),
      accountVoice: async () => DEFAULT_VOICE_V2,
      opened: async () => ({}),
      connector: async (u, c) => (u === TRY_ACCOUNT_ID && c === TRY_CONNECTOR_ID ? { voiceConfig: null } : null),
    };
    const marker = { connectorId: meta.connectorId, profile: meta.profile };
    const served = await voiceTestVoiceSafely({ marker, userId: TRY_ACCOUNT_ID, routedConnectorId: TRY_CONNECTOR_ID, deps });
    assert.ok(served);
    assert.equal(effectiveCallLanguage(served!.v2, "fr").language, "en");
    assert.equal(await voiceTestVoiceSafely({ marker, userId: TRY_ACCOUNT_ID, routedConnectorId: null, deps }), null);
  });

  // ── The admin events ────────────────────────────────────────────────────
  await test("the admin events carry ids only: no IP, no hash, no user agent, no body", async () => {
    const w = world({ env: { ...ENV, VOICE_TRY_DAILY_CAP: "1" } });
    await w.call(relayed({ locale: "fr" }));
    await w.call(relayed({ locale: "fr" }, { clientIp: IP_B }));
    const d = world({ ensure: async () => ({ ok: false, drift: ["users"] }) });
    await d.call(relayed({ locale: "fr" }));
    const all = [...w.reports, ...d.reports];
    assert.ok(all.length >= 2, "presence: events were reported");
    const text = JSON.stringify(all);
    const hashA = voiceTryVisitorKey(voiceTryKey(ENV)!, IP_A);
    const hashB = voiceTryVisitorKey(voiceTryKey(ENV)!, IP_B);
    for (const secret of [IP_A, IP_B, hashA, hashB, UA, "MockBrowser"]) assert.ok(!text.includes(secret), secret);
    for (const e of all) {
      const keys = Object.keys(e.metadata);
      assert.ok(keys.every((k) => ["scope", "reason", "tables"].includes(k)), JSON.stringify(e));
    }
  });

  // ── The limiter's opt-in count ──────────────────────────────────────────
  await test("decideRateLimit: without withCount the result is byte-identical ({ ok: true }); with it, + used", () => {
    const rule = { windowMs: 1000, perAccount: 2, global: 10 };
    const a = decideRateLimit({}, "x", 1, rule);
    assert.equal(JSON.stringify(a.result), '{"ok":true}');
    const b = decideRateLimit({}, "x", 1, rule, {});
    assert.equal(JSON.stringify(b.result), '{"ok":true}');
    const c = decideRateLimit({ x: [0] }, "x", 1, rule, { withCount: true });
    assert.deepEqual(c.result, { ok: true, used: 2 });
    assert.deepEqual(decideRateLimit({}, "x", 9, rule, { withAt: true }).result, { ok: true, at: 9 });
    assert.deepEqual(decideRateLimit({}, "x", 9, rule, { withAt: true, withCount: true }).result, { ok: true, used: 1, at: 9 });
    assert.equal(JSON.stringify(decideRateLimit({}, "x", 9, rule, { withAt: false, withCount: false }).result), '{"ok":true}');
    assert.deepEqual(c.next, decideRateLimit({ x: [0] }, "x", 1, rule).next, "the ledger is the same either way");
    const refused = decideRateLimit({ x: [0, 1] }, "x", 2, rule, { withCount: true });
    assert.equal(refused.result.ok, false, "a refusal is unchanged");
    assert.ok(!("used" in refused.result));
  });

  // ── The account predicate and the drift checks ──────────────────────────
  await test("isTryAccount keys on the fixed id only; notTryAccount is IS DISTINCT FROM that id (NULL kept)", () => {
    assert.equal(isTryAccount(TRY_ACCOUNT_ID), true);
    assert.equal(isTryAccount(TRY_ACCOUNT_ID.toUpperCase()), true);
    for (const v of [null, undefined, "", TRY_ACCOUNT_EMAIL, "00000000-0000-4000-8000-000000000001"]) assert.equal(isTryAccount(v), false, String(v));
    const q = new PgDialect().sqlToQuery(notTryAccount(users.id));
    assert.equal(q.sql, `"users"."id" IS DISTINCT FROM $1::uuid`);
    assert.deepEqual(q.params, [TRY_ACCOUNT_ID]);
  });

  await test("tryUserMatches / tryConnectorMatches: the expected rows match; each edited field is a drift", () => {
    const user = {
      email: TRY_ACCOUNT_EMAIL,
      passwordHash: TRY_ACCOUNT_PASSWORD_HASH,
      role: "user",
      site: "vox",
      subscriptionStatus: "active",
      trialEndsAt: null,
      paidUntil: null,
      emailVerified: false,
      autoRenew: false,
      products: { base: "connect", addons: [] },
    };
    assert.equal(tryUserMatches(user), true);
    const edits: Record<string, unknown>[] = [
      { email: "someone@example.com" },
      { passwordHash: "$2a$10$mock" },
      { role: "admin" },
      { site: "reception" },
      { subscriptionStatus: "trialing" },
      { trialEndsAt: new Date(0) },
      { paidUntil: new Date(0) },
      { emailVerified: true },
      { autoRenew: true },
      { products: { base: "connect", addons: ["sales"] } },
      { products: null },
    ];
    for (const e of edits) assert.equal(tryUserMatches({ ...user, ...e } as never), false, JSON.stringify(e));
    assert.equal(tryUserMatches(undefined), false);
    // The try moved to the Realtime engine (lib/voice-try/seed.ts): the connector is in LEAD mode with the try's voice.
    const conn = { userId: TRY_ACCOUNT_ID, url: SAMPLE_AGENT_URL, mode: "lead", enabled: true, deletedAt: null, phoneNumberId: null, secret: "sealed", voiceConfig: voiceTryConnectorVoice() };
    assert.equal(tryConnectorMatches(conn), true);
    for (const e of [{ url: "https://agent.example.com/ask" }, { mode: "voice" }, { enabled: false }, { deletedAt: new Date(0) }, { phoneNumberId: "00000000-0000-4000-8000-000000000009" }, { secret: null }, { secret: "" }, { voiceConfig: {} }, { voiceConfig: null }, { userId: "00000000-0000-4000-8000-000000000001" }]) {
      assert.equal(tryConnectorMatches({ ...conn, ...e } as never), false, JSON.stringify(e));
    }
  });

  // ── Sign-in: the second lock in the credentials decision ────────────────
  await test("credentialsAuthorize refuses the try account even with a matching compare; presence control: another verified account signs in", async () => {
    const mk = (id: string): CredentialsAuthorizeDeps => ({
      site: async () => "vox",
      findUser: async () => ({ id, email: "x@example.com", passwordHash: "$2a$04$mock", emailVerified: true }),
      compare: async () => true,
      log: async () => undefined,
      limit: {
        hashKey: () => Buffer.alloc(32, 1),
        reserve: async () => ({ ok: true, at: 1 }),
        refund: async () => undefined,
        countAccountFailure: async () => ({ day: "2026-12-14", count: 1 }),
        alert: async () => undefined,
      },
    });
    const creds = { email: "x@example.com", password: "mock-password" };
    assert.equal(await credentialsAuthorize(creds, mk(TRY_ACCOUNT_ID)), null);
    assert.deepEqual(await credentialsAuthorize(creds, mk("00000000-0000-4000-8000-000000000001")), { id: "00000000-0000-4000-8000-000000000001", email: "x@example.com" });
  });

  // ── The cleanup (trial-cleanup's step) ──────────────────────────────────
  await test("pruneLedger drops entries older than the window, keeps fresh ones, drops emptied keys", () => {
    const now = 100 * HOUR;
    const ledger = { a: [now - 49 * HOUR, now - 1 * HOUR], b: [now - 25 * HOUR], c: [now - 23 * HOUR] };
    assert.deepEqual(pruneLedger(ledger, now, 24 * HOUR), { a: [now - HOUR], c: [now - 23 * HOUR] });
  });

  await test("runVoiceTryCleanup: a failing step is reported (step + error class) and never throws; the other step still runs; presence control: no failure → no report", async () => {
    const AT_3 = new Date(Date.UTC(2027, 0, 15, VOICE_TRY_HISTORY_HOUR_UTC, 5));
    const reports: { step: string; e: unknown }[] = [];
    let ledgersRan = false;
    const out = await runVoiceTryCleanup(AT_3, {
      history: async () => Promise.reject(new TypeError("boom")),
      ledgers: async () => {
        ledgersRan = true;
        return 3;
      },
      report: async (step, e) => {
        reports.push({ step, e });
      },
    });
    assert.equal(ledgersRan, true);
    assert.deepEqual(out, { calls: 0, events: 0, ledgerEntries: 3, failed: 1, history: "failed", ledgers: "ran" });
    assert.deepEqual(reports.map((r) => r.step), ["history"]);
    const ok: { step: string }[] = [];
    const out2 = await runVoiceTryCleanup(AT_3, {
      history: async () => ({ calls: 1, events: 2 }),
      ledgers: async () => 0,
      report: async (step) => {
        ok.push({ step });
      },
    });
    assert.deepEqual(out2, { calls: 1, events: 2, ledgerEntries: 0, failed: 0, history: "ran", ledgers: "ran" });
    assert.equal(ok.length, 0);
  });

  await test("the hourly cron: the ledgers every run, the history step in its ONE UTC hour only", async () => {
    const ran: string[] = [];
    const deps = {
      history: async () => {
        ran.push("history");
        return { calls: 0, events: 0 };
      },
      ledgers: async () => {
        ran.push("ledgers");
        return 0;
      },
      report: async () => undefined,
    };
    for (let h = 0; h < 24; h++) await runVoiceTryCleanup(new Date(Date.UTC(2027, 0, 15, h, 0)), deps);
    assert.equal(ran.filter((r) => r === "ledgers").length, 24);
    assert.equal(ran.filter((r) => r === "history").length, 1);
    assert.equal(VOICE_TRY_PURGE_BATCH, 5000);
  });

  console.log(`voice-try: ${passed} ok`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
