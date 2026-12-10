// The landing's industry photos are self-hosted: Industries.tsx references
// only /images/industries/*.webp, each file is a real WebP (magic bytes, no
// other format), 800x500 (the card's 16:10 box at 2x), and small. No
// component of the public landing points at images.unsplash.com any more.
// The browser proof (0 non-local requests) is suite 93-public-landing.
// Run with:  npx tsx scripts/tests/landing-photos-local.test.ts

import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

const root = join(__dirname, "..", "..");
const industries = readFileSync(join(root, "components/marketing/Industries.tsx"), "utf8");

// 1. The references.
const images = [...industries.matchAll(/image:\s*"([^"]+)"/g)].map((m) => m[1]);
assert.equal(images.length, 3, "three industry photos");
for (const src of images) assert.match(src, /^\/images\/industries\/[a-z]+\.webp$/, `${src} is a local WebP`);
// Presence: the sensor sees a third-party URL as one.
const planted = `image:\n      "https://images.unsplash.com/photo-1?w=800",`;
assert.ok(/https?:\/\//.test([...planted.matchAll(/image:\s*"([^"]+)"/g)][0][1]), "presence: a remote image URL is seen");
console.log("ok: Industries references 3 local WebP photos; presence: a remote URL is seen");

// 2. The files: WebP magic ("RIFF" .... "WEBP"), VP8/VP8L/VP8X chunk, 800x500.
function webpSize(buf: Buffer): { w: number; h: number } {
  assert.equal(buf.toString("ascii", 0, 4), "RIFF");
  assert.equal(buf.toString("ascii", 8, 12), "WEBP");
  const chunk = buf.toString("ascii", 12, 16);
  if (chunk === "VP8 ") return { w: buf.readUInt16LE(26) & 0x3fff, h: buf.readUInt16LE(28) & 0x3fff };
  if (chunk === "VP8L") {
    const b = buf.readUInt32LE(21);
    return { w: (b & 0x3fff) + 1, h: ((b >> 14) & 0x3fff) + 1 };
  }
  if (chunk === "VP8X") return { w: buf.readUIntLE(24, 3) + 1, h: buf.readUIntLE(27, 3) + 1 };
  throw new Error(`unknown WebP chunk ${chunk}`);
}
assert.throws(() => webpSize(Buffer.from("\xff\xd8\xff\xe0JFIF-not-a-webp-file", "latin1")), "presence: a JPEG is refused");
for (const src of images) {
  const file = join(root, "public", src);
  const buf = readFileSync(file);
  const { w, h } = webpSize(buf);
  assert.deepEqual({ w, h }, { w: 800, h: 500 }, `${src} is 800x500`);
  assert.ok(statSync(file).size < 40_000, `${src} is under 40 KB (${statSync(file).size} B)`);
}
// Nothing else in the folder (no stray download): the photos + their licence note.
assert.deepEqual(readdirSync(join(root, "public/images/industries")).sort(), [...images.map((s) => s.split("/").pop()), "LICENSE.md"].sort());
const licence = readFileSync(join(root, "public/images/industries/LICENSE.md"), "utf8");
assert.match(licence, /Unsplash License \(https:\/\/unsplash\.com\/license\), no attribution required\. Photographer not identified\./);
for (const id of ["1629909613654-28e377c37b09", "1521590832167-7bcbfaa6381f", "1503951914875-452162b0f3f1"]) {
  assert.match(licence, new RegExp(`https://images\\.unsplash\\.com/photo-${id}\\?`), `the licence note lists the original URL of photo-${id}`);
}
console.log("ok: each photo is a WebP 800x500 under 40 KB; the folder holds them + LICENSE.md (Unsplash License, 3 original URLs, no invented credit)");

// 3. No public-landing component names images.unsplash.com.
const dir = join(root, "components/marketing");
const walk = (d: string): string[] =>
  readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(d, e.name)) : /\.tsx?$/.test(e.name) ? [join(d, e.name)] : []));
const remote = walk(dir).filter((f) => /images\.unsplash\.com/.test(readFileSync(f, "utf8")));
assert.deepEqual(remote, [], "no marketing component references images.unsplash.com");
console.log("ok: no marketing component references images.unsplash.com");

console.log("landing-photos-local: ok");
