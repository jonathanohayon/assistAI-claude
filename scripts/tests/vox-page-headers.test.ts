// The strict Content-Security-Policy on every vox page, through the REAL
// proxy.ts (next/experimental/testing/server):
//   1. the CSP string itself: only the app's own origin, no wildcard, no
//      third-party origin, one builder shared with the reset page (lib/csp.ts);
//   2. every proxied response for the VOX site gets lib/vox-headers.ts's
//      headers: rewritten pages, next-intl redirects, the /he → /fr redirect,
//      a non-first vox host's 308, unknown-locale 404s, public files; served
//      directly or relayed (the relay pair, Host = the app's own host);
//   3. the reset page keeps its own stricter set on vox (no-referrer, no-store);
//   4. reception and leads are UNCHANGED, byte for byte: their responses are
//      compared to the same requests with the vox site absent from SITE_HOSTS;
//   5. a forged or unverified relay pair never gets vox (nor its headers);
//      SITE_HOSTS unset → no request is vox (fail closed);
//   6. a source guard: proxy.ts decides by resolveSite, never by a path, and
//      no strict CSP is hand-written outside lib/csp.ts.
// Mock hosts only (example.com).
// Run with: npx tsx scripts/tests/vox-page-headers.test.ts

import assert from "node:assert/strict";
import { AsyncLocalStorage } from "node:async_hooks";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

(globalThis as { AsyncLocalStorage?: unknown }).AsyncLocalStorage ??= AsyncLocalStorage;

const VOX = "vox.aitamara.example.com";
const HOSTS = `reception=aitamara.example.com,www.aitamara.example.com;leads=leads.aitamara.example.com;vox=${VOX},www.${VOX}`;
const HOSTS_NO_VOX = "reception=aitamara.example.com,www.aitamara.example.com;leads=leads.aitamara.example.com";
const SECRET = "vox-csp-mock-proxy-secret";
const RELAY = { "x-tamara-site-host": VOX, "x-tamara-site-proxy-secret": SECRET };

async function main() {
  process.env.SITE_HOSTS = HOSTS;
  process.env.SITE_PROXY_SECRET = SECRET;
  delete process.env.SITES_LIVE;
  const { NextRequest } = await import("next/server");
  const { getRewrittenUrl, getRedirectUrl, isRewrite } = await import("next/experimental/testing/server");
  const proxy = (await import("../../proxy")).default;
  (await import("../../lib/relay-refusal")).setRelayRefusedAlertForTests(async () => undefined);
  const { VOX_PAGE_CSP, VOX_PAGE_HEADERS } = await import("../../lib/vox-headers");
  const { RESET_PAGE_CSP } = await import("../../lib/password-reset/page-headers");
  const { strictCsp } = await import("../../lib/csp");
  const { RESET_PASSWORD_PATH: R } = await import("../../lib/password-reset/policy");

  // ── 1. The CSP string ────────────────────────────────────────────────
  const parse = (csp: string) =>
    Object.fromEntries(csp.split(";").map((d) => d.trim().split(/\s+/)).map(([k, ...v]) => [k, v]));
  const d = parse(VOX_PAGE_CSP);
  assert.deepEqual(d, {
    "default-src": ["'self'"],
    "script-src": ["'self'", "'unsafe-inline'"],
    "style-src": ["'self'", "'unsafe-inline'"],
    "img-src": ["'self'", "data:", "blob:"],
    "font-src": ["'self'", "data:"],
    "connect-src": ["'self'"],
    "frame-src": ["'none'"],
    "object-src": ["'none'"],
    "base-uri": ["'self'"],
    "form-action": ["'self'"],
    "frame-ancestors": ["'none'"],
    "media-src": ["'self'"],
    "upgrade-insecure-requests": [],
  });
  for (const [k, v] of Object.entries(d)) {
    for (const src of v) {
      assert.ok(!src.includes("*"), `${k}: no wildcard (${src})`);
      assert.ok(["'self'", "'none'", "'unsafe-inline'", "data:", "blob:"].includes(src), `${k}: no third-party origin (${src})`);
    }
  }
  assert.ok(!/unsafe-eval/.test(VOX_PAGE_CSP), "no 'unsafe-eval'");
  assert.equal(VOX_PAGE_CSP, strictCsp({ "media-src": ["'self'"] }), "vox = the strict base + media-src 'self' (J3's listen sample)");
  // Pinned byte for byte: the vox policy.
  const VOX_CSP_PINNED =
    "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self'; frame-src 'none'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'; media-src 'self'; upgrade-insecure-requests";
  assert.equal(VOX_PAGE_CSP, VOX_CSP_PINNED, "the vox CSP string");
  // The media rule: present, own origin ONLY. Mutants: removed, or widened.
  const mediaOk = (csp: string) => {
    const m = parse(csp)["media-src"];
    return Array.isArray(m) && m.length === 1 && m[0] === "'self'";
  };
  assert.ok(mediaOk(VOX_PAGE_CSP), "vox: media-src 'self' only");
  assert.ok(!mediaOk(strictCsp()), "mutant: media-src removed is caught");
  for (const wide of [["'self'", "https:"], ["*"], ["'self'", "blob:"], ["'self'", "https://cdn.example.test"]])
    assert.ok(!mediaOk(strictCsp({ "media-src": wide })), `mutant: media-src widened (${wide.join(" ")}) is caught`);
  assert.notEqual(strictCsp(), VOX_CSP_PINNED, "mutant: the base alone fails the pin");
  // The shared builder's base is unchanged: no media-src outside vox.
  assert.ok(!/media-src/.test(strictCsp()), "the strict base has no media-src");
  assert.ok(!/media-src/.test(RESET_PAGE_CSP), "the reset page has no media-src");
  assert.equal(RESET_PAGE_CSP, strictCsp({ "base-uri": ["'none'"] }), "the reset page = the same builder, base-uri 'none'");
  assert.equal(
    RESET_PAGE_CSP,
    "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self'; frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'; upgrade-insecure-requests",
    "the reset page CSP is byte-identical to SITE7's",
  );
  assert.equal(
    strictCsp({ "media-src": ["'self'", "blob:"] }).split("; ").slice(-2).join("; "),
    "media-src 'self' blob:; upgrade-insecure-requests",
    "an added directive lands before upgrade-insecure-requests",
  );
  assert.deepEqual(VOX_PAGE_HEADERS, {
    "Content-Security-Policy": VOX_PAGE_CSP,
    "Referrer-Policy": "strict-origin-when-cross-origin",
  });
  console.log("ok: the vox CSP: own origin only, no wildcard, no third party, media-src 'self' (pinned, mutants: removed / widened), one builder shared with the reset page");

  // ── 2. Every vox response ────────────────────────────────────────────
  const call = (path: string, host: string, extra: Record<string, string> = {}) =>
    proxy(new NextRequest(`http://localhost:8080${path}`, { headers: { host, "accept-language": "en", ...extra } }));
  const assertVox = (res: Response, what: string) => {
    assert.equal(res.headers.get("content-security-policy"), VOX_PAGE_CSP, `${what}: the vox CSP`);
    assert.equal(res.headers.get("referrer-policy"), "strict-origin-when-cross-origin", `${what}: Referrer-Policy`);
    assert.ok(res.headers.get("strict-transport-security"), `${what}: HSTS kept`);
  };
  const PAGES = ["/fr", "/en", "/fr/tarifs", "/en/fonctionnement", "/fr/aide", "/fr/compte/agents", "/en/compte/agents/abc", "/fr/connexion"];
  for (const [how, host, extra] of [["direct", VOX, {}], ["relayed", "aitamara.example.com", RELAY]] as const) {
    for (const p of PAGES) {
      const res = await call(p, host, extra);
      assert.ok(isRewrite(res), `${how} ${p}: rewritten`);
      assert.equal(new URL(getRewrittenUrl(res)!).pathname, `/vox-site${p}`, `${how} ${p}: the /vox-site target`);
      assertVox(res, `${how} ${p}`);
    }
    // Redirects: next-intl's locale prefix, and the /he → /fr rule.
    for (const p of ["/", "/tarifs", "/he", "/he/aide"]) {
      const res = await call(p, host, extra);
      assert.ok(getRedirectUrl(res), `${how} ${p}: redirected`);
      assertVox(res, `${how} ${p} redirect`);
    }
    // 404s: a locale outside fr/en/he after next-intl, and the /vox-site tree itself.
    for (const p of ["/vox-site/fr", "/VOX-SITE/en/tarifs"]) {
      const res = await call(p, host, extra);
      assert.equal(res.status, 404, `${how} ${p}: 404`);
      assertVox(res, `${how} ${p} 404`);
    }
    // A public file (not locale-routed).
    assertVox(await call("/icon.svg", host, extra), `${how} /icon.svg`);
  }
  // A non-first vox host: 308 to the first, with the vox headers.
  const www = await call("/fr/tarifs", `www.${VOX}`);
  assert.equal(www.status, 308);
  assert.equal(getRedirectUrl(www), `https://${VOX}/fr/tarifs`);
  assertVox(www, "www.vox 308");
  console.log("ok: proxy: the vox CSP + Referrer-Policy on every vox response (pages, redirects, 404s, files), direct and relayed");

  // ── 3. The reset page on vox keeps its own stricter set ──────────────
  for (const [host, extra] of [[VOX, {}], ["aitamara.example.com", RELAY]] as const) {
    for (const p of [R.vox("fr"), R.vox("en"), R.reception]) {
      const res = await call(p, host, extra);
      assert.equal(res.headers.get("content-security-policy"), RESET_PAGE_CSP, `reset ${p}: its own CSP`);
      assert.equal(res.headers.get("referrer-policy"), "no-referrer", `reset ${p}: no-referrer`);
      assert.equal(res.headers.get("cache-control"), "no-store", `reset ${p}: no-store`);
    }
  }
  console.log("ok: the reset page on vox keeps its stricter headers (base-uri 'none', no-referrer, no-store)");

  // ── 4. Reception and leads: byte-identical ───────────────────────────
  // The same requests with vox absent from SITE_HOSTS: no vox header code can
  // run for them, so equal fingerprints = untouched by this change.
  const fingerprint = (res: Awaited<ReturnType<typeof call>>) => ({
    status: res.status,
    location: res.headers.get("location"),
    rewrite: isRewrite(res) ? getRewrittenUrl(res) : null,
    headers: [...res.headers.entries()].sort(),
  });
  const OTHERS: [string, string][] = [
    ["/fr", "aitamara.example.com"],
    ["/he/pricing", "aitamara.example.com"],
    ["/", "aitamara.example.com"],
    ["/dashboard", "aitamara.example.com"],
    ["/login", "aitamara.example.com"],
    ["/fr/connect", "aitamara.example.com"],
    ["/icon.svg", "aitamara.example.com"],
    ["/fr", "www.aitamara.example.com"],
    ["/fr", "leads.aitamara.example.com"],
    ["/en/sales", "leads.aitamara.example.com"],
    ["/dashboard", "leads.aitamara.example.com"],
  ];
  const withVox = [];
  for (const [p, h] of OTHERS) {
    const res = await call(p, h);
    assert.equal(res.headers.get("content-security-policy"), "upgrade-insecure-requests", `${h}${p}: the global CSP`);
    assert.equal(res.headers.get("referrer-policy"), null, `${h}${p}: no Referrer-Policy`);
    withVox.push(fingerprint(res));
  }
  process.env.SITE_HOSTS = HOSTS_NO_VOX;
  const withoutVox = [];
  for (const [p, h] of OTHERS) withoutVox.push(fingerprint(await call(p, h)));
  assert.deepEqual(withVox, withoutVox, "reception and leads: byte-identical headers");
  process.env.SITE_HOSTS = HOSTS;
  console.log("ok: reception and leads responses are byte-identical (global CSP only, no Referrer-Policy)");

  // ── 5. Never vox without proof; fail closed ──────────────────────────
  const forged = await call("/fr", "aitamara.example.com", { ...RELAY, "x-tamara-site-proxy-secret": "wrong" });
  assert.equal(forged.status, 421, "a bad relay secret: refused (scripts/tests/relay-refusal.test.ts)");
  assert.equal(forged.headers.get("content-security-policy"), "upgrade-insecure-requests", "a bad relay secret: the global CSP only, never vox's");
  assert.ok(!isRewrite(forged) || !new URL(getRewrittenUrl(forged)!).pathname.startsWith("/vox-site"), "a bad relay secret: never the vox tree");
  delete process.env.SITE_PROXY_SECRET;
  const unverified = await call("/fr", "aitamara.example.com", RELAY);
  assert.ok(!isRewrite(unverified) || !new URL(getRewrittenUrl(unverified)!).pathname.startsWith("/vox-site"), "SITE_PROXY_SECRET unset: the relay pair is ignored");
  assert.equal(unverified.headers.get("content-security-policy"), "upgrade-insecure-requests");
  process.env.SITE_PROXY_SECRET = SECRET;
  delete process.env.SITE_HOSTS;
  for (const [p, h, e] of [["/fr", VOX, {}], ["/fr/tarifs", VOX, {}], ["/fr", "aitamara.example.com", RELAY]] as const) {
    const res = await call(p, h, e);
    assert.ok(!isRewrite(res) || !new URL(getRewrittenUrl(res)!).pathname.startsWith("/vox-site"), `SITE_HOSTS unset ${h}${p}: never the vox tree`);
    assert.equal(res.headers.get("content-security-policy"), "upgrade-insecure-requests", `SITE_HOSTS unset ${h}${p}: today's headers`);
  }
  assert.equal((await call("/vox-site/fr", VOX)).status, 404, "SITE_HOSTS unset: the vox tree still 404s");
  process.env.SITE_HOSTS = HOSTS;
  console.log("ok: a forged / unverified relay never gets vox; SITE_HOSTS unset: no vox page at all (fail closed)");

  // ── 6. Source guards ─────────────────────────────────────────────────
  const proxySrc = readFileSync("proxy.ts", "utf8");
  assert.match(proxySrc, /resolveSite\(request\.headers\)\.site === "vox"\) \{\n\s+for \(const \[k, v\] of Object\.entries\(voxPageHeaders\(process\.env\.LIVEKIT_URL\)\)\)/, "proxy.ts applies the vox headers by resolveSite");
  const found: string[] = [];
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      if (name === "node_modules" || name.startsWith(".")) continue;
      const p = join(dir, name);
      if (statSync(p).isDirectory()) walk(p);
      else if (/\.(ts|tsx|mjs|js)$/.test(name) && !p.startsWith(join("scripts", "tests")) && readFileSync(p, "utf8").includes("frame-ancestors")) found.push(p);
    }
  };
  for (const dir of ["app", "lib", "components", "scripts"]) walk(dir);
  for (const f of ["proxy.ts", "next.config.ts"]) if (readFileSync(f, "utf8").includes("frame-ancestors")) found.push(f);
  assert.deepEqual(found, ["lib/csp.ts"], "a strict CSP is written in lib/csp.ts only");
  console.log("ok: source guards: resolveSite decides, one CSP builder");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
