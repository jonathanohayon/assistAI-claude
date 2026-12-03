// SITE5: host routing in the REAL proxy.ts (next/experimental/testing/server):
// www → apex (308), vox /he → /fr (one 307), reception /connect + /sales →
// their own site once SITES_LIVE names it (308). Every rule is inert with
// SITE_HOSTS unset. Mock hosts only (example.com).
// Run with:  npx tsx scripts/tests/proxy-site5.test.ts

import assert from "node:assert/strict";
import { AsyncLocalStorage } from "node:async_hooks";

(globalThis as { AsyncLocalStorage?: unknown }).AsyncLocalStorage ??= AsyncLocalStorage;

const HOSTS = "reception=aitamara.example.com,www.aitamara.example.com;leads=leads.aitamara.example.com;vox=vox.aitamara.example.com";
const NO_LEADS = "reception=aitamara.example.com,www.aitamara.example.com;vox=vox.aitamara.example.com";
const SECRET = "site5-mock-proxy-secret";
const RELAY = { "x-tamara-site-host": "vox.aitamara.example.com", "x-tamara-site-proxy-secret": SECRET };

async function main() {
  const { NextRequest } = await import("next/server");
  const { getRewrittenUrl, getRedirectUrl, isRewrite } = await import("next/experimental/testing/server");
  const proxy = (await import("../../proxy")).default;
  (await import("../../lib/relay-refusal")).setRelayRefusedAlertForTests(async () => undefined);

  const call = (path: string, host: string, extra: Record<string, string> = {}) =>
    proxy(new NextRequest(`http://localhost:8080${path}`, { headers: { host, "accept-language": "en", ...extra } }));
  const downstream = (res: Response, name: string) => {
    const overridden = (res.headers.get("x-middleware-override-headers") ?? "").split(",");
    return overridden.includes(name) ? res.headers.get(`x-middleware-request-${name}`) : undefined;
  };
  const setEnv = (env: Record<string, string | undefined>) => {
    for (const [k, v] of Object.entries(env)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  };
  // A comparable fingerprint of a proxy response (status, Location, rewrite, headers).
  const fingerprint = (res: Awaited<ReturnType<typeof call>>) => ({
    status: res.status,
    location: res.headers.get("location"),
    rewrite: isRewrite(res) ? getRewrittenUrl(res) : null,
    headers: [...res.headers.entries()].sort(),
  });

  // Requests exercised by the inert check (SITE_HOSTS unset).
  const SAMPLE: [string, string, Record<string, string>][] = [
    ["/fr", "www.aitamara.example.com", {}],
    ["/fr/pricing?x=1", "www.aitamara.example.com", {}],
    ["/dashboard", "www.aitamara.example.com", {}],
    ["/he", "vox.aitamara.example.com", {}],
    ["/he/pricing?x=1", "vox.aitamara.example.com", {}],
    ["/he", "aitamara.example.com", RELAY],
    ["/fr/connect", "aitamara.example.com", {}],
    ["/connect", "aitamara.example.com", {}],
    ["/he/sales?x=1", "aitamara.example.com", {}],
    ["/en/connect/a", "www.aitamara.example.com", {}],
  ];
  // The baseline: SITE_HOSTS unset, with and without SITES_LIVE (it alone changes nothing).
  setEnv({ SITE_HOSTS: undefined, SITE_PROXY_SECRET: undefined, SITES_LIVE: undefined });
  const baseline = [];
  for (const [p, h, e] of SAMPLE) baseline.push(fingerprint(await call(p, h, e)));

  // ════ SITE_HOSTS set ════
  setEnv({ SITE_HOSTS: HOSTS, SITE_PROXY_SECRET: SECRET, SITES_LIVE: undefined });

  // ── 1. www → apex ───────────────────────────────────────────────────────
  for (const path of ["/", "/fr", "/he/pricing", "/en/a/b?x=1&y=2", "/dashboard?tab=calls", "/login", "/icon.svg"]) {
    const res = await call(path, "www.aitamara.example.com");
    assert.equal(res.status, 308, `www ${path}: 308`);
    assert.equal(getRedirectUrl(res), `https://aitamara.example.com${path}`, `www ${path}: same path + query on the apex`);
    assert.ok(res.headers.get("strict-transport-security"), `www ${path}: security headers`);
    assert.equal(downstream(res, "x-tamara-site"), undefined, `www ${path}: nothing forwarded`);
  }
  {
    // The port and the case of Host do not matter.
    const res = await call("/fr?x=1", "WWW.aitamara.example.com:8080");
    assert.equal(res.status, 308);
    assert.equal(getRedirectUrl(res), "https://aitamara.example.com/fr?x=1");
  }
  for (const path of ["/fr", "/dashboard", "/fr/pricing?x=1"]) {
    const res = await call(path, "aitamara.example.com");
    assert.notEqual(res.status, 308, `apex ${path}: no www redirect`);
    assert.equal(res.headers.get("location"), null, `apex ${path}: no Location`);
  }
  {
    // A relayed vox request is never redirected by the www rule (nor any SITE5 rule but vox /he).
    const res = await call("/fr", "www.aitamara.example.com", RELAY);
    assert.equal(res.status, 200, "relayed via www: no redirect");
    assert.equal(isRewrite(res), true, "relayed via www: the vox rewrite");
    assert.equal(new URL(getRewrittenUrl(res)!).pathname, "/vox-site/fr");
    // A forged relay (wrong secret) is refused 421 before any rule: no SITE5
    // rule fires, no rewrite (scripts/tests/relay-refusal.test.ts).
    const forged = await call("/fr", "www.aitamara.example.com", { ...RELAY, "x-tamara-site-proxy-secret": "wrong" });
    assert.equal(forged.status, 421, "a forged relay: 421");
    assert.equal(forged.headers.get("location"), null, "a forged relay: no redirect");
    assert.equal(isRewrite(forged), false, "a forged relay: not the vox tree");
  }
  {
    // An unknown host: no rule.
    const res = await call("/fr", "unknown.example.org");
    assert.equal(res.headers.get("location"), null);
  }

  // ── 2. vox /he → /fr ────────────────────────────────────────────────────
  for (const [path, expected] of [
    ["/he", "/fr"],
    ["/he/", "/fr/"],
    ["/he/pricing", "/fr/pricing"],
    ["/he/a/b", "/fr/a/b"],
    ["/he?x=1", "/fr?x=1"],
    ["/he/pricing?x=1&y=2", "/fr/pricing?x=1&y=2"],
  ] as const) {
    for (const [label, res] of [
      ["the vox Host", await call(path, "vox.aitamara.example.com")],
      ["the relay", await call(path, "aitamara.example.com", RELAY)],
    ] as const) {
      assert.equal(res.status, 307, `${label} ${path}: 307`);
      assert.equal(getRedirectUrl(res), `https://vox.aitamara.example.com${expected}`, `${label} ${path}: → ${expected}`);
      // ONE redirect: the target is served (rewritten), never a second hop nor /fr/he.
      const next = await call(expected, "vox.aitamara.example.com");
      assert.equal(next.headers.get("location"), null, `${label} ${path}: the target does not redirect again`);
      assert.equal(isRewrite(next), true, `${label} ${path}: the target is rewritten`);
      assert.doesNotMatch(getRewrittenUrl(next)!, /\/he(\/|$|\?)/, `${label} ${path}: no /fr/he`);
    }
  }
  // /hello is not /he.
  assert.equal(getRedirectUrl(await call("/hello", "vox.aitamara.example.com")), "https://vox.aitamara.example.com/en/hello");
  for (const path of ["/fr", "/en", "/fr/pricing", "/en/a?x=1"]) {
    const res = await call(path, "vox.aitamara.example.com");
    assert.equal(res.headers.get("location"), null, `vox ${path}: unchanged`);
    assert.equal(isRewrite(res), true, `vox ${path}: still the rewrite`);
  }
  {
    // /he on reception is reception's Hebrew: unchanged.
    const res = await call("/he", "aitamara.example.com");
    assert.equal(res.status, 200, "reception /he: served");
    assert.equal(res.headers.get("location"), null, "reception /he: no redirect");
    assert.equal(downstream(res, "x-tamara-site"), "reception");
  }

  // ── 3. /connect + /sales, once their site is live ──────────────────────
  const CONNECT = [
    ["/fr/connect", "https://vox.aitamara.example.com/fr"],
    ["/en/connect", "https://vox.aitamara.example.com/en"],
    ["/he/connect", "https://vox.aitamara.example.com/fr"],
    ["/fr/connect/setup?x=1", "https://vox.aitamara.example.com/fr/setup?x=1"],
    ["/connect", "https://vox.aitamara.example.com/"],
    ["/connect/setup", "https://vox.aitamara.example.com/setup"],
  ] as const;
  const SALES = [
    ["/fr/sales", "https://leads.aitamara.example.com/fr"],
    ["/he/sales?x=1", "https://leads.aitamara.example.com/he?x=1"],
    ["/en/sales/demo", "https://leads.aitamara.example.com/en/demo"],
    ["/sales", "https://leads.aitamara.example.com/"],
  ] as const;
  const notMoved = async (path: string, label: string) => {
    const res = await call(path, "aitamara.example.com");
    const loc = res.headers.get("location");
    assert.ok(loc === null || new URL(loc).host === "aitamara.example.com", `${label} ${path}: stays on reception (${loc})`);
    assert.notEqual(res.status, 308, `${label} ${path}: no 308`);
  };
  // SITES_LIVE unset (today): nothing moves.
  for (const [path] of [...CONNECT, ...SALES]) await notMoved(path, "SITES_LIVE unset");
  // SITES_LIVE=vox: /connect moves, /sales stays.
  setEnv({ SITES_LIVE: "vox" });
  for (const [path, expected] of CONNECT) {
    const res = await call(path, "aitamara.example.com");
    assert.equal(res.status, 308, `live vox ${path}: 308`);
    assert.equal(getRedirectUrl(res), expected, `live vox ${path}: → ${expected}`);
  }
  for (const [path] of SALES) await notMoved(path, "SITES_LIVE=vox");
  // /connected, /salesforce are other paths.
  for (const path of ["/fr/connected", "/fr/salesforce", "/fr/pricing"]) await notMoved(path, "live vox");
  // www + /connect: www → apex first (then the apex moves it).
  assert.equal(getRedirectUrl(await call("/fr/connect", "www.aitamara.example.com")), "https://aitamara.example.com/fr/connect");
  // Only on reception: /connect on the vox host is vox's own path.
  assert.notEqual(getRedirectUrl(await call("/fr/connect", "vox.aitamara.example.com")) ?? "", "https://vox.aitamara.example.com/fr");
  // SITES_LIVE=leads: /sales moves, /connect stays.
  setEnv({ SITES_LIVE: " Leads " });
  for (const [path, expected] of SALES) {
    const res = await call(path, "aitamara.example.com");
    assert.equal(res.status, 308, `live leads ${path}: 308`);
    assert.equal(getRedirectUrl(res), expected, `live leads ${path}: → ${expected}`);
  }
  for (const [path] of CONNECT) await notMoved(path, "SITES_LIVE=leads");
  // Both live.
  setEnv({ SITES_LIVE: "vox,leads" });
  assert.equal(getRedirectUrl(await call("/fr/connect", "aitamara.example.com")), "https://vox.aitamara.example.com/fr");
  assert.equal(getRedirectUrl(await call("/fr/sales", "aitamara.example.com")), "https://leads.aitamara.example.com/fr");
  // A live site missing from SITE_HOSTS: no redirect.
  setEnv({ SITE_HOSTS: NO_LEADS });
  for (const [path] of SALES) await notMoved(path, "leads not in SITE_HOSTS");
  assert.equal(getRedirectUrl(await call("/fr/connect", "aitamara.example.com")), "https://vox.aitamara.example.com/fr");
  // Garbage in SITES_LIVE: ignored.
  setEnv({ SITE_HOSTS: HOSTS, SITES_LIVE: "bogus,,reception2" });
  for (const [path] of [...CONNECT, ...SALES]) await notMoved(path, "SITES_LIVE garbage");

  // ── SITE3 guarantees still hold ─────────────────────────────────────────
  setEnv({ SITES_LIVE: "vox,leads" });
  for (const [path, host] of [["/vox-site/fr", "www.aitamara.example.com"], ["/vox-site/he", "vox.aitamara.example.com"], ["/vox-site/fr", "aitamara.example.com"]] as const) {
    assert.equal((await call(path, host, { "x-tamara-site": "vox" })).status, 404, `${host} ${path}: still 404`);
  }
  assert.equal(downstream(await call("/fr", "aitamara.example.com", { "x-tamara-site": "vox" }), "x-tamara-site"), "reception");

  // ════ SITE_HOSTS unset: byte-identical, whatever SITES_LIVE says ════
  for (const live of [undefined, "vox,leads"]) {
    setEnv({ SITE_HOSTS: undefined, SITE_PROXY_SECRET: undefined, SITES_LIVE: live });
    for (let i = 0; i < SAMPLE.length; i++) {
      const [p, h, e] = SAMPLE[i];
      assert.deepEqual(fingerprint(await call(p, h, e)), baseline[i], `unset (SITES_LIVE=${live}) ${h} ${p}: identical`);
    }
    const www = await call("/fr", "www.aitamara.example.com");
    assert.equal(www.headers.get("location"), null, "unset: www is not redirected");
    // Unset, the vox host is reception: /he is reception's Hebrew, served as today.
    const he = await call("/he", "vox.aitamara.example.com");
    assert.equal(he.headers.get("location"), null, "unset: vox /he is not redirected");
    assert.equal(he.status, 200);
  }
  // Invalid SITE_HOSTS behaves as unset.
  setEnv({ SITE_HOSTS: "reception=aitamara.example.com;bogus=x.example.com", SITES_LIVE: "vox" });
  const errors: unknown[] = [];
  const origError = console.error;
  console.error = (...a: unknown[]) => void errors.push(a);
  try {
    for (let i = 0; i < SAMPLE.length; i++) {
      const [p, h, e] = SAMPLE[i];
      assert.deepEqual(fingerprint(await call(p, h, e)), baseline[i], `invalid SITE_HOSTS ${h} ${p}: identical`);
    }
  } finally {
    console.error = origError;
  }

  console.log("proxy-site5: ok");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
