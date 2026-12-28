// Makes the vox browser icon's other files from the one drawing,
// public/vox/icon/icon.svg, committed next to it:
//   favicon.ico          16, 32 and 48 px (PNG images in an ICO file);
//   apple-touch-icon.png 180 px, the blue up to the corners and no
//                        transparency: a phone rounds the corners itself.
//
//   node scripts/vox-icon.mjs
//
// scripts/tests/vox-icon.test.ts checks the files. A changed drawing needs a
// new folder name (lib/vox-icon.ts): browsers and the CDN keep icons a long time.
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import sharp from "sharp";

const DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "public", "vox", "icon");
const svg = readFileSync(path.join(DIR, "icon.svg"), "utf8");
const draw = (source, size) => sharp(Buffer.from(source), { density: (72 * size) / 32 }).resize(size, size);

const SIZES = [16, 32, 48];
const images = await Promise.all(SIZES.map((s) => draw(svg, s).png({ compressionLevel: 9 }).toBuffer()));
const head = Buffer.alloc(6 + 16 * SIZES.length);
head.writeUInt16LE(1, 2);
head.writeUInt16LE(SIZES.length, 4);
let offset = head.length;
SIZES.forEach((size, i) => {
  const at = 6 + 16 * i;
  head.writeUInt8(size, at);
  head.writeUInt8(size, at + 1);
  head.writeUInt16LE(1, at + 4);
  head.writeUInt16LE(32, at + 6);
  head.writeUInt32LE(images[i].length, at + 8);
  head.writeUInt32LE(offset, at + 12);
  offset += images[i].length;
});
writeFileSync(path.join(DIR, "favicon.ico"), Buffer.concat([head, ...images]));

const square = svg.replace(' rx="7"', "");
if (square === svg) throw new Error("the drawing has no rounded corner to square");
writeFileSync(path.join(DIR, "apple-touch-icon.png"), await draw(square, 180).removeAlpha().png({ compressionLevel: 9 }).toBuffer());
