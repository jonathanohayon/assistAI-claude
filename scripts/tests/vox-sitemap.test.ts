// The vox /sitemap.xml: it lists EXACTLY the public vox pages × the vox
// locales, from the SAME list and verdict as the pages' metadata
// (app/vox-site/[locale]/page-metadata.ts VOX_PUBLIC_PAGES + the legal pages
// with their text), on the vox canonical origin; never an account, auth or
// noindex page. Its robots.txt points at it on the same origin. The REAL
// proxy.ts rewrites a vox-host /sitemap.xml and /robots.txt to the vox tree;
// reception's are unchanged (no app-root sitemap / robots, pass through).
// Mock hosts only.
// Run with:  npx tsx scripts/tests/vox-sitemap.test.ts
import assert from "node:assert/strict";
import { AsyncLocalStorage } from "node:async_hooks";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

(globalThis as { AsyncLocalStorage?: unknown }).AsyncLocalStorage ??= AsyncLocalStorage;

const ROOT = new URL("../../", import.meta.url).pathname;
const VOX_HOST = "vox.aitamara.example.com";
const HOSTS = `reception=aitamara.example.com,www.aitamara.example.com;leads=leads.aitamara.example.com;vox=${VOX_HOST}`;
const ORIGIN = `https://${VOX_HOST}`;
const SECRET = "sitemap-mock-proxy-secret";
const RELAY = { "x-tamara-site-host": VOX_HOST, "x-tamara-site-proxy-secret": SECRET };
const ENV = { SITE_HOSTS: HOSTS, SITE_INDEXABLE: "vox" };

function walk(dir: string, out: string[] = []): string[] {
  for (const n of readdirSync(dir)) {
    const p = join(dir, n);
    if (statSync(p).isDirectory()) walk(p, out);
    else out.push(p);
  }
  return out;
}

async function main() {
  const { VOX_PUBLIC_PAGES } = await import("../../app/vox-site/[locale]/page-metadata");
  const { voxSitemapEntries } = await import("../../app/vox-site/sitemap-source");
  const { VOX_PATHS } = await import("../../components/vox/routes");
  const { VOX_LOCALES } = await import("../../components/vox/locales");
  const { VOX_LEGAL, VOX_LEGAL_PAGES } = await import("../../content/vox-legal");
  const { voxLegalText } = await import("../../app/vox-site/[locale]/legal-page");
  const { RESET_PASSWORD_PATH } = await import("../../lib/password-reset/policy");
  type Content = typeof VOX_LEGAL;

  // 1. The list IS the metadata's: every page that declares itself public
  // names a listed key, from the page file at that key's path, and each listed
  // key has exactly one such page.
  const tree = join(ROOT, "app/vox-site/[locale]");
  const declared = new Map<string, string>();
  for (const f of walk(tree).filter((p) => p.endsWith("/page.tsx"))) {
    const src = readFileSync(f, "utf8");
    for (const m of src.matchAll(/voxPublicPageMetadata\(\s*([^,\s]+)\s*,/g)) {
      const key = /^"([a-z]+)"$/.exec(m[1])?.[1];
      assert.ok(key, `${relative(ROOT, f)}: voxPublicPageMetadata names its page with a literal key`);
      assert.ok(!declared.has(key), `${key}: one page only`);
      declared.set(key, relative(tree, f));
    }
  }
  assert.deepEqual([...declared.keys()].sort(), [...VOX_PUBLIC_PAGES].sort(), "the pages declaring themselves public = VOX_PUBLIC_PAGES");
  for (const [key, file] of declared) {
    const path = VOX_PATHS[key as keyof typeof VOX_PATHS];
    assert.equal(file, `${path ? `${path.slice(1)}/` : ""}page.tsx`, `${key}: declared by the page at its own path`);
  }
  console.log("ok: VOX_PUBLIC_PAGES = the pages whose metadata declares them public");

  // 2. Exactly the public pages × the locales, absolute on the vox origin.
  const legalWithText = (content: Content, locale: (typeof VOX_LOCALES)[number]) => VOX_LEGAL_PAGES.filter((p) => voxLegalText(content, p, locale));
  const expected = (content: Content) =>
    VOX_LOCALES.flatMap((l) => [...VOX_PUBLIC_PAGES, ...legalWithText(content, l)].map((p) => `${ORIGIN}/${l}${VOX_PATHS[p]}`)).sort();
  const urls = (content: Content = VOX_LEGAL, env: Record<string, string | undefined> = ENV) => voxSitemapEntries("vox", env, content).map((e) => e.url).sort();
  assert.deepEqual(urls(), expected(VOX_LEGAL), "today's content: public pages × locales");
  assert.ok(urls().includes(`${ORIGIN}/fr`) && urls().includes(`${ORIGIN}/en/tarifs`) && urls().includes(`${ORIGIN}/en/aide/demarrer`), "sample URLs present");
  assert.equal(new Set(urls()).size, urls().length, "no duplicate URL");
  for (const e of voxSitemapEntries("vox", ENV)) assert.deepEqual(Object.keys(e), ["url"], "<loc> only: the hreflang lives in each page's <head> (vox-hreflang.test.ts)");

  // Legal pages follow their text per locale: all texts, none, one locale only.
  const text = { sections: [{ paragraphs: ["Mock text."] }] };
  const all = Object.fromEntries(VOX_LEGAL_PAGES.map((p) => [p, { fr: text, en: text }])) as unknown as Content;
  const none = Object.fromEntries(VOX_LEGAL_PAGES.map((p) => [p, { fr: null, en: null }])) as unknown as Content;
  const frTermsOnly = { ...none, terms: { fr: text, en: null } } as unknown as Content;
  assert.deepEqual(urls(all), expected(all));
  assert.equal(urls(all).length, VOX_LOCALES.length * (VOX_PUBLIC_PAGES.length + VOX_LEGAL_PAGES.length));
  assert.deepEqual(urls(none), VOX_LOCALES.flatMap((l) => VOX_PUBLIC_PAGES.map((p) => `${ORIGIN}/${l}${VOX_PATHS[p]}`)).sort());
  assert.ok(urls(frTermsOnly).includes(`${ORIGIN}/fr/conditions`) && !urls(frTermsOnly).includes(`${ORIGIN}/en/conditions`), "a legal placeholder (noindex) is never listed");
  console.log("ok: sitemap = public pages × locales on the vox origin (legal pages by their text)");

  // 3. A mutant: a page added to the list shows up, removed it disappears.
  const list = VOX_PUBLIC_PAGES as unknown as string[];
  list.push("verify");
  try {
    assert.ok(urls().includes(`${ORIGIN}/fr/verification`) && urls().includes(`${ORIGIN}/en/verification`), "mutant: an added page is listed");
  } finally {
    list.pop();
  }
  const removed = list.shift()!;
  try {
    assert.ok(!urls().includes(`${ORIGIN}/fr`), "mutant: a removed page disappears");
  } finally {
    list.unshift(removed);
  }
  assert.deepEqual(urls(), expected(VOX_LEGAL), "list restored");
  console.log("ok: mutants on VOX_PUBLIC_PAGES show up in the sitemap");

  // 4. Never an account, auth or noindex page.
  const forbidden = ["/compte", "/connexion", "/inscription", "/mot-de-passe-oublie", "/verification", RESET_PASSWORD_PATH.reception, "/login", "/signup", "/admin"];
  for (const u of urls(all)) {
    const path = new URL(u).pathname;
    for (const bad of forbidden) assert.ok(!path.slice(3).startsWith(bad), `${u}: not ${bad}`);
  }
  for (const k of ["login", "signup", "forgot", "verify", "agents", "newAgent", "billing", "calls", "settings"]) {
    assert.ok(!(VOX_PUBLIC_PAGES as readonly string[]).includes(k), `${k}: never in the public list`);
  }
  // noindex everywhere (SITE_INDEXABLE not naming vox) → nothing listed.
  for (const v of [undefined, "", "reception", "leads", "junk"]) {
    assert.deepEqual(voxSitemapEntries("vox", { SITE_HOSTS: HOSTS, SITE_INDEXABLE: v }, all), [], `SITE_INDEXABLE=${v}: empty`);
  }
  // No vox origin, or a request not resolved to vox → nothing.
  assert.deepEqual(voxSitemapEntries("vox", { SITE_INDEXABLE: "vox" }, all), [], "SITE_HOSTS unset: empty");
  assert.deepEqual(voxSitemapEntries("vox", { SITE_HOSTS: "reception=aitamara.example.com", SITE_INDEXABLE: "vox" }, all), [], "no vox host: empty");
  assert.deepEqual(voxSitemapEntries("reception", ENV, all), [], "reception request: empty");
  assert.deepEqual(voxSitemapEntries("leads", ENV, all), [], "leads request: empty");
  console.log("ok: no account / auth / noindex page; empty without vox, its origin or SITE_INDEXABLE");

  // 5. Next serialises it (the same resolver the metadata route uses).
  const { resolveSitemap } = await import("next/dist/build/webpack/loaders/metadata/resolve-route-data");
  const xml = resolveSitemap(voxSitemapEntries("vox", ENV));
  assert.equal([...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]).sort().join("\n"), expected(VOX_LEGAL).join("\n"), "the XML <loc>s");
  console.log("ok: serialised XML lists the same URLs");

  // 6. robots.txt: the body exactly; its Sitemap line is the sitemap's own
  // origin (voxSiteOrigin, the base of every sitemap URL).
  const { voxRobotsTxt, voxSiteOrigin } = await import("../../app/vox-site/sitemap-source");
  assert.equal(voxRobotsTxt("vox", ENV), `User-agent: *\nAllow: /\nSitemap: ${ORIGIN}/sitemap.xml\n`, "robots.txt body");
  const sitemapOrigins = new Set(voxSitemapEntries("vox", ENV).map((e) => new URL(e.url).origin));
  assert.deepEqual([...sitemapOrigins], [voxSiteOrigin(ENV)], "the sitemap's URLs are on voxSiteOrigin");
  const sitemapLine = /^Sitemap: (.+)$/m.exec(voxRobotsTxt("vox", ENV)!)![1];
  assert.equal(new URL(sitemapLine).origin, voxSiteOrigin(ENV), "the Sitemap line = the sitemap's origin");
  const other = { SITE_HOSTS: "reception=aitamara.example.com;vox=vox2.example.com" };
  assert.equal(voxRobotsTxt("vox", other), "User-agent: *\nAllow: /\nSitemap: https://vox2.example.com/sitemap.xml\n", "follows SITE_HOSTS");
  assert.equal(voxRobotsTxt("vox", {}), "User-agent: *\nAllow: /\n", "no vox origin: no Sitemap line");
  assert.equal(voxRobotsTxt("reception", ENV), null, "reception request: 404");
  assert.equal(voxRobotsTxt("leads", ENV), null, "leads request: 404");
  console.log("ok: robots.txt body exact; Sitemap line on the sitemap's origin");

  // 7. The route files sit in the vox tree, not at the app root (reception
  // has no sitemap / robots, unchanged).
  assert.ok(existsSync(join(ROOT, "app/vox-site/sitemap.ts")), "app/vox-site/sitemap.ts");
  assert.ok(existsSync(join(ROOT, "app/vox-site/robots.txt/route.ts")), "app/vox-site/robots.txt/route.ts");
  for (const n of readdirSync(join(ROOT, "app"))) assert.ok(!/^(sitemap|robots)\./.test(n), `app/${n}: no app-root sitemap / robots`);
  console.log("ok: routes in the vox tree; no app-root sitemap / robots");

  // 8. The REAL proxy: the vox host answers /sitemap.xml and /robots.txt
  // (rewrite to the vox tree with the vox site header); reception unchanged.
  const { NextRequest } = await import("next/server");
  const { isRewrite, getRewrittenUrl } = await import("next/experimental/testing/server");
  const proxy = (await import("../../proxy")).default;
  const call = (path: string, host: string, extra: Record<string, string> = {}) =>
    proxy(new NextRequest(`http://localhost:8080${path}`, { headers: { host, "accept-language": "en", ...extra } }));
  type Res = import("next/server").NextResponse;
  const passesThrough = (res: Response) => res.status === 200 && !isRewrite(res as Res) && res.headers.get("x-middleware-next") === "1";
  const snapshot = (res: Response) => {
    const h = [...res.headers.entries()].filter(([k]) => k !== "date").sort(([a], [b]) => a.localeCompare(b));
    return JSON.stringify({ status: res.status, rewrite: isRewrite(res as Res) ? getRewrittenUrl(res as Res) : null, h });
  };
  const FILES = ["/sitemap.xml", "/robots.txt"];

  process.env.SITE_HOSTS = HOSTS;
  process.env.SITE_PROXY_SECRET = SECRET;
  for (const [label, host, extra] of [["vox", VOX_HOST, {}], ["relayed vox", "aitamara.example.com", RELAY]] as const) {
    for (const f of FILES) {
      const res = (await call(f, host, extra)) as Res;
      assert.ok(isRewrite(res), `${label} ${f}: rewritten`);
      assert.equal(new URL(getRewrittenUrl(res)!).pathname, `/vox-site${f}`, `${label} ${f}: to the vox tree`);
      assert.equal(res.headers.get("x-middleware-request-x-tamara-site"), "vox", `${label} ${f}: the vox site header reaches it`);
      assert.equal(res.headers.get("location"), null, `${label} ${f}: no redirect`);
    }
    // Every other file-looking path keeps the vox file-route 404.
    for (const p of ["/fr/sitemap.xml", "/SITEMAP.XML", "/sitemap.xml.gz", "/sitemap-0.xml", "/fr/robots.txt", "/ROBOTS.TXT", "/robots.txt.bak", "/x.txt", "/humans.txt", "/en/robots.txt"]) {
      const res = await call(p, host, extra);
      assert.equal(res.status, 404, `${label} ${p}: 404 as before`);
      assert.ok(!isRewrite(res as Res), `${label} ${p}: no rewrite`);
    }
  }
  for (const f of FILES) {
    assert.equal((await call(`/vox-site${f}`, VOX_HOST)).status, 404, `direct /vox-site${f}: 404`);
    assert.equal((await call(`/vox-site${f}`, "aitamara.example.com")).status, 404, `direct /vox-site${f} on reception: 404`);
  }
  console.log("ok: the vox host answers /sitemap.xml and /robots.txt from the vox tree; other files 404");

  // Reception (and SITE_HOSTS unset): both pass through exactly as any other
  // unknown file path does (no app-root file: Next's own 404), same payload.
  for (const f of FILES) {
    const res = await call(f, "aitamara.example.com");
    assert.ok(passesThrough(res), `reception ${f}: passes through (404 from Next)`);
    assert.equal(snapshot(res), snapshot(await call("/unknown-file.xml", "aitamara.example.com")), `reception ${f} = any unknown file path`);
    assert.equal((await call(f, "www.aitamara.example.com")).status, 308, `reception www ${f}: the first-host redirect, as before`);
    assert.equal((await call(f, "leads.aitamara.example.com")).status, 404, `leads ${f}: inert 404`);
  }
  delete process.env.SITE_HOSTS;
  for (const f of FILES) {
    assert.ok(passesThrough(await call(f, VOX_HOST)), `SITE_HOSTS unset ${f}: passes through as before`);
    assert.ok(passesThrough(await call(f, "aitamara.example.com")), `SITE_HOSTS unset reception ${f}: passes through`);
  }
  console.log("ok: reception's /sitemap.xml and /robots.txt unchanged");
  console.log("ALL VOX SITEMAP TESTS PASSED");
}

main().then(() => process.exit(0), (e) => {
  console.error(e);
  process.exit(1);
});
