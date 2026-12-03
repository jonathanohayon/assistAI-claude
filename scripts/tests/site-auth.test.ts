// SITE3: the auth origin follows the site, through the REAL Auth.js route
// handlers (auth-handlers.ts → auth.ts): the Google redirect_uri, the
// post-sign-in redirect (callback-url) and the cookies, per host; the
// open-redirect guard; AUTH_URL keeps pinning while set; byte-identical with
// SITE_HOSTS unset. Google is never called: the OIDC discovery request is
// answered by a stub fetch. Mock hosts and secrets only (example.com).
// Run with:  npx tsx scripts/tests/site-auth.test.ts

import assert from "node:assert/strict";
import { AsyncLocalStorage } from "node:async_hooks";

(globalThis as { AsyncLocalStorage?: unknown }).AsyncLocalStorage ??= AsyncLocalStorage;

process.env.AUTH_SECRET = "site3-mock-auth-secret";
process.env.GOOGLE_CLIENT_ID = "site3-mock-client-id";
process.env.GOOGLE_CLIENT_SECRET = "site3-mock-client-secret";
delete process.env.DATABASE_URL;

const HOSTS = "reception=aitamara.example.com,www.aitamara.example.com;leads=leads.aitamara.example.com;vox=vox.aitamara.example.com";
const SECRET = "site3-mock-proxy-secret";
const RELAY = { "x-tamara-site-host": "vox.aitamara.example.com", "x-tamara-site-proxy-secret": SECRET };
const BASE = "/api/admin/auth";

// The OIDC discovery document Auth.js asks Google for (never the network).
const realFetch = globalThis.fetch;
globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  if (url === "https://accounts.google.com/.well-known/openid-configuration") {
    return new Response(
      JSON.stringify({
        issuer: "https://accounts.google.com",
        authorization_endpoint: "https://accounts.google.com/o/oauth2/v2/auth",
        token_endpoint: "https://oauth2.googleapis.com/token",
        jwks_uri: "https://www.googleapis.com/oauth2/v3/certs",
        code_challenge_methods_supported: ["S256"],
      }),
      { headers: { "content-type": "application/json" } },
    );
  }
  throw new Error(`unexpected fetch in test: ${url} ${init?.method ?? "GET"}`);
}) as typeof fetch;

const setEnv = (env: Record<string, string | undefined>) => {
  for (const [k, v] of Object.entries(env)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
};

async function main() {
  const { NextRequest } = await import("next/server");
  const { GET, POST } = await import("../../auth-handlers");
  const { siteRedirect, withSiteAuthOrigin, perHostAuth } = await import("../../lib/auth/site-auth");
  const { setRelayRefusedAlertForTests } = await import("../../lib/relay-refusal");
  let relayAlerts = 0;
  setRelayRefusedAlertForTests(async () => void relayAlerts++);

  // Railway hands the app an internal URL; the Host header carries the public host.
  const req = (method: "GET" | "POST", path: string, host: string, extra: Record<string, string> = {}, body?: string) =>
    new NextRequest(`http://localhost:8080${BASE}${path}`, {
      method,
      headers: { host, ...(body ? { "content-type": "application/x-www-form-urlencoded" } : {}), ...extra },
      body,
    });
  const cookiePairs = (res: Response) => res.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
  const cookieValue = (res: Response, suffix: string) => {
    const c = res.headers.getSetCookie().find((x) => x.split("=")[0].endsWith(suffix));
    return c ? decodeURIComponent(c.split(";")[0].split("=").slice(1).join("=")) : undefined;
  };
  const noDomain = (res: Response, label: string) => {
    const set = res.headers.getSetCookie();
    assert.ok(set.length > 0, `${label}: cookies are set`);
    for (const c of set) assert.doesNotMatch(c, /;\s*domain=/i, `${label}: host-only cookie (no Domain): ${c.split("=")[0]}`);
  };

  /** csrf → POST signin/google; returns the redirect to Google and the cookies set. */
  async function googleSignIn(host: string, extra: Record<string, string> = {}, callbackUrl = "/dashboard") {
    const csrfRes = await GET(req("GET", "/csrf", host, extra));
    assert.equal(csrfRes.status, 200);
    const { csrfToken } = (await csrfRes.json()) as { csrfToken: string };
    noDomain(csrfRes, `${host} csrf`);
    const res = await POST(
      req("POST", "/signin/google", host, { ...extra, cookie: cookiePairs(csrfRes) }, new URLSearchParams({ csrfToken, callbackUrl }).toString()),
    );
    assert.equal(res.status, 302, `${host}: signin/google redirects`);
    const location = new URL(res.headers.get("location")!);
    return {
      res,
      csrfRes,
      location,
      redirectUri: location.searchParams.get("redirect_uri"),
      // Auth.js re-sets callback-url only when it changes (the csrf call set the default).
      callback: cookieValue(res, "authjs.callback-url") ?? cookieValue(csrfRes, "authjs.callback-url"),
    };
  }

  // ════ Per-host mode: SITE_HOSTS set, AUTH_URL unset ════
  setEnv({ SITE_HOSTS: HOSTS, SITE_PROXY_SECRET: SECRET, AUTH_URL: undefined, NEXTAUTH_URL: undefined });
  assert.equal(perHostAuth(), true);
  assert.equal(perHostAuth({ SITE_HOSTS: "vox=vox.aitamara.example.com" }), false, "SITE_HOSTS without reception: per-host auth stays off");
  for (const [label, host, extra, origin] of [
    ["reception", "aitamara.example.com", {}, "https://aitamara.example.com"],
    ["vox (real Host)", "vox.aitamara.example.com", {}, "https://vox.aitamara.example.com"],
    ["vox (relay)", "aitamara.example.com", RELAY, "https://vox.aitamara.example.com"],
    ["leads", "leads.aitamara.example.com", {}, "https://leads.aitamara.example.com"],
    ["an unknown host → reception's origin (as AUTH_URL did)", "unknown.example.org", {}, "https://aitamara.example.com"],
    ["a spoofed X-Forwarded-Host is ignored", "aitamara.example.com", { "x-forwarded-host": "vox.aitamara.example.com" }, "https://aitamara.example.com"],
  ] as const) {
    const g = await googleSignIn(host, extra);
    assert.equal(g.location.origin, "https://accounts.google.com", `${label}: to Google`);
    assert.equal(g.redirectUri, `${origin}${BASE}/callback/google`, `${label}: the Google redirect_uri`);
    assert.equal(g.callback, `${origin}/dashboard`, `${label}: the post-sign-in redirect`);
    noDomain(g.res, label);
    assert.ok(g.res.headers.getSetCookie().some((c) => c.startsWith("__Secure-authjs.pkce.code_verifier=")), `${label}: secure cookies (https origin)`);
  }

  // ── A refused relay claim: 421 before any Auth.js handler, never reception ──
  {
    const { "x-tamara-site-host": _rh, ...secretOnly } = RELAY;
    void _rh;
    const { "x-tamara-site-proxy-secret": _rs, ...hostOnly } = RELAY;
    void _rs;
    for (const [label, extra] of [
      ["a wrong secret", { ...RELAY, "x-tamara-site-proxy-secret": "wrong" }],
      ["no secret", hostOnly],
      ["a secret without the relayed host", secretOnly],
      ["a wrong secret without the relayed host", { "x-tamara-site-proxy-secret": "wrong" }],
    ] as const) {
      for (const r of [req("GET", "/csrf", "aitamara.example.com", extra), req("GET", "/session", "aitamara.example.com", extra)]) {
        const res = await GET(r);
        assert.equal(res.status, 421, `${label} ${r.nextUrl.pathname}: 421`);
        assert.equal(await res.text(), "", `${label}: empty body`);
        assert.equal(res.headers.getSetCookie().length, 0, `${label}: no cookie`);
        assert.equal(res.headers.get("cache-control"), "no-store", `${label}: no-store`);
      }
      const post = await POST(req("POST", "/signin/google", "aitamara.example.com", extra, new URLSearchParams({ csrfToken: "x", callbackUrl: "/dashboard" }).toString()));
      assert.equal(post.status, 421, `${label} POST signin: 421`);
      assert.equal(post.headers.get("location"), null, `${label}: no redirect to Google`);
    }
    assert.ok(relayAlerts >= 1, "a refusal notes the alert");
    // The handler never runs on a refusal, in every mode (AUTH_URL pinned too).
    setEnv({ AUTH_URL: "https://aitamara.example.com" });
    let ran = false;
    const res = await withSiteAuthOrigin((async () => ((ran = true), new Response("x"))) as never)(
      req("GET", "/session", "aitamara.example.com", { ...RELAY, "x-tamara-site-proxy-secret": "wrong" }),
    );
    assert.equal(res.status, 421);
    assert.equal(ran, false, "the handler never runs");
    setEnv({ AUTH_URL: undefined });
  }

  // ── The open-redirect guard ─────────────────────────────────────────────
  for (const evil of [
    "https://evil.example.net/steal",
    "//evil.example.net/steal",
    "/\\evil.example.net/steal",
    "https://aitamara.example.com/dashboard", // another site's origin, from vox
    "http://vox.aitamara.example.com/dashboard", // the right host, the wrong scheme
    "javascript:alert(1)",
  ]) {
    const g = await googleSignIn("vox.aitamara.example.com", {}, evil);
    assert.equal(g.callback, "https://vox.aitamara.example.com", `refused: ${evil}`);
  }
  assert.equal((await googleSignIn("vox.aitamara.example.com", {}, "https://vox.aitamara.example.com/a?b=1")).callback, "https://vox.aitamara.example.com/a?b=1", "the site's own absolute URL is kept");

  // ── siteRedirect alone ──────────────────────────────────────────────────
  const on = { SITE_HOSTS: HOSTS };
  assert.equal(siteRedirect({ url: "/dashboard", baseUrl: "https://vox.aitamara.example.com" }, on), "https://vox.aitamara.example.com/dashboard");
  assert.equal(siteRedirect({ url: "https://evil.example.net", baseUrl: "https://vox.aitamara.example.com" }, on), "https://vox.aitamara.example.com");
  assert.equal(
    siteRedirect({ url: "/dashboard", baseUrl: "https://unknown.example.org" }, on),
    "https://aitamara.example.com/dashboard",
    "a baseUrl outside the allow-list → reception's origin",
  );
  assert.equal(siteRedirect({ url: "/x", baseUrl: "http://localhost:8080" }, on), "https://aitamara.example.com/x");
  assert.equal(siteRedirect({ url: "/x", baseUrl: "https://vox.aitamara.example.com:8443" }, on), "https://aitamara.example.com/x", "a port is not the site origin");

  // ════ Ops step 2: SITE_HOSTS set, AUTH_URL still set → AUTH_URL pins, as today ════
  setEnv({ AUTH_URL: "https://aitamara.example.com" });
  assert.equal(perHostAuth(), false);
  for (const [host, extra] of [["vox.aitamara.example.com", {}], ["aitamara.example.com", RELAY]] as const) {
    const g = await googleSignIn(host, extra, "https://evil.example.net");
    assert.equal(g.redirectUri, `https://aitamara.example.com${BASE}/callback/google`, "AUTH_URL still pins the redirect_uri");
    assert.equal(g.callback, "https://aitamara.example.com", "Auth.js's default guard");
  }

  // ════ SITE_HOSTS unset: byte-identical to today ════
  setEnv({ SITE_HOSTS: undefined, SITE_PROXY_SECRET: undefined, AUTH_URL: "https://aitamara.example.com" });
  {
    // The wrapper hands the handler the very same request object.
    let seen: unknown;
    const spy = async (r: unknown) => ((seen = r), new Response(null));
    const r = req("GET", "/session", "vox.aitamara.example.com", RELAY);
    await withSiteAuthOrigin(spy as never)(r);
    assert.equal(seen, r, "unset: the request is passed through untouched");
    setEnv({ AUTH_URL: undefined });
    const r2 = req("GET", "/session", "vox.aitamara.example.com", RELAY);
    await withSiteAuthOrigin(spy as never)(r2);
    assert.equal(seen, r2, "unset and AUTH_URL unset: untouched too");
    setEnv({ AUTH_URL: "https://aitamara.example.com" });
    // The redirect callback is Auth.js's default, verbatim.
    for (const [url, baseUrl] of [
      ["/x", "https://aitamara.example.com"],
      ["https://aitamara.example.com/y", "https://aitamara.example.com"],
      ["https://evil.example.net", "https://aitamara.example.com"],
      ["//evil.example.net", "https://aitamara.example.com"],
    ]) {
      const expected = url.startsWith("/") ? `${baseUrl}${url}` : new URL(url).origin === baseUrl ? url : baseUrl;
      assert.equal(siteRedirect({ url, baseUrl }, {}), expected, `unset: default redirect for ${url}`);
    }
    assert.throws(() => siteRedirect({ url: "not a url", baseUrl: "https://aitamara.example.com" }, {}), "unset: same throw as the default");
  }
  for (const [host, extra] of [["vox.aitamara.example.com", {}], ["aitamara.example.com", RELAY], ["aitamara.example.com", {}]] as const) {
    const g = await googleSignIn(host, extra);
    assert.equal(g.redirectUri, `https://aitamara.example.com${BASE}/callback/google`, "unset: AUTH_URL as now");
    assert.equal(g.callback, "https://aitamara.example.com/dashboard");
    noDomain(g.res, "unset");
  }

  globalThis.fetch = realFetch;
  console.log("site-auth: ok");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
