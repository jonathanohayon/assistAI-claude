// On the VOX site, a path that looks like a file but is not a real public
// file (/fr/x.png, /fr/robots.txt, /x.txt) answers a plain 404 in the REAL
// proxy.ts: it never falls through (NextResponse.next) to reception's
// [locale] tree. Real public files and Next internals are unchanged, and
// reception is unchanged. lib/public-files.ts equals the files on disk.
// Mock hosts only.
// Run with:  npx tsx scripts/tests/vox-file-paths.test.ts
import assert from "node:assert/strict";
import { AsyncLocalStorage } from "node:async_hooks";
import { readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";

(globalThis as { AsyncLocalStorage?: unknown }).AsyncLocalStorage ??= AsyncLocalStorage;

const ROOT = new URL("../../", import.meta.url).pathname;
const HOSTS = "reception=aitamara.example.com;leads=leads.aitamara.example.com;vox=vox.aitamara.example.com";
const SECRET = "files-mock-proxy-secret";
const RELAY = { "x-tamara-site-host": "vox.aitamara.example.com", "x-tamara-site-proxy-secret": SECRET };

function walk(dir: string, out: string[] = []): string[] {
  for (const n of readdirSync(dir)) {
    const p = join(dir, n);
    if (statSync(p).isDirectory()) walk(p, out);
    else out.push(`/${relative(join(ROOT, "public"), p)}`);
  }
  return out;
}

async function main() {
  const { NextRequest } = await import("next/server");
  const { isRewrite } = await import("next/experimental/testing/server");
  const proxy = (await import("../../proxy")).default;
  const { PUBLIC_FILES } = await import("../../lib/public-files");
  const call = (path: string, host: string, extra: Record<string, string> = {}) =>
    proxy(new NextRequest(`http://localhost:8080${path}`, { headers: { host, "accept-language": "en", ...extra } }));
  const passesThrough = (res: Response) => res.status === 200 && !isRewrite(res as import("next/server").NextResponse) && res.headers.get("x-middleware-next") === "1";

  // The list equals public/ + the app-root metadata files.
  const appRoot = readdirSync(join(ROOT, "app")).filter((n) => /^(icon|apple-icon|favicon|robots|sitemap|manifest|opengraph-image|twitter-image)\./.test(n)).map((n) => `/${n}`);
  assert.deepEqual([...PUBLIC_FILES].sort(), [...walk(join(ROOT, "public")), ...appRoot].sort(), "lib/public-files.ts = the files on disk");
  console.log("ok: PUBLIC_FILES matches public/ + app-root metadata files");

  process.env.SITE_HOSTS = HOSTS;
  process.env.SITE_PROXY_SECRET = SECRET;
  for (const [label, host, extra] of [["vox", "vox.aitamara.example.com", {}], ["relayed vox", "aitamara.example.com", RELAY]] as const) {
    // /robots.txt and /sitemap.xml themselves are the vox files (scripts/tests/vox-sitemap.test.ts).
    for (const p of ["/fr/x.png", "/fr/robots.txt", "/en/a/b.js", "/fr/compte/agents/x.json", "/x.txt", "/ROBOTS.TXT", "/robots.txt.bak", "/he/x.png", "/FR/X.PNG", "/fr/icon.svg"]) {
      const res = await call(p, host, extra);
      assert.equal(res.status, 404, `${label} ${p}: 404`);
      assert.ok(!isRewrite(res), `${label} ${p}: no rewrite`);
      assert.equal(res.headers.get("location"), null, `${label} ${p}: no redirect`);
      assert.equal(res.headers.get("cache-control"), "no-store", `${label} ${p}: a missing file is never kept by a cache`);
    }
    for (const p of [...PUBLIC_FILES]) {
      const res = await call(p, host, extra);
      assert.ok(passesThrough(res), `${label} ${p}: a real file is served as before`);
      assert.equal(res.headers.get("cache-control"), null, `${label} ${p}: its caching is untouched`);
    }
    // A page path still goes to the vox tree.
    const page = await call("/fr/tarifs", host, extra);
    assert.ok(isRewrite(page), `${label}: /fr/tarifs rewritten to the vox tree`);
    assert.equal(page.headers.get("cache-control"), null, `${label}: a page's caching is untouched`);
    // The proxy's other refusals are the same 404: the admin on vox, the internal tree.
    for (const p of ["/admin", "/fr/admin", "/vox-site/fr"]) {
      const res = await call(p, host, extra);
      assert.deepEqual([res.status, res.headers.get("cache-control")], [404, "no-store"], `${label} ${p}: 404, no-store`);
    }
  }
  // A closed site (leads is not live here).
  const closed = await call("/", "leads.aitamara.example.com");
  assert.deepEqual([closed.status, closed.headers.get("cache-control")], [404, "no-store"], "a closed site: 404, no-store");
  console.log("ok: vox file-looking paths → plain 404; real public files unchanged");

  // Reception is unchanged: a file path passes through to Next.
  for (const p of ["/fr/x.png", "/robots.txt", "/icon.svg"]) {
    const res = await call(p, "aitamara.example.com");
    assert.ok(passesThrough(res) && res.headers.get("cache-control") === null, `reception ${p}: unchanged`);
  }
  delete process.env.SITE_HOSTS;
  assert.ok(passesThrough(await call("/fr/x.png", "vox.aitamara.example.com")), "SITE_HOSTS unset: unchanged");
  console.log("ok: reception and SITE_HOSTS unset unchanged");
  console.log("ALL VOX FILE PATH TESTS PASSED");
}

main().then(() => process.exit(0), (e) => {
  console.error(e);
  process.exit(1);
});
