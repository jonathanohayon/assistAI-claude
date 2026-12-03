// A request that CLAIMS the vox relay with a wrong or missing secret (or a
// secret without a relayed host) is REFUSED while SITE_PROXY_SECRET is set:
// the REAL proxy.ts answers 421 (empty, no-store, security headers, nothing
// served), the /api site resolution (currentSite) throws instead of
// answering "reception", and one alert is noted. SITE_PROXY_SECRET unset →
// byte-identical to main (fixtures/relay421-proxy-main.json). The alert's
// once-a-day ledger is covered by relay-refusal-db.test.ts.
// Mock hosts and secrets only (example.com).
// Run with:  npx tsx scripts/tests/relay-refusal.test.ts

import assert from "node:assert/strict";
import { AsyncLocalStorage } from "node:async_hooks";
import { readFileSync } from "node:fs";

(globalThis as { AsyncLocalStorage?: unknown }).AsyncLocalStorage ??= AsyncLocalStorage;
delete process.env.DATABASE_URL;

import type { Fingerprint } from "./lib/relay421-proxy-probe";

const HOSTS = "reception=aitamara.example.com,www.aitamara.example.com;leads=leads.aitamara.example.com;vox=vox.aitamara.example.com";
const SECRET = "relay421-mock-proxy-secret";
const VOX = "vox.aitamara.example.com";
const WRONG = "relay421-mock-wrong-secret";
const PAIR = { "x-tamara-site-host": VOX, "x-tamara-site-proxy-secret": SECRET };
const FIXTURE = new URL("./fixtures/relay421-proxy-main.json", import.meta.url);

const setEnv = (env: Record<string, string | undefined>) => {
  for (const [k, v] of Object.entries(env)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
};

async function main() {
  const { NextRequest } = await import("next/server");
  const { getRewrittenUrl, isRewrite } = await import("next/experimental/testing/server");
  const proxy = (await import("../../proxy")).default;
  const { relayClaimInvalid, resolveSite } = await import("../../lib/site-resolve");
  const { siteOfHeaders } = await import("../../lib/auth/account-lookup");
  const { RELAY_REFUSED_ALERT, RelayClaimRefusedError, noteRelayRefused, setRelayRefusedAlertForTests } = await import("../../lib/relay-refusal");
  const { probe } = await import("./lib/relay421-proxy-probe");

  let alerts = 0;
  setRelayRefusedAlertForTests(async () => void alerts++);

  const call = (path: string, host: string, extra: Record<string, string> = {}, method = "GET") =>
    proxy(new NextRequest(`http://localhost:8080${path}`, { method, headers: { host, "accept-language": "en", ...extra } }));

  const CLAIMS: [string, Record<string, string>][] = [
    ["a wrong secret", { ...PAIR, "x-tamara-site-proxy-secret": WRONG }],
    ["a longer secret", { ...PAIR, "x-tamara-site-proxy-secret": `${SECRET}x` }],
    ["an empty secret", { ...PAIR, "x-tamara-site-proxy-secret": "" }],
    ["the relayed host, no secret", { "x-tamara-site-host": VOX }],
    ["the right secret, no relayed host", { "x-tamara-site-proxy-secret": SECRET }],
    ["a wrong secret, no relayed host", { "x-tamara-site-proxy-secret": WRONG }],
    ["the right secret, an empty relayed host", { ...PAIR, "x-tamara-site-host": " " }],
  ];

  // ════ SITE_PROXY_SECRET set ════
  setEnv({ SITE_HOSTS: HOSTS, SITE_PROXY_SECRET: SECRET, SITES_LIVE: "vox" });

  // ── The verdict (lib/site-resolve.ts, the only reader of the pair) ──────
  for (const [label, h] of CLAIMS) assert.equal(relayClaimInvalid(new Headers(h)), true, `${label}: invalid`);
  assert.equal(relayClaimInvalid(new Headers(PAIR)), false, "the right pair: valid");
  assert.equal(relayClaimInvalid(new Headers({ host: "aitamara.example.com" })), false, "no relay header: not a claim");
  for (const [label, h] of CLAIMS) {
    assert.equal(relayClaimInvalid(new Headers(h), { SITE_HOSTS: HOSTS }), false, `SITE_PROXY_SECRET unset, ${label}: ignored`);
    assert.equal(relayClaimInvalid(new Headers(h), { SITE_HOSTS: HOSTS, SITE_PROXY_SECRET: "" }), false, `SITE_PROXY_SECRET empty, ${label}: ignored`);
  }
  console.log("ok: relayClaimInvalid: wrong / missing secret, a lone secret, an empty host → invalid; unset → never");

  // ── The proxy: 421, nothing served ──────────────────────────────────────
  for (const [label, h] of CLAIMS) {
    for (const host of ["aitamara.example.com", "www.aitamara.example.com", VOX, "unknown.example.org"]) {
      for (const path of ["/", "/fr", "/en/pricing", "/dashboard", "/login", "/fr/signup", "/icon.svg", "/vox-site/fr"]) {
        for (const method of ["GET", "POST"]) {
          const res = await call(path, host, { ...h, cookie: "authjs.session-token=mock" }, method);
          const what = `${label} ${method} ${host}${path}`;
          assert.equal(res.status, 421, `${what}: 421`);
          assert.equal(await res.text(), "", `${what}: empty body, no reception HTML`);
          assert.equal(isRewrite(res), false, `${what}: no rewrite`);
          assert.equal(res.headers.get("location"), null, `${what}: no redirect`);
          assert.equal(res.headers.getSetCookie().length, 0, `${what}: no cookie (no session read)`);
          assert.equal(res.headers.get("cache-control"), "no-store", `${what}: no-store`);
          assert.equal(res.headers.get("strict-transport-security"), "max-age=63072000; includeSubDomains", `${what}: HSTS`);
          assert.equal(res.headers.get("content-security-policy"), "upgrade-insecure-requests", `${what}: CSP`);
          assert.deepEqual(
            [...res.headers.keys()].filter((k) => k.startsWith("x-middleware")),
            [],
            `${what}: nothing forwarded (no next(), no request override)`,
          );
        }
      }
    }
  }
  console.log("ok: proxy: every bad relay claim → 421, empty, no-store, security headers, no rewrite / redirect / cookie / forward");

  // ── One alert across two refused requests (the in-process throttle; the
  //    day-long ledger dedup is relay-refusal-db.test.ts) ─────────────────
  setRelayRefusedAlertForTests(async () => void alerts++);
  alerts = 0;
  assert.equal((await call("/fr", "aitamara.example.com", CLAIMS[0][1])).status, 421);
  assert.equal((await call("/dashboard", "aitamara.example.com", CLAIMS[3][1])).status, 421);
  await new Promise((r) => setImmediate(r));
  assert.equal(alerts, 1, "two refusals → one alert attempt");
  // A failing sender never throws into the request.
  setRelayRefusedAlertForTests(async () => {
    throw new Error("mock alert failure");
  });
  await noteRelayRefused();
  assert.equal((await call("/fr", "aitamara.example.com", CLAIMS[0][1])).status, 421, "a failing alert: still 421");
  setRelayRefusedAlertForTests(async () => void alerts++);
  console.log("ok: two refusals → one alert attempt; a failing alert never breaks the refusal");

  // ── The alert carries no header value, no secret, no IP, no header name ─
  const text = JSON.stringify(RELAY_REFUSED_ALERT);
  for (const leak of [SECRET, WRONG, VOX, "aitamara.example.com", "203.0.113.66", "x-tamara", "x-forwarded"]) {
    assert.ok(!text.toLowerCase().includes(leak.toLowerCase()), `the alert never names ${leak}`);
  }
  assert.equal(RELAY_REFUSED_ALERT.key, "relay_secret_invalid");
  assert.equal(RELAY_REFUSED_ALERT.severity, "warning");
  assert.equal(RELAY_REFUSED_ALERT.dedupMs, 24 * 60 * 60 * 1000, "one per day");
  console.log("ok: the alert: relay_secret_invalid, warning, one per day, fixed text with no request value");

  // ── The right pair: vox as today ────────────────────────────────────────
  {
    const res = await call("/fr", "aitamara.example.com", PAIR);
    assert.equal(res.status, 200);
    assert.equal(isRewrite(res), true);
    assert.equal(new URL(getRewrittenUrl(res)!).pathname, "/vox-site/fr", "the right secret: the vox tree");
  }
  // ── No relay header: resolved by Host, as today ─────────────────────────
  {
    const res = await call("/fr", "aitamara.example.com");
    assert.equal(res.status, 200);
    assert.equal(isRewrite(res), false, "reception, by Host");
    assert.equal(new URL(getRewrittenUrl(await call("/fr", VOX))!).pathname, "/vox-site/fr", "the vox Host: vox");
  }
  console.log("ok: the right pair → vox; no relay header → by Host, as today");

  // ── /api (outside the proxy): currentSite() refuses instead of "reception" ─
  for (const [label, h] of CLAIMS) {
    assert.throws(() => siteOfHeaders(new Headers({ host: "aitamara.example.com", ...h })), RelayClaimRefusedError, `/api ${label}: refused`);
    // resolveSite itself still says reception: the refusal is the callers' job.
    assert.equal(resolveSite(new Headers({ host: "aitamara.example.com", ...h })).site, "reception");
  }
  assert.equal(siteOfHeaders(new Headers({ host: "aitamara.example.com", ...PAIR })), "vox", "/api: the right pair → vox");
  assert.equal(siteOfHeaders(new Headers({ host: VOX })), "vox", "/api: no relay header → by Host");
  assert.equal(siteOfHeaders(new Headers({ host: "aitamara.example.com" })), "reception");
  setEnv({ SITE_PROXY_SECRET: undefined });
  for (const [label, h] of CLAIMS) {
    assert.equal(siteOfHeaders(new Headers({ host: "aitamara.example.com", ...h })), "reception", `/api unset, ${label}: ignored, as today`);
  }
  console.log("ok: /api: a bad relay claim throws RelayClaimRefusedError (never reception); unset → as today");

  // ════ Byte-identical to main: SITE_PROXY_SECRET unset (every relay
  //      variant), and set with no relay header ════
  await new Promise((r) => setImmediate(r)); // the /api refusals' alert attempt settles first
  alerts = 0;
  const now = await probe(proxy);
  await new Promise((r) => setImmediate(r));
  const main = JSON.parse(readFileSync(FIXTURE, "utf8")) as Fingerprint[];
  assert.equal(now.length, main.length, "the same probe matrix");
  assert.ok(now.length >= 700, "the probe covers the matrix");
  for (let i = 0; i < now.length; i++) assert.deepEqual(now[i], main[i], `byte-identical to main: ${now[i].key}`);
  assert.equal(alerts, 0, "no alert outside a refusal");
  console.log(`ok: ${now.length} responses byte-identical to main (SITE_PROXY_SECRET unset with every relay variant; set with no relay header)`);

  console.log("relay-refusal: ok");
}

main().then(
  () => process.exit(0),
  (e) => {
    console.error(e);
    process.exit(1);
  },
);
