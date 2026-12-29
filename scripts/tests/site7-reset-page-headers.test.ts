// SITE7: the server's part of the password-reset page (the screen is V4):
//   1. the e-mail link's path IS lib/password-reset/policy.ts
//      RESET_PASSWORD_PATH, for each site and locale;
//   2. the REAL proxy.ts (next/experimental/testing/server) sets
//      Referrer-Policy: no-referrer and a CSP with no third-party script
//      (nor third-party connect / frame / form / base) on EVERY response for
//      the reset page: reception's path, vox's per locale (served through
//      the /vox-site rewrite, direct and relayed), vox's unprefixed form
//      (redirected), a trailing slash; SITE_HOSTS unset too. Other pages keep
//      the global headers (vox pages: lib/vox-headers.ts), and the global CSP does NOT forbid third-party
//      scripts (pinned, so the reset page's own CSP stays needed);
//   3. a source guard: the literal page path is written ONLY in policy.ts.
// Mock hosts only (example.com).
// Run with: npx tsx scripts/tests/site7-reset-page-headers.test.ts

import assert from "node:assert/strict";
import { AsyncLocalStorage } from "node:async_hooks";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

(globalThis as { AsyncLocalStorage?: unknown }).AsyncLocalStorage ??= AsyncLocalStorage;

const HOSTS = "reception=aitamara.example.com,www.aitamara.example.com;leads=leads.aitamara.example.com;vox=vox.aitamara.example.com";
const SECRET = "site7-mock-proxy-secret";
const RELAY = { "x-tamara-site-host": "vox.aitamara.example.com", "x-tamara-site-proxy-secret": SECRET };

async function main() {
  process.env.SITE_HOSTS = HOSTS;
  process.env.SITE_PROXY_SECRET = SECRET;
  delete process.env.SITES_LIVE;
  const { NextRequest } = await import("next/server");
  const { getRewrittenUrl, getRedirectUrl, isRewrite } = await import("next/experimental/testing/server");
  const proxy = (await import("../../proxy")).default;
  const { RESET_PASSWORD_PATH: R, passwordResetLink, RESET_PAGE_VOX_LOCALES } = await import("../../lib/password-reset/policy");
  const { RESET_PAGE_CSP, isResetPagePath } = await import("../../lib/password-reset/page-headers");

  // ── 1. The e-mail link path = the constant ────────────────────────────
  const pathOf = (link: string) => new URL(link).pathname;
  for (const locale of ["fr", "en", "he", null, "de"]) {
    assert.equal(pathOf(passwordResetLink("reception", locale, "t")), R.reception, `reception ${locale}`);
    assert.equal(pathOf(passwordResetLink("leads", locale, "t")), R.reception, `leads ${locale}: reception's form`);
    assert.equal(pathOf(passwordResetLink("vox", locale, "t")), R.vox(locale === "en" ? "en" : "fr"), `vox ${locale}`);
  }
  assert.deepEqual([...RESET_PAGE_VOX_LOCALES], ["fr", "en"], "vox: fr and en");
  assert.equal(R.vox("fr"), `/fr${R.reception}`, "vox = /<locale> + the reception path");
  console.log("ok: the e-mail link path is RESET_PASSWORD_PATH for every site and locale");

  // ── 2. The proxy's headers ────────────────────────────────────────────
  const call = (path: string, host: string, extra: Record<string, string> = {}) =>
    proxy(new NextRequest(`http://localhost:8080${path}`, { headers: { host, "accept-language": "en", ...extra } }));
  const assertResetHeaders = (res: Response, what: string) => {
    assert.equal(res.headers.get("referrer-policy"), "no-referrer", `${what}: Referrer-Policy`);
    const csp = res.headers.get("content-security-policy") ?? "";
    assert.equal(csp, RESET_PAGE_CSP, `${what}: the reset page CSP`);
    assert.equal(res.headers.get("cache-control"), "no-store", `${what}: not cached`);
    assert.ok(res.headers.get("strict-transport-security"), `${what}: HSTS kept`);
  };
  // The CSP itself: only the app's origin for scripts and connections.
  const directives = Object.fromEntries(RESET_PAGE_CSP.split(";").map((d) => d.trim().split(/\s+/)).map(([k, ...v]) => [k, v]));
  assert.deepEqual(directives["script-src"], ["'self'", "'unsafe-inline'"], "scripts: own origin + Next's inline payload, no host, no *");
  assert.deepEqual(directives["default-src"], ["'self'"]);
  assert.deepEqual(directives["connect-src"], ["'self'"], "no fetch / XHR / beacon to a third party");
  for (const k of ["object-src", "base-uri", "frame-src", "frame-ancestors"]) assert.deepEqual(directives[k], ["'none'"], k);
  assert.deepEqual(directives["form-action"], ["'self'"]);
  for (const [k, v] of Object.entries(directives)) {
    for (const src of v) assert.ok(!/^(https?:|\*|[a-z0-9.-]+\.[a-z]{2,})/i.test(src) || src === "data:", `${k}: no third-party source (${src})`);
  }

  // Reception, served directly (not locale-routed).
  for (const host of ["aitamara.example.com", "www.aitamara.example.com"]) {
    const res = await call(R.reception, host);
    assertResetHeaders(res, `reception ${host}`);
  }
  assertResetHeaders(await call(`${R.reception}/`, "aitamara.example.com"), "reception, trailing slash");
  assertResetHeaders(await call(`${R.reception}?x=1`, "aitamara.example.com"), "reception, query string");
  // Vox, per locale: rewritten to the /vox-site tree; direct and relayed.
  for (const l of RESET_PAGE_VOX_LOCALES) {
    const direct = await call(R.vox(l), "vox.aitamara.example.com");
    assert.ok(isRewrite(direct), `vox ${l}: rewritten`);
    assert.equal(new URL(getRewrittenUrl(direct)!).pathname, `/vox-site${R.vox(l)}`, `vox ${l}: the /vox-site target`);
    assertResetHeaders(direct, `vox ${l}`);
    const relayed = await call(R.vox(l), "aitamara.example.com", RELAY);
    assert.ok(isRewrite(relayed), `vox ${l} relayed: rewritten`);
    assertResetHeaders(relayed, `vox ${l} relayed`);
  }
  // Vox's unprefixed form: redirected to /fr…, and the redirect carries the headers too.
  const unprefixed = await call(R.reception, "vox.aitamara.example.com");
  assert.ok(getRedirectUrl(unprefixed), "vox unprefixed: redirected");
  assertResetHeaders(unprefixed, "vox unprefixed redirect");
  // The /vox-site tree itself is never reachable from outside (404), still with the headers.
  assert.equal((await call(`/vox-site${R.vox("fr")}`, "vox.aitamara.example.com")).status, 404);
  // SITE_HOSTS unset: the same guarantee.
  delete process.env.SITE_HOSTS;
  assertResetHeaders(await call(R.reception, "aitamara.example.com"), "SITE_HOSTS unset");
  process.env.SITE_HOSTS = HOSTS;

  // Other reception pages: the global headers, unchanged.
  for (const [p, h] of [["/dashboard", "aitamara.example.com"], ["/login", "aitamara.example.com"], [`${R.reception}-x`, "aitamara.example.com"]] as const) {
    const res = await call(p, h);
    assert.equal(res.headers.get("referrer-policy"), null, `${p}: no page-specific Referrer-Policy`);
    assert.equal(res.headers.get("content-security-policy"), "upgrade-insecure-requests", `${p}: the global CSP`);
  }
  // Other vox pages: the vox page headers (lib/vox-headers.ts), not the reset page's.
  const { VOX_PAGE_HEADERS } = await import("../../lib/vox-headers");
  for (const p of ["/fr", `/fr/a${R.reception}`]) {
    const res = await call(p, "vox.aitamara.example.com");
    assert.equal(res.headers.get("referrer-policy"), VOX_PAGE_HEADERS["Referrer-Policy"], `vox ${p}: the vox Referrer-Policy`);
    assert.equal(res.headers.get("content-security-policy"), VOX_PAGE_HEADERS["Content-Security-Policy"], `vox ${p}: the vox CSP`);
    assert.equal(res.headers.get("cache-control"), null, `vox ${p}: no reset-page no-store`);
  }
  // Pinned: the global CSP does not restrict script sources, so the reset page needs its own.
  assert.ok(!/script-src|default-src/.test((await call("/dashboard", "aitamara.example.com")).headers.get("content-security-policy") ?? ""));
  assert.equal(isResetPagePath(R.vox("en").toUpperCase()), true, "case-insensitive");
  assert.equal(isResetPagePath(`/he${R.reception}`), false, "no page in a locale vox does not have");
  console.log("ok: proxy: Referrer-Policy no-referrer + no-third-party CSP on every reset page response (reception, vox fr/en rewrite, relayed, redirect); other pages unchanged");

  // ── 3. Source guard: the literal path only in policy.ts ───────────────
  const LITERAL = ["reset", "password"].join("-");
  // One API route has the same last word: its full path is not the page's.
  const API_ROUTE = `/api/internal/call-centres/v1/auth/${LITERAL}`;
  const namesPage = (src: string) => src.replace(new RegExp(`${API_ROUTE}(?![\\w/-])`, "g"), "").includes(LITERAL);
  assert.ok(!namesPage(`"${API_ROUTE}"`) && !namesPage(API_ROUTE), "that exact path is set aside");
  for (const other of [`${API_ROUTE} /${LITERAL}`, `${API_ROUTE}-page`, `${API_ROUTE}/page`, `${API_ROUTE}s`]) assert.ok(namesPage(other), `nothing else is: ${other}`);
  const found: string[] = [];
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      if (name === "node_modules" || name.startsWith(".")) continue;
      const p = join(dir, name);
      if (statSync(p).isDirectory()) walk(p);
      else if (/\.(ts|tsx|mjs|js|json|sh)$/.test(name) && namesPage(readFileSync(p, "utf8"))) found.push(p);
    }
  };
  for (const d of ["app", "lib", "components", "i18n", "messages", "scripts"]) walk(d);
  for (const f of ["proxy.ts", "next.config.ts", "auth.ts"]) if (namesPage(readFileSync(f, "utf8"))) found.push(f);
  assert.deepEqual(found, ["lib/password-reset/policy.ts"], "the reset page path is written in policy.ts only (import RESET_PASSWORD_PATH)");
  console.log("ok: source guard: the reset page path literal lives in lib/password-reset/policy.ts only");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
