// Auth.js's sign-in / error page (auth.ts pages: one static "/login") lands
// on each SITE's own page: on vox, proxy.ts maps /login and /<locale>/login to
// SIGN_IN_PATH.vox (/<locale>/connexion), query kept; reception and leads are
// untouched. Checked in both auth modes (AUTH_URL set: one origin; SITE_HOSTS
// set + AUTH_URL unset: per host). Mock hosts only (example.com).
// Run with:  npx tsx scripts/tests/vox-auth-pages.test.ts

import assert from "node:assert/strict";
import { AsyncLocalStorage } from "node:async_hooks";

(globalThis as { AsyncLocalStorage?: unknown }).AsyncLocalStorage ??= AsyncLocalStorage;

const VOX = "vox.aitamara.example.com";
const RECEPTION = "aitamara.example.com";
const LEADS = "leads.aitamara.example.com";
const HOSTS = `reception=${RECEPTION};leads=${LEADS};vox=${VOX}`;
const NO_VOX = `reception=${RECEPTION};leads=${LEADS}`;
const SECRET = "voxauth-mock-proxy-secret";
const RELAY = { "x-tamara-site-host": VOX, "x-tamara-site-proxy-secret": SECRET };
const AUTH_URL_MOCK = `https://${RECEPTION}`;

async function main() {
  const { NextRequest } = await import("next/server");
  const { getRewrittenUrl, getRedirectUrl, isRewrite } = await import("next/experimental/testing/server");
  const proxy = (await import("../../proxy")).default;
  const { SIGN_IN_PATH, signInPath } = await import("../../lib/auth/sign-in-path");
  const { siteRedirect } = await import("../../lib/auth/site-auth");

  const call = (path: string, host: string, extra: Record<string, string> = {}) =>
    proxy(new NextRequest(`http://localhost:8080${path}`, { headers: { host, "accept-language": "en", ...extra } }));
  const setEnv = (env: Record<string, string | undefined>) => {
    for (const [k, v] of Object.entries(env)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  };
  const fingerprint = (res: Awaited<ReturnType<typeof call>>) => ({
    status: res.status,
    location: res.headers.get("location"),
    rewrite: isRewrite(res) ? getRewrittenUrl(res) : null,
    headers: [...res.headers.entries()].sort(),
  });

  // ── The constant ──────────────────────────────────────────────────────
  assert.equal(SIGN_IN_PATH.vox("fr"), "/fr/connexion");
  assert.equal(SIGN_IN_PATH.vox("en"), "/en/connexion");
  assert.equal(SIGN_IN_PATH.reception(), "/login");
  assert.equal(SIGN_IN_PATH.reception("he"), "/he/login");
  assert.equal(signInPath("vox", "en"), "/en/connexion");
  assert.equal(signInPath("vox", "he"), "/fr/connexion", "vox has no he: fr");
  assert.equal(signInPath("vox", "fr"), "/fr/connexion");
  for (const l of ["fr", "he", "en"]) {
    assert.equal(signInPath("reception", l), `/${l}/login`, `reception ${l}: today's path`);
    assert.equal(signInPath("leads", l), `/${l}/login`, `leads ${l}: reception's path`);
  }
  console.log("ok: SIGN_IN_PATH per site and locale");

  // ── The "exists" notice (lib/auth/google-sign-in.ts) per site ─────────
  // The DB suites drive googleSignIn itself; here the exact string it builds.
  const notice = (site: "reception" | "leads" | "vox", locale: string) => `${signInPath(site, locale)}?notice=exists`;
  assert.equal(notice("reception", "en"), "/en/login?notice=exists", "reception: byte-identical to before");
  assert.equal(notice("leads", "fr"), "/fr/login?notice=exists");
  assert.equal(notice("vox", "en"), "/en/connexion?notice=exists");
  assert.equal(notice("vox", "he"), "/fr/connexion?notice=exists");
  console.log("ok: the exists notice lands on each site's sign-in page");

  // The vox redirect cases: [request path, expected Location path].
  const CASES: [string, string][] = [
    ["/login", "/fr/connexion"],
    ["/login/", "/fr/connexion"],
    ["/fr/login", "/fr/connexion"],
    ["/en/login", "/en/connexion"],
    ["/he/login", "/fr/connexion"],
    ["/login?callbackUrl=%2Fen%2Fcompte%2Fagents", "/fr/connexion?callbackUrl=%2Fen%2Fcompte%2Fagents"],
    ["/login?error=OAuthAccountNotLinked", "/fr/connexion?error=OAuthAccountNotLinked"],
    [
      "/login?callbackUrl=https%3A%2F%2Fvox.aitamara.example.com%2Fen&error=AccessDenied",
      "/fr/connexion?callbackUrl=https%3A%2F%2Fvox.aitamara.example.com%2Fen&error=AccessDenied",
    ],
    ["/en/login?notice=exists", "/en/connexion?notice=exists"],
    ["/he/login?error=Configuration&x=1", "/fr/connexion?error=Configuration&x=1"],
  ];
  const RECEPTION_PATHS = ["/login", "/login?error=OAuthAccountNotLinked", "/fr/login", "/en/login?callbackUrl=%2Fdashboard", "/he/login?notice=exists"];

  for (const [mode, authUrl] of [
    ["AUTH_URL set", AUTH_URL_MOCK],
    ["per-host (AUTH_URL unset)", undefined],
  ] as const) {
    setEnv({ SITE_HOSTS: HOSTS, SITE_PROXY_SECRET: SECRET, SITES_LIVE: "vox,leads", AUTH_URL: authUrl, NEXTAUTH_URL: undefined });

    // ── vox: one 307 to /<locale>/connexion, query kept ─────────────────
    for (const [path, expected] of CASES) {
      for (const [label, res] of [
        ["vox Host", await call(path, VOX)],
        ["relayed", await call(path, RECEPTION, RELAY)],
      ] as const) {
        assert.equal(res.status, 307, `${mode} ${label} ${path}: 307`);
        assert.equal(getRedirectUrl(res), `https://${VOX}${expected}`, `${mode} ${label} ${path}: → ${expected}`);
        assert.ok(res.headers.get("strict-transport-security"), `${mode} ${label} ${path}: security headers`);
      }
      // The target itself is not redirected again (it is the vox rewrite).
      const next = await call(expected, VOX);
      assert.equal(next.headers.get("location"), null, `${mode} ${expected}: no second hop`);
      assert.equal(isRewrite(next), true, `${mode} ${expected}: the vox rewrite`);
    }
    // A document request carrying a session cookie (here a broken one: no
    // signed-in read): the 307 is unchanged and writes no session cookie.
    for (const [path, expected] of CASES) {
      const res = await call(path, VOX, { cookie: "__Secure-authjs.session-token=mock-broken", "sec-fetch-dest": "document", "sec-fetch-mode": "navigate" });
      assert.equal(res.status, 307, `${mode} ${path} with a session cookie: 307`);
      assert.equal(getRedirectUrl(res), `https://${VOX}${expected}`, `${mode} ${path} with a session cookie: same Location`);
      assert.ok(!res.headers.getSetCookie().some((c) => /authjs\.session-token/.test(c)), `${mode} ${path}: no session Set-Cookie on the 307`);
    }
    // Paths that only look like /login stay on vox's normal routing.
    for (const path of ["/fr/login-help", "/fr/compte/login", "/fr/connexion"]) {
      const res = await call(path, VOX);
      assert.notEqual(res.status, 307, `${mode} vox ${path}: not the sign-in redirect`);
    }

    // ── reception and leads: identical to a deployment without vox ─────
    // With vox absent from SITE_HOSTS the new rule cannot fire, so that is
    // today's response for these sites.
    const withVox = [];
    for (const p of RECEPTION_PATHS) {
      withVox.push(fingerprint(await call(p, RECEPTION)));
      withVox.push(fingerprint(await call(p, LEADS)));
    }
    setEnv({ SITE_HOSTS: NO_VOX });
    let i = 0;
    for (const p of RECEPTION_PATHS) {
      assert.deepEqual(withVox[i++], fingerprint(await call(p, RECEPTION)), `${mode} reception ${p}: identical`);
      assert.deepEqual(withVox[i++], fingerprint(await call(p, LEADS)), `${mode} leads ${p}: identical`);
    }
    setEnv({ SITE_HOSTS: HOSTS });
    for (const p of ["/login", "/login?error=OAuthAccountNotLinked"]) {
      const res = await call(p, RECEPTION);
      assert.equal(res.headers.get("location"), null, `${mode} reception ${p}: no redirect (app/login settles the locale)`);
      assert.equal(isRewrite(res), false, `${mode} reception ${p}: no rewrite`);
    }
    console.log(`ok: ${mode}: vox /login → /<locale>/connexion, reception + leads untouched`);
  }

  // SITE_HOSTS unset: no request is vox, nothing fires (today).
  setEnv({ SITE_HOSTS: undefined, SITE_PROXY_SECRET: undefined, SITES_LIVE: undefined, AUTH_URL: AUTH_URL_MOCK });
  for (const p of ["/login", "/fr/login?error=x"]) {
    const res = await call(p, VOX);
    assert.notEqual(getRedirectUrl(res) ?? "", `https://${VOX}/fr/connexion`, `SITE_HOSTS unset ${p}: inert`);
    assert.ok(!(res.headers.get("location") ?? "").includes("connexion"), `SITE_HOSTS unset ${p}: inert`);
  }
  console.log("ok: SITE_HOSTS unset: inert");

  // ── The open-redirect guard still holds (siteRedirect) ───────────────
  const perHost = { SITE_HOSTS: HOSTS } as const;
  const baseUrl = `https://${VOX}`;
  assert.equal(siteRedirect({ url: "/fr/connexion?notice=exists", baseUrl }, perHost), `${baseUrl}/fr/connexion?notice=exists`);
  for (const evil of ["https://evil.example.net/fr/connexion", "//evil.example.net/x", "/\\evil.example.net", `https://${RECEPTION}/en/login`]) {
    assert.equal(siteRedirect({ url: evil, baseUrl }, perHost), baseUrl, `per-host: ${evil} refused`);
  }
  // AUTH_URL mode: Auth.js's default (another origin → baseUrl).
  const pinned = { SITE_HOSTS: HOSTS, AUTH_URL: AUTH_URL_MOCK } as const;
  const rBase = AUTH_URL_MOCK;
  assert.equal(siteRedirect({ url: "/en/login?notice=exists", baseUrl: rBase }, pinned), `${rBase}/en/login?notice=exists`);
  assert.equal(siteRedirect({ url: "https://evil.example.net/x", baseUrl: rBase }, pinned), rBase, "AUTH_URL: another origin refused");
  console.log("ok: a callbackUrl to another origin is still refused");

  console.log("vox-auth-pages: ok");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
