// The two sites' browser icons stay apart: vox links its own files on every
// page (its root layout, no page overrides it), /favicon.ico is vox's file on
// the vox host only, and reception keeps app/icon.svg and no /favicon.ico.
// Runs the REAL proxy.ts. Mock hosts only. The served pages of both hosts:
// scripts/tests/browser/93-public-landing.browser.test.ts.
// Run with:  npx tsx scripts/tests/vox-icon.test.ts
import assert from "node:assert/strict";
import { AsyncLocalStorage } from "node:async_hooks";
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import sharp from "sharp";

import { PUBLIC_FILES } from "../../lib/public-files";
import { VOX_FAVICON, VOX_ICONS } from "../../lib/vox-icon";

(globalThis as { AsyncLocalStorage?: unknown }).AsyncLocalStorage ??= AsyncLocalStorage;

const ROOT = new URL("../../", import.meta.url).pathname;
const file = (url: string) => readFileSync(join(ROOT, "public", url));
const sources = (...dirs: string[]) =>
  dirs.flatMap((d) => readdirSync(join(ROOT, d), { recursive: true, encoding: "utf8" }).map((f) => `${d}/${f}`)).filter((f) => /\.tsx?$/.test(f));
const VOX = "vox.aitamara.example.com";
const RECEPTION = "aitamara.example.com";
const SECRET = "icon-mock-proxy-secret";

async function main() {
  // The files: the three .ico sizes, and a phone icon with no transparent corner.
  const ico = file(VOX_FAVICON);
  assert.deepEqual([ico.readUInt16LE(0), ico.readUInt16LE(2), ico.readUInt16LE(4)], [0, 1, 3], "an ICO file of three images");
  for (const [i, size] of [16, 32, 48].entries()) {
    const at = 6 + 16 * i;
    const png = ico.subarray(ico.readUInt32LE(at + 12), ico.readUInt32LE(at + 12) + ico.readUInt32LE(at + 8));
    const { data, info } = await sharp(png).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    assert.deepEqual([ico[at], info.width, info.height], [size, size, size], `the ${size} px image`);
    const px = (x: number, y: number) => [...data.subarray((y * size + x) * 4, (y * size + x) * 4 + 4)];
    const [r, g, b, a] = px(size / 2, Math.round(size * 0.68));
    assert.ok(r > 200 && g > 150 && b < 90 && a === 255, `${size} px: the V's point is yellow (${[r, g, b, a]})`);
    const [r2, , b2] = px(size / 2, 1);
    assert.ok(b2 > 150 && r2 < 60, `${size} px: the background is blue`);
  }
  const phone = await sharp(file(VOX_ICONS.apple[0].url)).metadata();
  assert.deepEqual([phone.width, phone.height, phone.hasAlpha], [180, 180, false], "the phone icon: 180 px, no transparency");
  const corner = await sharp(file(VOX_ICONS.apple[0].url)).extract({ left: 0, top: 0, width: 1, height: 1 }).raw().toBuffer();
  assert.deepEqual([...corner], [0x1a, 0x1f, 0xc2], "the phone icon is blue up to the corner");
  console.log("ok: the icon files");

  // The links: vox's root layout names its own files; no vox page replaces them.
  const all = [...VOX_ICONS.icon, ...VOX_ICONS.apple].map((i) => i.url);
  for (const url of all) assert.ok(url.startsWith("/vox/icon/") && PUBLIC_FILES.has(url), `${url}: a vox public file`);
  const tree = sources("app/vox-site");
  assert.ok(tree.length > 20, "the vox tree was read");
  assert.deepEqual(tree.filter((f) => /\bicons\s*:/.test(readFileSync(join(ROOT, f), "utf8"))), ["app/vox-site/[locale]/layout.tsx"], "only the root layout names icons");
  assert.match(readFileSync(join(ROOT, "app/vox-site/[locale]/layout.tsx"), "utf8"), /icons: VOX_ICONS/);
  // Reception: its drawing, byte for byte, and nothing of vox's.
  assert.equal(createHash("sha256").update(readFileSync(join(ROOT, "app/icon.svg"))).digest("hex"), "66afbfd8477a8c33ca9c7dbacd96e1ad04d9466302ebdb297b487d9f70f96317", "reception's icon is unchanged");
  assert.ok(!existsSync(join(ROOT, "app/favicon.ico")) && !existsSync(join(ROOT, "public/favicon.ico")), "no shared /favicon.ico file");
  const others = sources("app", "components", "lib").filter((f) => /VOX_ICONS|vox\/icon\//.test(readFileSync(join(ROOT, f), "utf8")));
  assert.deepEqual(others.sort(), ["app/vox-site/[locale]/layout.tsx", "lib/public-files.ts", "lib/vox-icon.ts"], "nothing else links vox's icon");
  console.log("ok: each site names its own icon");

  // The addresses, through the real proxy.
  const { NextRequest } = await import("next/server");
  const { getRewrittenUrl, unstable_doesMiddlewareMatch } = await import("next/experimental/testing/server");
  const { default: proxy, config } = await import("../../proxy");
  process.env.SITE_HOSTS = `reception=${RECEPTION};vox=${VOX}`;
  process.env.SITE_PROXY_SECRET = SECRET;
  const relay = (secret: string) => ({ "x-tamara-site-host": VOX, "x-tamara-site-proxy-secret": secret });
  const call = (path: string, host: string, extra: Record<string, string> = {}) =>
    proxy(new NextRequest(`http://localhost:8080${path}`, { headers: { host, "accept-language": "en", ...extra } }));
  assert.ok(unstable_doesMiddlewareMatch({ config, url: "/favicon.ico" }), "the proxy sees /favicon.ico");

  const signedIn = { cookie: "__Secure-authjs.session-token=mock" };
  for (const [label, host, extra] of [["vox", VOX, {}], ["vox signed in", VOX, signedIn], ["relayed vox", RECEPTION, relay(SECRET)]] as const) {
    const res = await call("/favicon.ico", host, extra);
    assert.equal(new URL(getRewrittenUrl(res as import("next/server").NextResponse) ?? "http://none/").pathname, VOX_FAVICON, `${label}: /favicon.ico is the V`);
    assert.equal(res.headers.get("location"), null, `${label}: no redirect`);
    for (const url of all) {
      const direct = await call(url, host, extra);
      assert.deepEqual([direct.status, direct.headers.get("x-middleware-next"), direct.headers.get("location")], [200, "1", null], `${label} ${url}: served, no redirect`);
    }
  }
  const untouched = async (label: string, host: string, extra: Record<string, string> = {}) =>
    assert.deepEqual([...(await call("/favicon.ico", host, extra)).headers], [["x-middleware-next", "1"]], `${label}: /favicon.ico goes on untouched`);
  await untouched("reception", RECEPTION);
  await untouched("reception signed in", RECEPTION, signedIn);
  await untouched("an unknown host", "unknown.example.org");
  await untouched("a refused relay claim", RECEPTION, relay("wrong"));
  delete process.env.SITE_HOSTS;
  await untouched("SITE_HOSTS unset", VOX);
  console.log("ok: /favicon.ico is vox's on vox only");
  console.log("ALL VOX ICON TESTS PASSED");
}

main().then(() => process.exit(0), (e) => {
  console.error(e);
  process.exit(1);
});
