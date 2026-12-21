// J3: POST /api/public/agent-test (lib/public-agent-test/handler.ts) — the
// vox site's public "test your agent" box. Every test drives the real
// handler with the real checkAgentUrl / safeFetch / rate-limit decision; the
// DNS resolver, the HTTPS transport and the counters' storage are INJECTED:
// no DNS, no network, no database. Mock hosts only (example.com).
// Run with:  npx tsx scripts/tests/public-agent-test.test.ts

import assert from "node:assert/strict";
import { createHmac, hkdfSync } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { Readable } from "node:stream";

import type { ResolvedAddress, Resolver, Transport } from "../../lib/net/safe-url";
import {
  handlePublicAgentTest,
  isSampleAgentUrl,
  PUBLIC_AGENT_TEST_ALERT,
  PUBLIC_AGENT_TEST_LIMITS,
  publicAgentTestEnabled,
  type ConsumeArgs,
  type PublicAgentTestDeps,
} from "../../lib/public-agent-test/handler";
import { SAMPLE_AGENT_URL, SAMPLE_QUESTION_IDS, SAMPLE_QUESTIONS, sampleAnswer } from "../../lib/sample-agent";
import { decideRateLimit, type RateLimitLedger } from "../../lib/rate-limit-db-core";
import { CLIENT_AGENT_TEST_QUESTIONS, CLIENT_AGENT_USER_AGENT, clientAgentTestBody } from "../../lib/tools/client-agent-test";

const ROOT = path.resolve(__dirname, "..", "..");
const HOSTS = "reception=aitamara.example.com,www.aitamara.example.com;leads=leads.aitamara.example.com;vox=vox.aitamara.example.com";
const PROXY_SECRET = "j3-mock-proxy-secret";
const AUTH_SECRET = "j3-mock-auth-secret";
const ENV = { SITE_HOSTS: HOSTS, SITE_PROXY_SECRET: PROXY_SECRET, AUTH_SECRET, PUBLIC_AGENT_TEST: "on" };
const VOX_ORIGIN = "https://vox.aitamara.example.com";
const VISITOR_IP = "198.51.100.7"; // documentation range: a mock visitor
const PUBLIC4 = "93.184.215.14"; // what the mock resolver says agent.example.com is
const AGENT = "https://agent.example.com/ask";

const v = (address: string): ResolvedAddress => ({ address, family: address.includes(":") ? 6 : 4 });
const resolverOf = (map: Record<string, string[]>): Resolver => async (host) => {
  const a = map[host];
  if (!a) throw new Error("ENOTFOUND");
  return a.map(v);
};
const publicResolver = resolverOf({ "agent.example.com": [PUBLIC4], "other.example.com": [PUBLIC4] });

interface Sent {
  url: string;
  method?: string;
  headers: Record<string, string>;
  body: string;
}
/** A transport that records what we sent and answers `chunks` (after the connect-time lookup). */
const transportOf = (
  status: number,
  chunks: string[],
  sent: Sent[] = [],
  opts: { headers?: Record<string, string>; slowAfterFirstChunk?: boolean } = {},
): Transport =>
  async ({ url, init, lookup, signal }) => {
    await new Promise<void>((resolve, reject) => lookup(url.hostname, { all: true }, (err) => (err ? reject(err) : resolve())));
    sent.push({ url: url.toString(), method: init.method, headers: { ...(init.headers ?? {}) }, body: init.body ?? "" });
    async function* body() {
      for (const c of chunks) yield Buffer.from(c);
      if (opts.slowAfterFirstChunk) {
        await new Promise<void>((_, reject) => {
          const t = setTimeout(() => reject(new Error("never")), 60_000);
          signal.addEventListener("abort", () => {
            clearTimeout(t);
            reject(new Error("aborted"));
          });
        });
      }
    }
    return { status, headers: opts.headers ?? {}, body: Readable.from(body()) };
  };

/** In-memory counters with the REAL decision (decideRateLimit), clock injectable. */
function memoryLimiter(clock = { now: 1_000_000 }) {
  const ledgers = new Map<string, RateLimitLedger>();
  const calls: ConsumeArgs[] = [];
  const consume = async (a: ConsumeArgs) => {
    calls.push(a);
    const { result, next } = decideRateLimit(ledgers.get(a.bucket) ?? {}, a.accountId, clock.now, a);
    ledgers.set(a.bucket, next);
    return result;
  };
  return { consume, ledgers, calls, clock };
}

function deps(over: Partial<PublicAgentTestDeps> = {}, sent: Sent[] = []) {
  const limiter = memoryLimiter();
  const alerts: number[] = [];
  const d: PublicAgentTestDeps = {
    env: ENV,
    consume: limiter.consume,
    alertGlobalCeiling: async () => {
      alerts.push(1);
    },
    resolver: publicResolver,
    transport: transportOf(200, ['{"answer":"We open at 9."}'], sent),
    ...over,
  };
  return { d, limiter, alerts, sent };
}

/** A request as the vox relay forwards it: the relay pair + the relayed client IP. */
function relayed(
  body: unknown,
  opts: { origin?: string | null; site?: string; secret?: string | null; clientIp?: string | null; extra?: Record<string, string> } = {},
): Request {
  const headers: Record<string, string> = { host: "aitamara.example.com", "content-type": "application/json" };
  const secret = opts.secret === undefined ? PROXY_SECRET : opts.secret;
  if (opts.site !== undefined || secret !== null) headers["x-tamara-site-host"] = opts.site ?? "vox.aitamara.example.com";
  if (secret !== null) headers["x-tamara-site-proxy-secret"] = secret;
  const ip = opts.clientIp === undefined ? VISITOR_IP : opts.clientIp;
  if (ip !== null) headers["x-tamara-client-ip"] = ip;
  const origin = opts.origin === undefined ? VOX_ORIGIN : opts.origin;
  if (origin !== null) headers.origin = origin;
  Object.assign(headers, opts.extra ?? {});
  return new Request("https://aitamara.example.com/api/public/agent-test", {
    method: "POST",
    headers,
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

const call = async (req: Request, d: PublicAgentTestDeps) => {
  const res = await handlePublicAgentTest(req, d);
  const text = await res.text();
  return { status: res.status, text, json: text ? (JSON.parse(text) as Record<string, unknown>) : null, headers: res.headers };
};

let failed = 0;
const names: string[] = [];
async function run(name: string, fn: () => Promise<void> | void) {
  names.push(name);
  try {
    await fn();
    console.log(`  ok  ${name}`);
  } catch (e) {
    failed++;
    console.error(`  FAIL ${name}\n`, e);
  }
}

/** Expect { ok: false, reason } and that nothing was sent to the address. */
async function refusedWithoutSending(url: string, resolver: Resolver = publicResolver, reason = "blocked_address") {
  const sent: Sent[] = [];
  const { d } = deps({ resolver, transport: transportOf(200, ['{"answer":"x"}'], sent) }, sent);
  const r = await call(relayed({ url }), d);
  assert.equal(r.status, 200);
  assert.deepEqual(r.json, { ok: false, reason });
  assert.equal(sent.length, 0, "nothing sent");
}

async function main() {
  // ── The switch, the site, the relay, the Origin ─────────────────────
  await run("answers 404 when PUBLIC_AGENT_TEST is unset", async () => {
    for (const value of [undefined, "", "off", "1", "true", "all"]) {
      const { d, limiter, sent } = deps({ env: { ...ENV, PUBLIC_AGENT_TEST: value } });
      const r = await call(relayed({ url: AGENT }), d);
      assert.equal(r.status, 404, `PUBLIC_AGENT_TEST=${value}`);
      assert.equal(r.text, "");
      assert.equal(limiter.calls.length, 0);
      assert.equal(sent.length, 0);
    }
    assert.equal(publicAgentTestEnabled({ PUBLIC_AGENT_TEST: " ON " }), true);
  });
  await run("answers 404 on reception and leads", async () => {
    for (const site of ["aitamara.example.com", "www.aitamara.example.com", "leads.aitamara.example.com", "unknown.example.com"]) {
      const { d, sent } = deps();
      const r = await call(relayed({ url: AGENT }, { site }), d);
      assert.equal(r.status, 404, site);
      assert.equal(sent.length, 0);
    }
    // Not a relay at all, on reception / leads hosts.
    for (const host of ["aitamara.example.com", "leads.aitamara.example.com"]) {
      const { d } = deps();
      const req = new Request("https://x/api/public/agent-test", { method: "POST", headers: { host, origin: VOX_ORIGIN }, body: JSON.stringify({ url: AGENT }) });
      assert.equal((await call(req, d)).status, 404, host);
    }
  });
  await run("answers 404 without the relay (direct vox Host)", async () => {
    const { d, limiter, sent } = deps();
    const req = new Request("https://vox.aitamara.example.com/api/public/agent-test", {
      method: "POST",
      headers: { host: "vox.aitamara.example.com", origin: VOX_ORIGIN, "x-tamara-client-ip": VISITOR_IP, "x-real-ip": VISITOR_IP },
      body: JSON.stringify({ url: AGENT }),
    });
    const r = await call(req, d);
    assert.equal(r.status, 404);
    assert.equal(limiter.calls.length, 0);
    assert.equal(sent.length, 0);
  });
  await run("answers 404 with a wrong or missing relay secret", async () => {
    for (const secret of ["wrong-secret", ""]) {
      const { d, sent } = deps();
      assert.equal((await call(relayed({ url: AGENT }, { secret }), d)).status, 404, `secret "${secret}"`);
      assert.equal(sent.length, 0);
    }
    const { d } = deps();
    assert.equal((await call(relayed({ url: AGENT }, { secret: null, site: "vox.aitamara.example.com" }), d)).status, 404, "host without secret");
  });
  await run("answers 404 when SITE_PROXY_SECRET is unset (no relay can be valid)", async () => {
    const { d } = deps({ env: { ...ENV, SITE_PROXY_SECRET: undefined } });
    assert.equal((await call(relayed({ url: AGENT }), d)).status, 404);
  });
  await run("refuses a foreign Origin (a)", async () => {
    for (const origin of [null, "https://evil.example.com", "https://aitamara.example.com", "http://vox.aitamara.example.com", "https://vox.aitamara.example.com.evil.example.com", "null"]) {
      const { d, limiter, sent } = deps();
      const r = await call(relayed({ url: AGENT }, { origin }), d);
      assert.equal(r.status, 403, `origin ${origin}`);
      assert.equal(r.text, "", "no body detail");
      assert.equal(limiter.calls.length, 0);
      assert.equal(sent.length, 0);
    }
  });
  await run("accepts the vox site's own Origin", async () => {
    const { d } = deps();
    const r = await call(relayed({ url: AGENT }), d);
    assert.equal(r.status, 200);
    assert.equal(r.json?.ok, true);
  });

  // ── (b) hashed IP, (c) relayed IP only ──────────────────────────────
  await run("stores only a hashed IP (b)", async () => {
    const { d, limiter } = deps();
    await call(relayed({ url: AGENT }), d);
    const key = Buffer.from(hkdfSync("sha256", AUTH_SECRET, Buffer.alloc(0), "tamara-public-agent-test-v1", 32));
    const want = createHmac("sha256", key).update(`ip:${VISITOR_IP}`).digest("base64url");
    const ipLedger = limiter.ledgers.get(PUBLIC_AGENT_TEST_LIMITS.ip.bucket)!;
    assert.deepEqual(Object.keys(ipLedger), [want], "the per-IP counter's key is the HMAC of the IP");
    const everything = JSON.stringify({ calls: limiter.calls, ledgers: [...limiter.ledgers] });
    assert.ok(!everything.includes(VISITOR_IP), "the raw IP is stored nowhere");
    assert.ok(!everything.includes(VISITOR_IP.replace(/\./g, "")), "not even without dots");
    // A plain (unkeyed) sha256 of the IP is not what is stored either.
    assert.notEqual(want, createHmac("sha256", "").update(`ip:${VISITOR_IP}`).digest("base64url"));
  });
  await run("stores nothing about the URL beyond a hashed host", async () => {
    const { d, limiter } = deps();
    await call(relayed({ url: "https://agent.example.com/secret-path?token=abc" }), d);
    const everything = JSON.stringify({ calls: limiter.calls, ledgers: [...limiter.ledgers] });
    for (const s of ["agent.example.com", "secret-path", "token", "abc"]) assert.ok(!everything.includes(s), s);
  });
  await run("uses the relayed IP only with a valid relay pair (c)", async () => {
    // Two requests from the same relayed IP but different visitor-set headers
    // share one counter: x-real-ip / x-forwarded-for are never read.
    const { d, limiter } = deps();
    await call(relayed({ url: AGENT }, { extra: { "x-real-ip": "203.0.113.1", "x-forwarded-for": "203.0.113.2" } }), d);
    await call(relayed({ url: AGENT }, { extra: { "x-real-ip": "203.0.113.3", "x-forwarded-for": "203.0.113.4" } }), d);
    const ipLedger = limiter.ledgers.get(PUBLIC_AGENT_TEST_LIMITS.ip.bucket)!;
    assert.equal(Object.keys(ipLedger).length, 1);
    assert.equal(Object.values(ipLedger)[0].length, 2);
    // A valid relay pair WITHOUT the relayed client IP: refused (no visitor-header fallback).
    const second = deps();
    const r = await call(relayed({ url: AGENT }, { clientIp: null, extra: { "x-real-ip": VISITOR_IP } }), second.d);
    assert.equal(r.status, 404);
    assert.equal(second.limiter.calls.length, 0);
  });
  await run("answers 404 when AUTH_SECRET is unset (no hash key: fails closed)", async () => {
    const { d, sent } = deps({ env: { ...ENV, AUTH_SECRET: undefined } });
    assert.equal((await call(relayed({ url: AGENT }), d)).status, 404);
    assert.equal(sent.length, 0);
  });

  // ── The body ────────────────────────────────────────────────────────
  await run("answers 400 invalid_body on a bad body", async () => {
    const bads: unknown[] = ["not json", "[]", "null", {}, { url: "" }, { url: 42 }, { url: AGENT, language: "he" }, { url: AGENT, language: 1 }, { url: `https://agent.example.com/${"a".repeat(2100)}` }, { url: AGENT, pad: "x".repeat(5000) }];
    for (const b of bads) {
      const { d, sent } = deps();
      const r = await call(relayed(b), d);
      assert.equal(r.status, 400, JSON.stringify(b).slice(0, 60));
      assert.deepEqual(r.json, { error: "invalid_body" });
      assert.equal(sent.length, 0);
    }
  });

  // ── SSRF ────────────────────────────────────────────────────────────
  await run("refuses http://", () => refusedWithoutSending("http://agent.example.com/ask"));
  await run("refuses a private IPv4 (10.x / 172.16.x / 192.168.x)", async () => {
    for (const ip of ["10.0.0.1", "172.16.0.1", "172.31.255.254", "192.168.1.1"]) await refusedWithoutSending(`https://${ip}/ask`);
  });
  await run("refuses loopback and localhost (127.0.0.1, [::1], localhost, 0x7f.1)", async () => {
    for (const u of ["https://127.0.0.1/ask", "https://[::1]/ask", "https://localhost/ask", "https://0x7f.1/ask", "https://2130706433/ask"]) await refusedWithoutSending(u);
  });
  await run("refuses the cloud metadata address 169.254.169.254", async () => {
    await refusedWithoutSending("https://169.254.169.254/latest/meta-data/");
    await refusedWithoutSending("https://metadata.google.internal/computeMetadata/v1/");
  });
  await run("refuses an IPv6-mapped private address", async () => {
    for (const u of ["https://[::ffff:10.0.0.1]/ask", "https://[::ffff:169.254.169.254]/ask", "https://[::ffff:127.0.0.1]/ask", "https://[fd00::1]/ask", "https://[fe80::1]/ask"]) {
      await refusedWithoutSending(u);
    }
  });
  await run("refuses a hostname that resolves to a private IP", async () => {
    for (const ip of ["10.1.2.3", "192.168.0.10", "169.254.169.254", "::1", "::ffff:10.0.0.1"]) {
      await refusedWithoutSending("https://evil.example.com/ask", resolverOf({ "evil.example.com": [ip] }));
    }
    // One private address among public ones is enough to refuse.
    await refusedWithoutSending("https://evil.example.com/ask", resolverOf({ "evil.example.com": [PUBLIC4, "10.0.0.1"] }));
  });
  await run("refuses a hostname that resolves public at check and private at connect (DNS rebinding)", async () => {
    let n = 0;
    const rebinding: Resolver = async () => [v(n++ === 0 ? PUBLIC4 : "169.254.169.254")];
    await refusedWithoutSending("https://agent.example.com/ask", rebinding);
    assert.equal(n, 2, "resolved again at connect time");
  });
  await run("refuses a hostname that does not resolve", () => refusedWithoutSending("https://nowhere.example.com/ask"));
  await run("refuses port 22", async () => {
    for (const port of [22, 80, 6379, 5432, 8080]) await refusedWithoutSending(`https://agent.example.com:${port}/ask`);
  });
  await run("refuses a URL with credentials (user:pass@)", () => refusedWithoutSending("https://user:pass@agent.example.com/ask"));
  await run("refuses a redirect", async () => {
    for (const status of [301, 302, 303, 307, 308]) {
      const sent: Sent[] = [];
      const { d } = deps({ transport: transportOf(status, [], sent, { headers: { location: "https://169.254.169.254/" } }) }, sent);
      const r = await call(relayed({ url: AGENT }), d);
      assert.deepEqual(r.json, { ok: false, reason: "http_status" }, String(status));
      assert.equal(sent.length, 1, "the redirect is not followed");
      assert.ok(!r.text.includes("169.254"), "the Location is not echoed");
    }
  });
  await run("stops a slow body at the time budget", async () => {
    const t0 = Date.now();
    const { d } = deps({ transport: transportOf(200, ['{"answer":'], [], { slowAfterFirstChunk: true }) });
    const r = await call(relayed({ url: AGENT }), d);
    const took = Date.now() - t0;
    assert.deepEqual(r.json, { ok: false, reason: "timeout" });
    assert.ok(took >= 2400 && took < 4000, `stopped at the 2.5 s budget (took ${took} ms)`);
  });
  await run("stops an oversized body at 64 KB", async () => {
    const chunk = "x".repeat(8 * 1024);
    const { d } = deps({ transport: transportOf(200, Array(9).fill(chunk)) });
    assert.deepEqual((await call(relayed({ url: AGENT }), d)).json, { ok: false, reason: "too_large" });
    // Exactly 64 KB is read (and judged by its shape).
    const at = deps({ transport: transportOf(200, Array(8).fill(chunk)) });
    assert.deepEqual((await call(relayed({ url: AGENT }), at.d)).json, { ok: false, reason: "bad_shape" });
  });
  await run("answers bad_shape when the agent's JSON has no answer", async () => {
    for (const body of ['{"text":"hi"}', '{"answer":"  "}', "<html>hi</html>", ""]) {
      const { d } = deps({ transport: transportOf(200, [body]) });
      assert.deepEqual((await call(relayed({ url: AGENT }), d)).json, { ok: false, reason: "bad_shape" }, body);
    }
  });
  await run("answers http_status on a non-2xx", async () => {
    const { d } = deps({ transport: transportOf(500, ['{"answer":"internal secret 10.0.0.5"}']) });
    const r = await call(relayed({ url: AGENT }), d);
    assert.deepEqual(r.json, { ok: false, reason: "http_status" });
  });

  // ── (d) the request we send ─────────────────────────────────────────
  await run("sends the fixed question with test: true (d)", async () => {
    for (const language of ["fr", "en"] as const) {
      const sent: Sent[] = [];
      const { d } = deps({ transport: transportOf(200, ['{"answer":"ok"}'], sent) }, sent);
      await call(relayed({ url: AGENT, language }), d);
      assert.equal(sent.length, 1);
      const body = JSON.parse(sent[0].body) as Record<string, unknown>;
      assert.equal(body.test, true);
      assert.equal(body.question, CLIENT_AGENT_TEST_QUESTIONS[language]);
      assert.equal(body.language, language);
      assert.match(String(body.call_id), /^test_[0-9a-f]{16}$/);
      assert.deepEqual(Object.keys(body).sort(), ["call_id", "caller_said", "history", "language", "question", "test", "turn_id"]);
      assert.equal(body.caller_said, "");
      assert.deepEqual(body.history, []);
    }
    // No language → French.
    const sent: Sent[] = [];
    const { d } = deps({ transport: transportOf(200, ['{"answer":"ok"}'], sent) }, sent);
    await call(relayed({ url: AGENT }), d);
    assert.equal(JSON.parse(sent[0].body).question, CLIENT_AGENT_TEST_QUESTIONS.fr);
  });
  await run("sends it unsigned, as POST, with the test User-Agent and no cookie", async () => {
    const sent: Sent[] = [];
    const { d } = deps({ transport: transportOf(200, ['{"answer":"ok"}'], sent) }, sent);
    await call(relayed({ url: AGENT }, { extra: { cookie: "authjs.session-token=visitor", authorization: "Bearer visitor" } }), d);
    assert.equal(sent[0].method, "POST");
    assert.equal(sent[0].url, AGENT);
    const names = Object.keys(sent[0].headers).map((h) => h.toLowerCase()).sort();
    assert.deepEqual(names, ["content-type", "user-agent"], "only these two headers");
    assert.equal(sent[0].headers["User-Agent"], "Tamara-Voice/1.0 (test)");
  });
  await run("leaves the dashboard connector test's request unchanged", () => {
    const body = JSON.parse(clientAgentTestBody("en")) as Record<string, unknown>;
    assert.equal("test" in body, false);
    assert.match(String(body.call_id), /^[0-9a-f]{16}$/);
    assert.equal(CLIENT_AGENT_USER_AGENT, "Tamara-Voice/1.0");
  });

  // ── The answer ──────────────────────────────────────────────────────
  await run("answers { ok: true, ms } with the agent's own response time", async () => {
    let t = 5_000;
    const { d } = deps({
      now: () => t,
      transport: async (args) => {
        t += 420; // the agent takes 420 ms
        return transportOf(200, ['{"answer":"ok"}'])(args);
      },
    });
    const r = await call(relayed({ url: AGENT }), d);
    assert.equal(r.status, 200);
    assert.deepEqual(r.json, { ok: true, ms: 420, fitsVoice: true });
    assert.equal(r.headers.get("cache-control"), "no-store");
  });
  await run("fitsVoice: within the voice budget (2 s) or only the lead one (2.5 s)", async () => {
    for (const [agentMs, fitsVoice] of [[1800, true], [2000, true], [2200, false]] as const) {
      let t = 5_000;
      const { d } = deps({
        now: () => t,
        transport: async (args) => {
          t += agentMs; // the agent's own time (the mocked clock)
          return transportOf(200, ['{"answer":"ok"}'])(args);
        },
      });
      const r = await call(relayed({ url: AGENT }), d);
      assert.deepEqual(r.json, { ok: true, ms: agentMs, fitsVoice }, `${agentMs} ms`);
    }
  });
  await run("never returns remote bytes", async () => {
    const marker = "REMOTE-MARKER-7f3a";
    const cases: Array<[number, string[]]> = [
      [200, [`{"answer":"${marker}"}`]],
      [200, [`{"nope":"${marker}"}`]],
      [500, [marker]],
      [302, [marker]],
    ];
    for (const [status, chunks] of cases) {
      const { d } = deps({ transport: transportOf(status, chunks, [], { headers: { "x-remote": marker, "set-cookie": `a=${marker}`, location: marker } }) });
      const r = await call(relayed({ url: AGENT }), d);
      assert.ok(!r.text.includes(marker), `status ${status}: body`);
      for (const [, value] of r.headers) assert.ok(!value.includes(marker), `status ${status}: header`);
      assert.ok(!r.text.includes(PUBLIC4), "never the resolved address");
      assert.deepEqual(Object.keys(r.json ?? {}).sort(), r.json?.ok ? ["fitsVoice", "ms", "ok"] : ["ok", "reason"]);
    }
  });
  await run("answers only the existing reasons", async () => {
    const reasons = new Set(["no_agent_url", "blocked_address", "timeout", "http_status", "bad_shape", "too_large", "network"]);
    const t: Transport = async () => {
      throw new Error("ECONNRESET 93.184.215.14:443");
    };
    const { d } = deps({ transport: t });
    const r = await call(relayed({ url: AGENT }), d);
    assert.deepEqual(r.json, { ok: false, reason: "network" });
    assert.ok(reasons.has(String(r.json?.reason)));
    assert.ok(!r.text.includes("93.184"), "the error text is not echoed");
  });

  // ── Task F: the sample agent's answer (its EXACT URL only, in-process) ──
  const anyHost: Resolver = async () => [v(PUBLIC4)];
  const sampleRun = async (body: Record<string, unknown>, answer = '{"answer":"Page content from the network."}', status = 200) => {
    const sent: Sent[] = [];
    const { d, limiter } = deps({ resolver: anyHost, transport: transportOf(status, [answer], sent) }, sent);
    const r = await call(relayed(body), d);
    return { r, sent, limiter, question: sent[0] ? (JSON.parse(sent[0].body) as { question: string }).question : undefined };
  };
  await run("F presence: the sample's exact URL → its preset question + the script's answer, in-process (nothing fetched)", async () => {
    const { r, sent } = await sampleRun({ url: SAMPLE_AGENT_URL });
    assert.equal(r.status, 200);
    assert.deepEqual(r.json, { ok: true, ms: 0, fitsVoice: true, sample: { question: SAMPLE_QUESTIONS.fr.budget, answer: sampleAnswer(SAMPLE_QUESTIONS.fr.budget, "fr") } });
    assert.equal(sent.length, 0, "no HTTP hop: the sample route (and its per-IP limit) is never reached by a demo test");
    for (const l of ["fr", "en"] as const) {
      for (const id of SAMPLE_QUESTION_IDS) {
        const x = await sampleRun({ url: SAMPLE_AGENT_URL, language: l, question: id });
        const sample = x.r.json!.sample as { question: string; answer: string };
        assert.equal(sample.question, SAMPLE_QUESTIONS[l][id], `${l} ${id}: the chip's text`);
        assert.equal(sample.answer, sampleAnswer(SAMPLE_QUESTIONS[l][id], l), `${l} ${id}: the script's answer to it`);
      }
      // The salon's old chip ids (a tab opened before the deploy) are still answered, as today's nearest chip.
      for (const [old, now] of [["hours", "budget"], ["prices", "budget"], ["address", "budget"], ["booking", "milk"]] as const) {
        const x = await sampleRun({ url: SAMPLE_AGENT_URL, language: l, question: old as never });
        assert.equal(x.r.status, 200, `${l} legacy ${old}: answered`);
        assert.equal((x.r.json!.sample as { question: string }).question, SAMPLE_QUESTIONS[l][now], `${l} legacy ${old} → ${now}`);
      }
    }
    // Case-normalised host = the same URL.
    const up = await sampleRun({ url: SAMPLE_AGENT_URL.replace("aitamara.com", "AITAMARA.COM") });
    assert.ok(up.r.json!.sample, "a case-normalised host is the exact URL");
  });
  await run("F absence: near-miss URLs and other agents → fetched as today, NO text, the fixed question", async () => {
    const host = new URL(SAMPLE_AGENT_URL).hostname;
    for (const url of [
      `${SAMPLE_AGENT_URL}?x=1`,
      `${SAMPLE_AGENT_URL}/more`,
      `${SAMPLE_AGENT_URL}/`,
      SAMPLE_AGENT_URL.replace(host, `www.${host}`),
      SAMPLE_AGENT_URL.replace(host, "agent.example.com"),
      SAMPLE_AGENT_URL.replace("/sample-agent", "/agent-test"),
      AGENT,
    ]) {
      assert.equal(isSampleAgentUrl(new URL(url)), false, `${url}: not the exact URL`);
      const { r, question, sent } = await sampleRun({ url, question: "milk" });
      assert.equal(r.status, 200, url);
      assert.deepEqual(Object.keys(r.json!).sort(), ["fitsVoice", "ms", "ok"], `${url}: no sample field`);
      assert.doesNotMatch(r.text, /Page content|Salon|Example/, `${url}: nothing echoed`);
      assert.equal(sent.length, 1, `${url}: fetched, as today`);
      assert.equal(question, CLIENT_AGENT_TEST_QUESTIONS.fr, `${url}: the fixed test question, the chip ignored`);
    }
    // A redirect from a near miss: no text either.
    const redir = await sampleRun({ url: `${SAMPLE_AGENT_URL}?go=1` }, "", 302);
    assert.equal(redir.r.json!.ok, false);
    assert.equal("sample" in redir.r.json!, false);
  });
  await run("F: an unknown question id is refused (400) for any URL", async () => {
    for (const url of [SAMPLE_AGENT_URL, AGENT]) {
      const { r } = await sampleRun({ url, question: "anything" });
      assert.equal(r.status, 400, url);
      assert.deepEqual(r.json, { error: "invalid_body" });
    }
  });
  await run("F limits: the sample has its OWN per-IP bucket (20 / 10 min), no host / global count; others unchanged (both ways)", async () => {
    const { d, limiter } = deps({ resolver: anyHost });
    const count = (bucket: string) => limiter.calls.filter((c) => c.bucket === bucket).length;
    for (let i = 0; i < 20; i++) assert.equal((await call(relayed({ url: SAMPLE_AGENT_URL }), d)).status, 200, `sample click ${i + 1}`);
    const r21 = await call(relayed({ url: SAMPLE_AGENT_URL }), d);
    assert.equal(r21.status, 429, "the 21st click");
    assert.deepEqual(r21.json, { error: "sample_rate_limited" }, "its own code: the card shows its plain sentence");
    assert.ok(Number(r21.headers.get("retry-after")) > 0);
    assert.equal(count(PUBLIC_AGENT_TEST_LIMITS.sampleIp.bucket), 21);
    for (const b of [PUBLIC_AGENT_TEST_LIMITS.ip.bucket, PUBLIC_AGENT_TEST_LIMITS.host.bucket, PUBLIC_AGENT_TEST_LIMITS.global.bucket]) {
      assert.equal(count(b), 0, `${b}: the sample never counts there`);
    }
    // The same visitor's own-agent tests keep their full 5 (and count as today: ip + host + global).
    for (let i = 0; i < 5; i++) assert.equal((await call(relayed({ url: AGENT }), d)).status, 200, `own agent ${i + 1}`);
    const r6 = await call(relayed({ url: AGENT }), d);
    assert.equal(r6.status, 429);
    assert.deepEqual(r6.json, { error: "rate_limited" }, "the ordinary code for ordinary tests");
    assert.equal(count(PUBLIC_AGENT_TEST_LIMITS.host.bucket), 5, "own agent: counted per host");
    assert.equal(count(PUBLIC_AGENT_TEST_LIMITS.global.bucket), 5, "own agent: counted globally");
    // And the other way: exhausting the ordinary bucket leaves the sample's.
    const other = deps({ resolver: anyHost });
    for (let i = 0; i < 6; i++) await call(relayed({ url: AGENT }), other.d);
    assert.equal((await call(relayed({ url: SAMPLE_AGENT_URL }), other.d)).status, 200, "the sample still answers");
    assert.equal(PUBLIC_AGENT_TEST_LIMITS.sampleIp.perAccount, 20);
    assert.equal(PUBLIC_AGENT_TEST_LIMITS.sampleIp.windowMs, 10 * 60_000);
  });
  await run("F: the sample's limiter down → 503 (fails closed, like the others), nothing fetched", async () => {
    const sent: Sent[] = [];
    const { d } = deps({ consume: async () => { throw new Error("db down"); }, transport: transportOf(200, ['{"answer":"x"}'], sent) }, sent);
    const r = await call(relayed({ url: SAMPLE_AGENT_URL }), d);
    assert.equal(r.status, 503);
    assert.equal(sent.length, 0);
  });
  // ── The limits ──────────────────────────────────────────────────────
  await run("limits one IP to 5 tests per 10 minutes", async () => {
    const { d, limiter } = deps();
    for (let i = 0; i < 5; i++) assert.equal((await call(relayed({ url: AGENT }), d)).status, 200, `test ${i + 1}`);
    const r = await call(relayed({ url: AGENT }), d);
    assert.equal(r.status, 429);
    assert.deepEqual(r.json, { error: "rate_limited" });
    assert.ok(Number(r.headers.get("retry-after")) > 0);
    // Another IP is not limited.
    assert.equal((await call(relayed({ url: AGENT }, { clientIp: "198.51.100.8" }), d)).status, 200);
    // After 10 minutes, the first IP may test again.
    limiter.clock.now += 10 * 60_000;
    assert.equal((await call(relayed({ url: AGENT }), d)).status, 200);
  });
  await run("counts refused addresses against the IP limit (probing costs attempts)", async () => {
    const { d } = deps();
    for (let i = 0; i < 5; i++) await call(relayed({ url: `https://10.0.0.${i + 1}/` }), d);
    assert.equal((await call(relayed({ url: AGENT }), d)).status, 429);
  });
  await run("limits one target host to 10 tests per hour", async () => {
    const { d, limiter } = deps();
    for (let i = 0; i < 10; i++) {
      assert.equal((await call(relayed({ url: `${AGENT}?n=${i}` }, { clientIp: `198.51.100.${10 + i}` }), d)).status, 200, `test ${i + 1}`);
    }
    // Same host, any path, port or case: refused.
    for (const url of [AGENT, "https://AGENT.example.com:8443/other"]) {
      const r = await call(relayed({ url }, { clientIp: "198.51.100.99" }), d);
      assert.equal(r.status, 429, url);
    }
    // Another host is not limited.
    assert.equal((await call(relayed({ url: "https://other.example.com/ask" }, { clientIp: "198.51.100.98" }), d)).status, 200);
    limiter.clock.now += 60 * 60_000;
    assert.equal((await call(relayed({ url: AGENT }, { clientIp: "198.51.100.97" }), d)).status, 200);
  });
  await run("limits everyone together to 200 tests per hour, with one admin alert", async () => {
    const { d, alerts, limiter } = deps();
    const resolver = async (host: string) => [v(PUBLIC4)].filter(() => host.endsWith(".example.com"));
    d.resolver = resolver;
    for (let i = 0; i < 200; i++) {
      const r = await call(relayed({ url: `https://a${i}.example.com/ask` }, { clientIp: `198.51.${Math.floor(i / 200)}.${i % 250}` }), d);
      assert.equal(r.status, 200, `test ${i + 1}`);
    }
    const r = await call(relayed({ url: "https://late.example.com/ask" }, { clientIp: "198.51.100.200" }), d);
    assert.equal(r.status, 429);
    assert.deepEqual(r.json, { error: "rate_limited" });
    await new Promise((res) => setImmediate(res));
    assert.equal(alerts.length, 1, "the ceiling raised the alert");
    assert.equal(PUBLIC_AGENT_TEST_ALERT.dedupMs, 24 * 60 * 60_000, "at most one per day (alert ledger dedup)");
    assert.equal(limiter.ledgers.get(PUBLIC_AGENT_TEST_LIMITS.global.bucket)!.all.length, 200);
  });
  await run("the alert carries fixed text only", () => {
    const text = JSON.stringify(PUBLIC_AGENT_TEST_ALERT);
    assert.ok(!/\$\{|example\.com|\d+\.\d+\.\d+\.\d+/.test(text));
    const deps = readFileSync(path.join(ROOT, "lib/public-agent-test/deps.ts"), "utf8");
    assert.match(deps, /alertAdmins\(\{ \.\.\.PUBLIC_AGENT_TEST_ALERT \}\)/);
  });
  await run("the limits are 5 / 10 min per IP, 10 / hour per host, 200 / hour in all", () => {
    assert.deepEqual(
      [PUBLIC_AGENT_TEST_LIMITS.ip.perAccount, PUBLIC_AGENT_TEST_LIMITS.ip.windowMs, PUBLIC_AGENT_TEST_LIMITS.host.perAccount, PUBLIC_AGENT_TEST_LIMITS.host.windowMs, PUBLIC_AGENT_TEST_LIMITS.global.global, PUBLIC_AGENT_TEST_LIMITS.global.windowMs],
      [5, 600_000, 10, 3_600_000, 200, 3_600_000],
    );
  });
  await run("answers 503 when the limiter is down (fails closed, sends nothing)", async () => {
    const sent: Sent[] = [];
    const { d } = deps({ consume: async () => { throw new Error("db down"); }, transport: transportOf(200, ['{"answer":"ok"}'], sent) }, sent);
    const r = await call(relayed({ url: AGENT }), d);
    assert.equal(r.status, 503);
    assert.deepEqual(r.json, { error: "unavailable" });
    assert.equal(sent.length, 0);
  });

  // ── Source checks (backstops to the behavioural tests above) ─────────
  await run("the handler logs nothing", () => {
    for (const f of ["lib/public-agent-test/handler.ts", "lib/public-agent-test/deps.ts", "app/api/public/agent-test/route.ts"]) {
      const src = readFileSync(path.join(ROOT, f), "utf8");
      assert.doesNotMatch(src, /console\.|logEvent|logger/, f);
    }
  });
  await run("the route only wires the handler", () => {
    const src = readFileSync(path.join(ROOT, "app/api/public/agent-test/route.ts"), "utf8");
    assert.match(src, /handlePublicAgentTest\(req, publicAgentTestDeps\(\)\)/);
    assert.doesNotMatch(src, /export async function (GET|PUT|PATCH|DELETE)/);
  });

  console.log(`\n${names.length - failed}/${names.length} public agent test checks passed`);
  if (failed) process.exit(1);
}

void main();
