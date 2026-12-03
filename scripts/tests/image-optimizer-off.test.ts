// The Image Optimization API (/_next/image) stays switched off.
//   - next.config.ts sets images.unoptimized and keeps the default loader;
//   - the installed Next answers /_next/image with a 404 when unoptimized is
//     set, before validating any parameter (read from its server source, so a
//     Next upgrade that changes this branch fails here, not in production);
//   - no app code imports next/image or next/legacy/image (the optimizer is
//     not needed, and turning it back on must be a deliberate change);
//   - the create-next-app placeholder SVGs are gone from public/.
// Measured on a built app (next build + next start, 16.4.6): every
// /_next/image?url=... request answers 404, on every host.
// Run with:  npx tsx scripts/tests/image-optimizer-off.test.ts

import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";

import nextConfig from "../../next.config";

const ROOT = path.resolve(__dirname, "..", "..");
let passed = 0;
function test(name: string, fn: () => void) {
  fn();
  passed++;
  console.log(`  ✓ ${name}`);
}

test("next.config sets images.unoptimized with the default loader", () => {
  assert.equal(nextConfig.images?.unoptimized, true);
  assert.ok(nextConfig.images?.loader === undefined || nextConfig.images.loader === "default", "no custom loader");
  assert.equal(nextConfig.images?.loaderFile, undefined, "no loader file");
});

test("the installed Next 404s /_next/image when unoptimized, before validating params", () => {
  const require = createRequire(path.join(ROOT, "package.json"));
  const src = readFileSync(require.resolve("next/dist/server/next-server.js"), "utf8");
  const guard = src.indexOf("imagesConfig.unoptimized");
  const validate = src.indexOf("ImageOptimizerCache.validateParams");
  assert.ok(guard > 0, "the unoptimized branch exists in next-server.js");
  assert.ok(validate > guard, "the unoptimized branch runs before parameter validation");
  assert.match(src.slice(guard, validate), /render404/, "the unoptimized branch answers 404");
});

function sourceFiles(dir: string): string[] {
  return readdirSync(path.join(ROOT, dir), { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile() && /\.(ts|tsx|js|jsx|mjs)$/.test(e.name))
    .map((e) => path.join(e.parentPath ?? e.path, e.name));
}

test("no app code imports next/image", () => {
  const files = ["app", "components", "lib", "i18n"].flatMap(sourceFiles);
  assert.ok(files.length > 100, "the scan found the app sources");
  const offenders = files.filter((f) => /from\s+["']next\/(legacy\/)?image["']|require\(\s*["']next\/(legacy\/)?image["']\s*\)/.test(readFileSync(f, "utf8")));
  assert.deepEqual(offenders.map((f) => path.relative(ROOT, f)), []);
});

test("the create-next-app placeholder SVGs are not in public/", () => {
  for (const name of ["file.svg", "next.svg", "globe.svg", "window.svg"]) {
    assert.equal(existsSync(path.join(ROOT, "public", name)), false, `public/${name}`);
  }
});

console.log(`\n${passed} passed`);
