// Pre-generates the vox landing's photos (J1). The image optimizer is off
// (next.config.ts images.unoptimized, #509), so the responsive variants are
// built once, here, and committed under public/vox/; the 0.5–0.7 MB sources
// are NOT committed. Each photo: AVIF + WebP + JPEG at the widths its layout
// needs (never above the source's own width), each file < 150 KB, metadata
// stripped (sharp's default).
//
//   node scripts/vox-images.mjs <dir holding phone.jpg meeting.jpg handsfree.jpg walking.jpg>
//
// components/vox/photos.ts mirrors this list (names, widths, sizes);
// scripts/tests/vox-photos.test.ts checks both against the files on disk.
import { mkdirSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import sharp from "sharp";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const OUT = path.join(ROOT, "public", "vox");
const MAX_BYTES = 150 * 1024;

// crop: the mockup's visible frame, in source pixels. phone = the hand and the
// blank screen the live contact list is laid on (aspect 600 / 885).
const PHOTOS = [
  { name: "phone", crop: { left: 240, top: 215, width: 600, height: 885 }, widths: [400, 600] },
  { name: "meeting", widths: [640, 1280] },
  { name: "handsfree", widths: [640, 1280] },
  { name: "walking", widths: [640, 928] },
];

const FORMATS = [
  ["avif", (s) => s.avif({ quality: 50, effort: 6 })],
  ["webp", (s) => s.webp({ quality: 72, effort: 6 })],
  ["jpg", (s) => s.jpeg({ quality: 76, mozjpeg: true, progressive: true })],
];

async function main() {
  const src = process.argv[2];
  if (!src) throw new Error("usage: node scripts/vox-images.mjs <source dir>");
  mkdirSync(OUT, { recursive: true });
  for (const p of PHOTOS) {
    const input = path.join(src, `${p.name}.jpg`);
    for (const w of p.widths) {
      for (const [ext, encode] of FORMATS) {
        let s = sharp(input).rotate();
        if (p.crop) s = s.extract(p.crop);
        const file = path.join(OUT, `${p.name}-${w}.${ext}`);
        await encode(s.resize({ width: w, withoutEnlargement: true })).toFile(file);
        const bytes = statSync(file).size;
        if (bytes > MAX_BYTES) throw new Error(`${file}: ${Math.round(bytes / 1024)} KB > 150 KB`);
        const meta = await sharp(file).metadata();
        console.log(`${path.relative(ROOT, file)}  ${meta.width}x${meta.height}  ${(bytes / 1024).toFixed(1)} KB`);
      }
    }
  }
}

main().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
