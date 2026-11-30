// Sliding session, the unit half (the end-to-end half, with a real Postgres
// and a fixed clock: scripts/tests/session-renewal-db.test.ts):
//   - which requests / responses may renew (lib/auth/session-renewal.ts);
//   - a request WITHOUT a session cookie never reaches a session read (the
//     worker and the crons call /api/* without one; /api is outside the
//     proxy matcher anyway: proxy-matcher.test.ts);
//   - only the session cookie is forwarded, only for a signed-in read; a
//     refused read or a failing one forwards nothing (fail open);
//   - the REAL proxy: no Set-Cookie without a session cookie, on every host;
//     a broken session cookie neither renews nor clears, and the vox CSP /
//     reset-page headers stay;
//   - the in-page keep-alive throttle (lib/auth/session-keepalive.ts).
// Mock hosts / secrets only (example.com).
// Run with:  npx tsx scripts/tests/session-renewal.test.ts

import assert from "node:assert/strict";
import { AsyncLocalStorage } from "node:async_hooks";

(globalThis as { AsyncLocalStorage?: unknown }).AsyncLocalStorage ??= AsyncLocalStorage;

const HOSTS = "reception=aitamara.example.com,www.aitamara.example.com;leads=leads.aitamara.example.com;vox=vox.aitamara.example.com";
const SECRET = "renewal-mock-proxy-secret";
const RELAY = { "x-tamara-site-host": "vox.aitamara.example.com", "x-tamara-site-proxy-secret": SECRET };
const SESSION = "__Secure-authjs.session-token";

async function main() {
  const { NextRequest, NextResponse } = await import("next/server");
  const { hasSessionCookie, isRenewableRequest, isRenewableResponse, renewSession } = await import("../../lib/auth/session-renewal");
  const { SESSION_PING_EVERY_MS, SESSION_PING_PATH, shouldPingSession } = await import("../../lib/auth/session-keepalive");

  const req = (path: string, init: { method?: string; headers?: Record<string, string> } = {}) =>
    new NextRequest(`http://localhost:8080${path}`, { method: init.method ?? "GET", headers: { host: "aitamara.example.com", ...init.headers } });
  const DOC = { "sec-fetch-dest": "document", "sec-fetch-mode": "navigate" };
  const withSession = (extra: Record<string, string> = {}) => ({ cookie: `${SESSION}=mock-token`, ...DOC, ...extra });

  // ── The session cookie, in every form Auth.js writes it ──────────────────
  for (const name of ["authjs.session-token", "__Secure-authjs.session-token", "__Secure-authjs.session-token.0", "authjs.session-token.1"]) {
    assert.equal(hasSessionCookie(req("/dashboard", { headers: { cookie: `${name}=x` } })), true, `${name}: a session cookie`);
  }
  for (const name of ["NEXT_LOCALE", "authjs.csrf-token", "__Host-authjs.csrf-token", "authjs.callback-url", "x-authjs.session-token"]) {
    assert.equal(hasSessionCookie(req("/dashboard", { headers: { cookie: `${name}=x` } })), false, `${name}: not a session cookie`);
  }
  console.log("ok: the session cookie names");

  // ── Which requests renew ─────────────────────────────────────────────────
  for (const path of ["/dashboard", "/dashboard/calls", "/fr", "/fr/dashboard", "/admin", "/admin/users/x", "/login"]) {
    assert.equal(isRenewableRequest(req(path, { headers: withSession() })), true, `GET ${path} with a session: renews`);
    assert.equal(
      isRenewableRequest(req(path, { headers: { cookie: `${SESSION}=x`, accept: "text/html,application/xhtml+xml,*/*;q=0.8" } })),
      true,
      `GET ${path}, no Fetch Metadata, Accept HTML: renews`,
    );
  }
  for (const [label, r] of [
    ["no session cookie (a visitor, the worker, a cron)", req("/dashboard")],
    ["only other cookies", req("/dashboard", { headers: { cookie: "NEXT_LOCALE=fr; authjs.csrf-token=x" } })],
    ["an API route", req("/api/cron/monitor", { headers: withSession() })],
    ["the auth endpoints", req("/api/admin/auth/session", { headers: withSession() })],
    ["/api itself", req("/api", { headers: withSession() })],
    ["a static chunk", req("/_next/static/chunks/a.js", { headers: withSession() })],
    ["an optimised image", req("/_next/image", { headers: withSession() })],
    ["a public file", req("/icon.svg", { headers: withSession() })],
    ["robots.txt", req("/robots.txt", { headers: withSession() })],
    // Next strips RSC / Next-Router-Prefetch before the proxy: a client
    // navigation and a <Link> prefetch both reach it as a plain fetch.
    ["a fetch (RSC navigation or <Link> prefetch, as the proxy sees it)", req("/dashboard", { headers: withSession({ "sec-fetch-dest": "empty", "sec-fetch-mode": "cors", accept: "*/*" }) })],
    ["no Fetch Metadata, no HTML Accept", req("/dashboard", { headers: { cookie: `${SESSION}=x`, accept: "*/*" } })],
    ["an iframe", req("/dashboard", { headers: withSession({ "sec-fetch-dest": "iframe" }) })],
    ["a browser prefetch (Purpose)", req("/dashboard", { headers: withSession({ purpose: "prefetch" }) })],
    ["a browser prefetch (Sec-Purpose)", req("/dashboard", { headers: withSession({ "sec-purpose": "prefetch" }) })],
    ["a browser prerender (Sec-Purpose)", req("/dashboard", { headers: withSession({ "sec-purpose": "prefetch;prerender" }) })],
    ["a server action (POST)", req("/fr/login", { method: "POST", headers: withSession({ "next-action": "abc" }) })],
    ["a HEAD", req("/dashboard", { method: "HEAD", headers: withSession() })],
  ] as const) {
    assert.equal(isRenewableRequest(r), false, `${label}: no renewal`);
  }
  console.log("ok: only GET document requests of a signed-in user renew");

  // ── Which responses renew ────────────────────────────────────────────────
  assert.equal(isRenewableResponse(NextResponse.next()), true, "next(): renews");
  assert.equal(isRenewableResponse(NextResponse.rewrite(new URL("http://localhost:8080/vox-site/fr"))), true, "a rewrite: renews");
  assert.equal(isRenewableResponse(NextResponse.redirect("https://vox.aitamara.example.com/fr", 308)), false, "a redirect: none");
  assert.equal(isRenewableResponse(NextResponse.redirect("https://aitamara.example.com/fr", 307)), false, "a 307: none");
  assert.equal(isRenewableResponse(new NextResponse(null, { status: 404 })), false, "a 404: none");
  console.log("ok: only a served page renews (no redirect, no 404)");

  // ── renewSession with a spy reader ───────────────────────────────────────
  type Read = { signedIn: boolean; setCookies: string[] };
  const spy = (result: Read | Error) => {
    const calls: Headers[] = [];
    const read = async (h: Headers) => {
      calls.push(h);
      if (result instanceof Error) throw result;
      return result;
    };
    return { calls, read };
  };
  const RENEWED = `${SESSION}=new-token; Path=/; Expires=Thu, 01 Jan 2099 00:00:00 GMT; HttpOnly; Secure; SameSite=Lax`;
  {
    // A request without a session cookie: the reader (and its import / DB read) never runs.
    const s = spy({ signedIn: true, setCookies: [RENEWED] });
    let built = 0;
    const res = await renewSession(req("/dashboard"), () => (built++, new Headers()), NextResponse.next(), s.read);
    assert.equal(s.calls.length, 0, "no cookie: no session read");
    assert.equal(built, 0, "no cookie: not even the downstream headers are built");
    assert.deepEqual(res.headers.getSetCookie(), [], "no cookie: no Set-Cookie");
  }
  {
    // The reader gets the DOWNSTREAM headers, and the renewed cookie is appended.
    const s = spy({ signedIn: true, setCookies: [RENEWED, "authjs.csrf-token=zzz; Path=/", "other=1; Path=/"] });
    const downstream = new Headers({ "x-forwarded-host": "vox.aitamara.example.com", "x-forwarded-proto": "https", cookie: `${SESSION}=mock-token` });
    const base = NextResponse.next();
    base.headers.append("set-cookie", "NEXT_LOCALE=fr; Path=/");
    const res = await renewSession(req("/dashboard", { headers: withSession() }), () => downstream, base, s.read);
    assert.equal(s.calls.length, 1, "one session read");
    assert.equal(s.calls[0], downstream, "read with the downstream headers");
    assert.deepEqual(res.headers.getSetCookie(), ["NEXT_LOCALE=fr; Path=/", RENEWED], "only the session cookie is added, the rest kept");
  }
  {
    // Chunked session cookies are forwarded whole.
    const chunks = [`${SESSION}.0=a; Path=/`, `${SESSION}.1=b; Path=/`];
    const res = await renewSession(req("/dashboard", { headers: withSession() }), () => new Headers(), NextResponse.next(), spy({ signedIn: true, setCookies: chunks }).read);
    assert.deepEqual(res.headers.getSetCookie(), chunks, "every chunk");
  }
  {
    // A refused session (callbacks.jwt returned null): Auth.js would clear the
    // cookie; the proxy forwards NOTHING (no renewal, no clearing).
    const cleared = `${SESSION}=; Path=/; Expires=Thu, 01 Jan 1970 00:00:00 GMT; HttpOnly; Secure; SameSite=Lax`;
    const s = spy({ signedIn: false, setCookies: [cleared] });
    const res = await renewSession(req("/dashboard", { headers: withSession() }), () => new Headers(), NextResponse.next(), s.read);
    assert.equal(s.calls.length, 1, "refused: read once");
    assert.deepEqual(res.headers.getSetCookie(), [], "refused: no Set-Cookie at all");
  }
  {
    // A failing read (a database blip): fail open, the page is served untouched.
    const res = await renewSession(req("/dashboard", { headers: withSession() }), () => new Headers(), NextResponse.next(), spy(new Error("db down")).read);
    assert.equal(res.status, 200, "fail open: served");
    assert.deepEqual(res.headers.getSetCookie(), [], "fail open: no Set-Cookie");
  }
  for (const res of [NextResponse.redirect("https://vox.aitamara.example.com/fr", 308), new NextResponse(null, { status: 404 })]) {
    const s = spy({ signedIn: true, setCookies: [RENEWED] });
    const out = await renewSession(req("/connect", { headers: withSession() }), () => new Headers(), res, s.read);
    assert.equal(s.calls.length, 0, `${res.status}: no session read`);
    assert.deepEqual(out.headers.getSetCookie(), [], `${res.status}: no Set-Cookie`);
  }
  console.log("ok: renewSession reads once with the downstream headers, forwards only a signed-in renewal, fails open");

  // ── The REAL proxy ────────────────────────────────────────────────────────
  const proxy = (await import("../../proxy")).default;
  const { VOX_PAGE_HEADERS } = await import("../../lib/vox-headers");
  const { RESET_PAGE_HEADERS } = await import("../../lib/password-reset/page-headers");
  const { RESET_PASSWORD_PATH } = await import("../../lib/password-reset/policy");
  const call = (path: string, host: string, extra: Record<string, string> = {}) =>
    proxy(new NextRequest(`http://localhost:8080${path}`, { headers: { host, "accept-language": "fr", ...DOC, ...extra } }));
  const sessionCookies = (res: Response) => res.headers.getSetCookie().filter((c) => /^(?:__Secure-)?authjs\.session-token/.test(c));
  const setEnv = (env: Record<string, string | undefined>) => {
    for (const [k, v] of Object.entries(env)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  };

  for (const [mode, env] of [
    ["per-host (SITE_HOSTS set, AUTH_URL unset)", { SITE_HOSTS: HOSTS, SITE_PROXY_SECRET: SECRET, SITES_LIVE: "leads", AUTH_URL: undefined }],
    ["AUTH_URL set", { SITE_HOSTS: HOSTS, SITE_PROXY_SECRET: SECRET, SITES_LIVE: "leads", AUTH_URL: "https://aitamara.example.com" }],
    ["SITE_HOSTS unset", { SITE_HOSTS: undefined, SITE_PROXY_SECRET: undefined, SITES_LIVE: undefined, AUTH_URL: "https://aitamara.example.com" }],
  ] as const) {
    setEnv({ ...env, AUTH_SECRET: "renewal-mock-auth-secret" });
    for (const [label, host, extra, path] of [
      ["reception", "aitamara.example.com", {}, "/dashboard"],
      ["leads", "leads.aitamara.example.com", {}, "/dashboard"],
      ["vox", "vox.aitamara.example.com", {}, "/fr/dashboard"],
      ["vox (relay)", "aitamara.example.com", RELAY, "/fr/dashboard"],
    ] as const) {
      // Without a session cookie: never a session cookie in the response.
      const anon = await call(path, host, extra);
      assert.deepEqual(sessionCookies(anon), [], `${mode}, ${label}: no session cookie without one`);
      // A broken session cookie: the real Auth.js read refuses it; the proxy
      // neither renews nor clears, and still serves the page.
      const broken = await call(path, host, { ...extra, cookie: `${SESSION}=not-a-jwt; authjs.session-token=not-a-jwt` });
      assert.deepEqual(sessionCookies(broken), [], `${mode}, ${label}: a broken session neither renews nor clears`);
      assert.ok(broken.status < 300, `${mode}, ${label}: still served`);
    }
    if (env.SITE_HOSTS) {
      // The vox strict CSP stays on a vox response that went through the renewal path.
      for (const extra of [{}, RELAY]) {
        const host = Object.keys(extra).length ? "aitamara.example.com" : "vox.aitamara.example.com";
        const res = await call("/fr/dashboard", host, { ...extra, cookie: `${SESSION}=not-a-jwt` });
        for (const [k, v] of Object.entries(VOX_PAGE_HEADERS)) assert.equal(res.headers.get(k), v, `${mode}: vox ${k} kept`);
      }
    }
    // The reset page's stricter headers stay with a session cookie present.
    const reset = await call(RESET_PASSWORD_PATH.reception, "aitamara.example.com", { cookie: `${SESSION}=not-a-jwt` });
    for (const [k, v] of Object.entries(RESET_PAGE_HEADERS)) assert.equal(reset.headers.get(k), v, `${mode}: reset ${k} kept`);
  }
  console.log("ok: the real proxy sets no session cookie without a valid session, on every host, in every mode; vox / reset headers kept");

  // ── The in-page keep-alive throttle ──────────────────────────────────────
  assert.equal(SESSION_PING_PATH, "/api/admin/auth/session", "Auth.js's session endpoint under auth.ts basePath");
  assert.ok(SESSION_PING_EVERY_MS < 60 * 60 * 1000 / 2, "pings well within the 1 h idle limit");
  assert.equal(shouldPingSession(1_000_000, 1_000_000), false, "just pinged: no");
  assert.equal(shouldPingSession(1_000_000 + SESSION_PING_EVERY_MS - 1, 1_000_000), false, "before the interval: no");
  assert.equal(shouldPingSession(1_000_000 + SESSION_PING_EVERY_MS, 1_000_000), true, "at the interval: yes");
  console.log("ok: the keep-alive pings on activity at most every 10 min");

  console.log("session-renewal: ok");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
