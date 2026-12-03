// SITE3: the REAL proxy.ts, driven with Next's testing utils
// (next/experimental/testing/server): the site header, the vox rewrite to
// /vox-site/<locale>/…, the direct /vox-site 404 and byte-identical
// behaviour for every other host. Mock hosts only (example.com).
// Run with:  npx tsx scripts/tests/proxy-site.test.ts

import assert from "node:assert/strict";
import { AsyncLocalStorage } from "node:async_hooks";

(globalThis as { AsyncLocalStorage?: unknown }).AsyncLocalStorage ??= AsyncLocalStorage;

const HOSTS = "reception=aitamara.example.com,www.aitamara.example.com;leads=leads.aitamara.example.com;vox=vox.aitamara.example.com";
const SECRET = "site3-mock-proxy-secret";
const RELAY = { "x-tamara-site-host": "vox.aitamara.example.com", "x-tamara-site-proxy-secret": SECRET };

async function main() {
  const { NextRequest } = await import("next/server");
  const { getRewrittenUrl, getRedirectUrl, isRewrite } = await import("next/experimental/testing/server");
  const proxy = (await import("../../proxy")).default;
  (await import("../../lib/relay-refusal")).setRelayRefusedAlertForTests(async () => undefined);

  // Railway hands the app an internal URL; the Host header carries the public host.
  const call = (path: string, host: string, extra: Record<string, string> = {}) =>
    proxy(new NextRequest(`http://localhost:8080${path}`, { headers: { host, "accept-language": "en", ...extra } }));
  // The request headers the app sees downstream (NextResponse request override).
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

  // ════ SITE_HOSTS set ════
  setEnv({ SITE_HOSTS: HOSTS, SITE_PROXY_SECRET: SECRET });

  // ── The vox host: the locale is settled, then the rewrite ──────────────
  for (const [path, locale, rest] of [
    ["/fr", "fr", ""],
    ["/en", "en", ""],
    ["/fr/pricing", "fr", "/pricing"],
    ["/en/a/b?x=1", "en", "/a/b?x=1"],
  ] as const) {
    for (const [label, res] of [
      ["the vox Host", await call(path, "vox.aitamara.example.com")],
      ["the relay", await call(path, "aitamara.example.com", RELAY)],
    ] as const) {
      assert.equal(res.status, 200, `${label} ${path}: no redirect`);
      assert.equal(res.headers.get("location"), null, `${label} ${path}: no Location (no 307 loop)`);
      assert.equal(isRewrite(res), true, `${label} ${path}: a rewrite`);
      const url = new URL(getRewrittenUrl(res)!);
      assert.equal(url.pathname + url.search, `/vox-site/${locale}${rest}`, `${label} ${path}: rewritten`);
      assert.equal(downstream(res, "x-tamara-site"), "vox", `${label} ${path}: the site header`);
      assert.equal(downstream(res, "x-next-intl-locale"), locale, `${label} ${path}: the next-intl locale`);
      assert.equal(downstream(res, "x-forwarded-host"), "vox.aitamara.example.com", `${label} ${path}: X-Forwarded-Host = the vox host`);
      assert.equal(res.headers.get("link"), null, `${label} ${path}: no hreflang Link to reception locales`);
      assert.ok(res.headers.get("strict-transport-security"), `${label} ${path}: security headers`);
    }
  }
  // The bare / and an unprefixed path: next-intl redirects ONCE, on the vox origin.
  for (const [label, res] of [
    ["the vox Host", await call("/", "vox.aitamara.example.com")],
    ["the relay", await call("/", "aitamara.example.com", RELAY)],
  ] as const) {
    assert.equal(res.status, 307, `${label} /: next-intl settles the locale`);
    assert.equal(getRedirectUrl(res), "https://vox.aitamara.example.com/en", `${label} /: Location on the vox origin (rewritten by the app)`);
    // Following it is a rewrite, not another redirect.
    const next = await call("/en", "vox.aitamara.example.com");
    assert.equal(isRewrite(next), true, `${label}: the redirect target is rewritten, no loop`);
  }
  // Auth.js's /login on vox lands on vox's own sign-in page, in ONE hop (no
  // locale → fr; scripts/tests/vox-auth-pages.test.ts covers the rule).
  assert.equal(getRedirectUrl(await call("/login", "vox.aitamara.example.com")), "https://vox.aitamara.example.com/fr/connexion");
  // Hebrew is not a vox locale: neither the path, the cookie nor the browser language reaches /he.
  assert.equal(
    getRedirectUrl(await call("/", "vox.aitamara.example.com", { "accept-language": "he", cookie: "NEXT_LOCALE=he" })),
    "https://vox.aitamara.example.com/fr",
  );
  // SITE5: /he on vox → /fr (scripts/tests/proxy-site5.test.ts covers the rule).
  assert.equal(getRedirectUrl(await call("/he", "vox.aitamara.example.com")), "https://vox.aitamara.example.com/fr");
  // A public file on the vox host is served as is.
  {
    const res = await call("/icon.svg", "vox.aitamara.example.com");
    assert.equal(isRewrite(res), false);
    assert.equal(res.headers.get("location"), null);
  }

  // ── /vox-site from outside → 404, on ANY host ──────────────────────────
  for (const path of ["/vox-site", "/vox-site/fr", "/vox-site/en/pricing", "/VOX-SITE/fr", "/vox%2Dsite/fr", "/vox-site/"]) {
    for (const [host, extra] of [
      ["aitamara.example.com", {}],
      ["aitamara.example.com", { "x-tamara-site": "vox" }],
      ["vox.aitamara.example.com", {}],
      ["vox.aitamara.example.com", { "x-tamara-site": "vox" }],
      ["aitamara.example.com", { ...RELAY, "x-tamara-site": "vox" }],
      ["unknown.example.org", {}],
    ] as const) {
      const res = await call(path, host, extra);
      assert.equal(res.status, 404, `${host} ${path} ${JSON.stringify(extra)} → 404`);
      assert.equal(isRewrite(res), false, `${host} ${path}: never the vox tree`);
      assert.equal(downstream(res, "x-tamara-site"), undefined, `${host} ${path}: nothing forwarded`);
    }
  }

  // ── The reception host: untouched, an incoming x-tamara-site is stripped ─
  for (const extra of [{ "x-tamara-site": "vox" } as Record<string, string>, { "x-tamara-site": "vox", "x-tamara-site-host": "aitamara.example.com", "x-tamara-site-proxy-secret": SECRET }]) {
    const res = await call("/fr", "aitamara.example.com", extra);
    assert.equal(isRewrite(res), false, "reception /fr: not rewritten");
    assert.equal(res.status, 200);
    assert.equal(downstream(res, "x-tamara-site"), "reception", `x-tamara-site: vox sent to reception /fr → reception (${Object.keys(extra).length} headers)`);
    const dash = await call("/dashboard", "aitamara.example.com", extra);
    assert.equal(downstream(dash, "x-tamara-site"), "reception", "reception /dashboard → reception");
  }
  {
    // A forged relay pair (wrong secret) cannot reach vox, nor reception:
    // refused 421, nothing forwarded (scripts/tests/relay-refusal.test.ts).
    const res = await call("/fr", "aitamara.example.com", { ...RELAY, "x-tamara-site-proxy-secret": "wrong", "x-tamara-site": "vox" });
    assert.equal(res.status, 421);
    assert.equal(isRewrite(res), false);
    assert.equal(downstream(res, "x-tamara-site"), undefined);
  }
  {
    // A client-set X-Forwarded-Host is overwritten with the allow-listed host.
    const res = await call("/dashboard", "aitamara.example.com", { "x-forwarded-host": "vox.aitamara.example.com" });
    assert.equal(downstream(res, "x-forwarded-host"), "aitamara.example.com");
    assert.equal(downstream(res, "x-forwarded-proto"), "https");
    assert.equal(downstream(res, "x-tamara-site"), "reception");
  }
  {
    // The vox host: an incoming x-tamara-site is overwritten with the resolved value.
    const res = await call("/fr", "vox.aitamara.example.com", { "x-tamara-site": "reception" });
    assert.equal(downstream(res, "x-tamara-site"), "vox");
  }
  {
    // Reception's / keeps today's redirect, on the reception origin.
    const res = await call("/", "aitamara.example.com");
    assert.equal(getRedirectUrl(res), "https://aitamara.example.com/en");
    // Leads (SITE10): closed until SITES_LIVE names it → 404, nothing forwarded.
    delete process.env.SITES_LIVE;
    const closed = await call("/fr", "leads.aitamara.example.com");
    assert.equal(closed.status, 404, "leads not live: 404");
    assert.equal(downstream(closed, "x-tamara-site"), undefined);
    // Live: no rewrite, just the header.
    process.env.SITES_LIVE = "leads";
    const leads = await call("/fr", "leads.aitamara.example.com");
    assert.equal(isRewrite(leads), false);
    assert.equal(downstream(leads, "x-tamara-site"), "leads");
    delete process.env.SITES_LIVE;
  }
  {
    // An unknown host: today's behaviour, its headers untouched but x-tamara-site.
    const res = await call("/dashboard", "unknown.example.org", { "x-forwarded-host": "x.example.net", "x-tamara-site": "vox" });
    assert.equal(downstream(res, "x-forwarded-host"), "x.example.net", "an unknown host's X-Forwarded-Host is left as is");
    assert.equal(downstream(res, "x-tamara-site"), "reception");
  }

  // ════ SITE_HOSTS unset: today, plus the site header (always reception) ════
  setEnv({ SITE_HOSTS: undefined, SITE_PROXY_SECRET: undefined });
  {
    const res = await call("/fr", "vox.aitamara.example.com", { "x-tamara-site": "vox", ...RELAY });
    assert.equal(isRewrite(res), false, "unset: the vox host is not rewritten");
    assert.equal(downstream(res, "x-tamara-site"), "reception", "unset: x-tamara-site: vox → reception");
    assert.equal(downstream(res, "x-forwarded-host"), undefined, "unset: X-Forwarded-Host untouched");
    assert.ok(res.headers.get("link"), "unset: next-intl's Link header as today");
    assert.equal(getRedirectUrl(await call("/", "aitamara.example.com")), "http://localhost/en", "unset: today's redirect (no X-Forwarded-Host, port stripped)");
    assert.equal(
      getRedirectUrl(await call("/", "aitamara.example.com", { "x-forwarded-host": "aitamara.example.com", "x-forwarded-proto": "https", "x-forwarded-port": "8080" })),
      "https://aitamara.example.com/en",
      "unset: today's port strip",
    );
    assert.equal((await call("/vox-site/fr", "aitamara.example.com", { "x-tamara-site": "vox" })).status, 404, "unset: /vox-site still 404");
    const dash = await call("/dashboard", "aitamara.example.com", { "x-tamara-site": "vox" });
    assert.equal(downstream(dash, "x-tamara-site"), "reception");
  }

  console.log("proxy-site: ok");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
