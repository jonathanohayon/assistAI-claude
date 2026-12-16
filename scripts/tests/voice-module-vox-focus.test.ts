// The voice module's focus sign on VOX is vox's own (app/vox-site/vox.css « Focus (sheet 1.5) »): a
// --vx-focus-ring ring touching the element, then a --vx-focus-outline outline just outside it. The module draws
// it with the app's `focus-visible:focus-ring` utility, fed by app/vox-site/voice-module-utilities.vox.css:
//   outline colour = --vx-focus-outline, outline width = --vx-focus-w, band (box-shadow) = --vx-focus-ring of
//   --vx-focus-offset, outline offset = that band (so the outline sits right outside the ring).
// Contrast: the outline against vox's surfaces (raised + page), light and the dark proof, >= 3:1.
// Presence: today's mapping (the outline in --vm-ring = the yellow --vx-focus-ring) on white is RED (~1.4:1).
// Mock data only. Run with:  npx tsx scripts/tests/voice-module-vox-focus.test.ts
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const ROOT = new URL("../../", import.meta.url).pathname;
const read = (p: string) => readFileSync(join(ROOT, p), "utf8");

const vox = read("app/vox-site/vox.css");
const utilities = read("app/vox-site/voice-module-utilities.vox.css");
const theme = read("app/vox-site/voice-module-theme.vox.css");

/** The declarations of the first block whose selector is exactly `selector`. */
function block(css: string, selector: string): Record<string, string> {
  const at = css.indexOf(`${selector} {`);
  assert.ok(at >= 0, `block ${selector}`);
  const body = css.slice(css.indexOf("{", at) + 1, css.indexOf("}", at));
  const out: Record<string, string> = {};
  for (const m of body.replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)) out[m[1]] = m[2].trim();
  return out;
}

const light = block(vox, ":root");
const dark = { ...light, ...block(vox, ':root[data-vx-theme="dark"]') };
const scope = block(utilities, '[data-voice-site="vox"] [data-voice-module]');
const vmTheme = block(theme, '[data-voice-site="vox"] [data-voice-module]');

/** Resolves var(--x) chains against `tokens` down to a literal. */
function resolve(value: string, tokens: Record<string, string>): string {
  let v = value;
  for (let i = 0; i < 10; i++) {
    const m = /^var\((--[\w-]+)\)$/.exec(v);
    if (!m) return v;
    assert.ok(tokens[m[1]] !== undefined, `${m[1]} is defined`);
    v = tokens[m[1]];
  }
  throw new Error(`unresolved ${value}`);
}

function lum(hex: string): number {
  assert.match(hex, /^#[0-9a-f]{6}$/i, `a hex colour: ${hex}`);
  const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
}
const ratio = (a: string, b: string) => {
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
};

let passed = 0;
const ok = (what: string) => {
  passed++;
  console.log(`  ✓ ${what}`);
};

console.log("voice module × vox focus sign");

// 1. The utility's inputs ARE vox's focus pattern (vox.css :focus-visible: outline focus-w focus-outline at
//    focus-offset, box-shadow 0 0 0 focus-w focus-ring).
assert.equal(scope["--focus-ring-color"], "var(--vx-focus-outline)", "outline colour = vox's focus outline");
assert.equal(scope["--focus-ring-width"], "var(--vx-focus-w)", "outline width = vox's focus width");
assert.equal(scope["--focus-band-color"], "var(--vx-focus-ring)", "the ring touching the element = vox's focus ring");
assert.equal(scope["--focus-band-width"], "var(--vx-focus-offset)", "the ring's width = the outline's offset");
assert.match(vox, /:focus-visible \{\s*outline: var\(--vx-focus-w\) solid var\(--vx-focus-outline\);\s*outline-offset: var\(--vx-focus-offset\);\s*box-shadow: 0 0 0 var\(--vx-focus-w\) var\(--vx-focus-ring\);/, "vox's own pattern, as reproduced");
assert.equal(resolve("var(--vx-focus-offset)", light), resolve("var(--vx-focus-w)", light), "the ring (focus-w wide in vox) ends where the outline starts");
// The utility the module uses reads exactly these inputs.
assert.match(utilities, /@utility focus-ring \{[\s\S]*outline-color: var\(--focus-ring-color\);[\s\S]*outline-offset: var\(--focus-band-width\);[\s\S]*--tw-ring-offset-shadow: 0 0 0 var\(--focus-band-width\) var\(--focus-band-color\);/);
assert.equal(read("components/voice-module/style-classes.ts").match(/FOCUS = "([^"]+)"/)?.[1], "focus-visible:focus-ring", "the module's FOCUS is that utility");
ok("the module's focus-ring inputs on vox = vox's ring + outline (sheet 1.5)");

// 2. The sign (the outline) on vox's surfaces, light and the dark proof: >= 3:1.
for (const [name, tokens] of [["light", light], ["dark proof", dark]] as const) {
  const outline = resolve(scope["--focus-ring-color"], tokens);
  for (const surface of ["--vx-surface-raised", "--vx-surface"]) {
    const bg = resolve(`var(${surface})`, tokens);
    const r = ratio(outline, bg);
    assert.ok(r >= 3, `${name}: outline ${outline} on ${surface} ${bg}: ${r.toFixed(2)}:1`);
    ok(`${name}: outline ${outline} on ${surface} ${bg}: ${r.toFixed(2)}:1`);
  }
}

// 3. Presence: today's mapping (the outline in --vm-ring, which vox maps to the yellow --vx-focus-ring) is RED.
{
  assert.equal(vmTheme["--vm-ring"], "var(--vx-focus-ring)", "the premise: --vm-ring is vox's yellow ring");
  const yellow = resolve(vmTheme["--vm-ring"], light);
  const r = ratio(yellow, resolve("var(--vx-surface-raised)", light));
  assert.ok(r < 3, `presence: yellow ${yellow} on white must be RED (${r.toFixed(2)}:1)`);
  ok(`presence: the old outline (yellow ${yellow} on white) is ${r.toFixed(2)}:1 → RED`);
}

console.log(`\n${passed} passed`);
