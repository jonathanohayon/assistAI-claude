// The vox site's sheet for the voice module's utilities (app/vox-site/voice-module-utilities.vox.css), COMPILED
// with the Tailwind v4 node API the build uses (@tailwindcss/node compile + @tailwindcss/oxide Scanner, the same
// flow as @tailwindcss/postcss): the module's real classes get rules, a class the module does not use gets none,
// and there is no preflight (vox keeps its own base).
// Run with:  npx tsx scripts/tests/voice-module-vox-css.test.ts

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { compile } from "@tailwindcss/node";
import { Scanner } from "@tailwindcss/oxide";

import { REPO_ROOT, assertScanRead, scanSources } from "./helpers/source-scan";

const SHEET = join(REPO_ROOT, "app/vox-site/voice-module-utilities.vox.css");

/** Compiles the sheet as the postcss plugin does; `extra` = planted candidates added to the scanned ones. */
async function build(extra: string[] = [], edit: (css: string) => string = (c) => c): Promise<{ css: string; scanned: string[] }> {
  const input = edit(readFileSync(SHEET, "utf8"));
  const compiler = await compile(input, { base: dirname(SHEET), from: SHEET, onDependency: () => {} });
  const root = compiler.root;
  const sources = (root === "none" ? [] : root === null ? [{ base: dirname(SHEET), pattern: "**/*", negated: false }] : [{ ...root, negated: false }]).concat(compiler.sources);
  const scanned = new Scanner({ sources }).scan();
  return { css: compiler.build([...scanned, ...extra]), scanned };
}

/** The rule text for one class (its escaped selector), or null. */
function ruleFor(css: string, cls: string): string | null {
  const esc = cls.replace(/[^a-zA-Z0-9_-]/g, (c) => `\\${c}`);
  // The whole selector: `.flex` must not match `.flex-1` (followed by whitespace, `{`, `,` or `:` only).
  const m = new RegExp(`\\.${esc.replace(/[\\[\]().*+?^$|{}]/g, "\\$&")}(?=[\\s{,:])`).exec(css);
  if (!m) return null;
  return css.slice(m.index, css.indexOf("}", m.index) + 1);
}

/** Viewport-breakpoint classes (sm: md: lg: xl: 2xl:, never the container's @sm: …) in a source. */
function viewportVariants(src: string): string[] {
  return [...src.matchAll(/(?<![@\w-])(?:sm|md|lg|xl|2xl):[^\s"'`]+/g)].map((m) => m[0]);
}

/** The class tokens a TSX source writes in className / class strings (literal, quoted or template). */
function markupClasses(src: string): string[] {
  const out: string[] = [];
  for (const m of src.matchAll(/\bclass(?:Name)?=\{?\s*(["'`])([\s\S]*?)\1/g)) {
    for (const tok of m[2].replace(/\$\{[^}]*\}/g, " ").split(/\s+/)) if (tok) out.push(tok);
  }
  return out;
}

async function main() {
  const { css, scanned } = await build();

  // The scan read the module only: source(none) + @source "../../components/voice-module".
  assert.ok(scanned.includes("rounded-[var(--vm-radius-card)]"), "the scanner found the vm-card radius class in the module");
  assert.ok(!scanned.some((c) => c.startsWith("vx:")), "presence of the boundary: no vox (vx:) class was scanned");

  // A sample of the module's real classes have rules.
  const samples: Array<[string, RegExp]> = [
    ["rounded-[var(--vm-radius-card)]", /border-radius:\s*var\(--vm-radius-card\)/],
    ["bg-[var(--vm-surface)]", /background-color:\s*var\(--vm-surface\)/],
    ["grid-cols-2", /grid-template-columns:\s*repeat\(2/],
    ["flex", /display:\s*flex/],
    ["border-s-4", /border-inline-start-width/],
    ["font-[family-name:var(--vm-font)]", /font-family:\s*var\(--vm-font\)/],
  ];
  for (const [cls, decl] of samples) {
    const rule = ruleFor(css, cls);
    assert.ok(rule, `a rule exists for the module class ${cls}`);
    assert.match(rule, decl, `${cls} compiles to its declaration`);
  }
  assert.match(css, /\.focus-visible\\:focus-ring\s*\{\s*&:focus-visible\s*\{[^}]*outline-color:\s*var\(--focus-ring-color\)/, "focus-visible:focus-ring is generated and reads --focus-ring-color");
  // The split is a CONTAINER query on the module's own width (the root is `@container`), never the viewport.
  assert.match(ruleFor(css, "@container") ?? "", /container-type:\s*inline-size/, "the root's @container class makes it a size container");
  assert.match(css, /\.\\@3xl\\:col-span-1\s*\{\s*@container \(width >= 48rem\)\s*\{\s*grid-column: span 1/, "@3xl:col-span-1 compiles to a 48rem container query");
  assert.match(css, /\.\\@3xl\\:sticky\s*\{\s*@container \(width >= 48rem\)\s*\{\s*position: sticky/, "the sticky test column keys on the container too");
  console.log(`✓ ${scanned.length} module candidates; sample rules (radius token, surface, grid, flex, logical border, font, focus-ring, @container split) present`);

  // ── The module source splits on the container, never on a viewport breakpoint ──
  const MODULE_ROOT = join(REPO_ROOT, "components/voice-module/VoiceModule.tsx");
  const rootSrc = readFileSync(MODULE_ROOT, "utf8");
  assert.deepEqual(viewportVariants(rootSrc), [], "VoiceModule.tsx uses no viewport breakpoint (sm: / md: / lg: / xl: / 2xl:)");
  for (const cls of ["@container", "@3xl:col-span-1", "@3xl:sticky", "grid-cols-[minmax(0,1fr)_auto]"]) {
    assert.ok(rootSrc.includes(cls), `presence: VoiceModule.tsx writes ${cls}`);
  }
  const plantedSplit = rootSrc.replace("grid grid-cols-[minmax(0,1fr)_auto]", "grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_22rem]");
  assert.notEqual(plantedSplit, rootSrc, "the planted viewport split applies");
  assert.deepEqual(viewportVariants(plantedSplit), ["lg:grid-cols-[minmax(0,1fr)_22rem]"], "sensor: a planted lg:grid-cols on the split is reported");
  console.log("✓ the split is a container query; a planted lg:grid-cols is reported");

  // Presence control: a class the module does NOT use gets no rule, unless it is planted as a candidate.
  const PLANTED = "tracking-[0.42em]";
  assert.ok(!scanned.includes(PLANTED), "the planted class is not in the module");
  assert.equal(ruleFor(css, PLANTED), null, "a class outside the module gets no rule");
  const withPlant = (await build([PLANTED])).css;
  assert.ok(ruleFor(withPlant, PLANTED), "sensor: the same class planted as a candidate does get a rule");
  for (const voxLike of ["container", "underline", "hidden"]) {
    if (!scanned.includes(voxLike)) assert.equal(ruleFor(css, voxLike), null, `${voxLike} (not in the module) has no rule`);
  }
  console.log("✓ only the module's classes: a planted class is absent, then present once planted");

  // No preflight: no reset of every element, no base layer content.
  // (Tailwind's `@layer properties` fallback does select every element, but only to set --tw-* defaults.)
  assert.doesNotMatch(css, /box-sizing:\s*border-box/, "no preflight reset (box-sizing)");
  assert.doesNotMatch(css, /::file-selector-button/, "no preflight reset (its universal selector)");
  assert.doesNotMatch(css, /-webkit-text-size-adjust/, "no preflight html rule");
  assert.doesNotMatch(css, /@layer base\s*\{[^}]*\S/, "no base layer rules");
  // The sensor: the same sheet with preflight planted does show the reset.
  const planted = (await build([], (c) => c.replace('@import "tailwindcss/theme.css" layer(theme);', '@import "tailwindcss/theme.css" layer(theme);\n@import "tailwindcss/preflight.css" layer(base);'))).css;
  assert.match(planted, /box-sizing:\s*border-box/, "sensor: a planted preflight import is detected");
  // No prefix: the rules are plain `.flex`, never `.vx\:flex`.
  assert.doesNotMatch(css, /\.vx\\:/, "no vx: prefix");
  console.log("✓ no preflight, no prefix");

  // ── No restyling of vox's own pages: no generated utility is a class vox markup uses unprefixed ──
  const generated = scanned.filter((c) => ruleFor(css, c) !== null);
  assert.ok(generated.length > 50, `presence: the generated utilities are listed (${generated.length})`);
  const voxScan = scanSources(["components/vox", "app/vox-site", "components/voice-module-adapters"], { ext: /\.tsx?$/ });
  assertScanRead(voxScan, "vox markup scan", { minFiles: 50, minPerRoot: 1, sentinels: ["components/vox/Button.tsx", "components/voice-module-adapters/VoxVoiceSection.tsx"] });
  const overlap = (files: ReadonlyMap<string, string>) => {
    const gen = new Set(generated);
    const out: string[] = [];
    for (const [f, src] of files) for (const cls of markupClasses(src)) if (gen.has(cls)) out.push(`${f}: ${cls}`);
    return out;
  };
  const voxFiles = new Map(voxScan.files.map((f) => [f, voxScan.text.get(f)!] as const));
  assert.deepEqual(overlap(voxFiles), [], "no vox markup class (unprefixed) has a rule in the module's sheet");
  const withPlantedClass = new Map(voxFiles).set("components/vox/__planted__.tsx", 'export const X = () => <div className="vx-row hidden" />;');
  assert.deepEqual(overlap(withPlantedClass), ["components/vox/__planted__.tsx: hidden"], "sensor: a planted bare `hidden` in vox markup is reported");
  console.log(`✓ ${generated.length} generated utilities, none used unprefixed by the ${voxScan.files.length} vox / adapter files`);

  // ── The vox mount imports, in order: the module, then this utilities sheet, then vox's token theme ──
  const section = readFileSync(join(REPO_ROOT, "components/voice-module-adapters/VoxVoiceSection.tsx"), "utf8");
  const at = (spec: string) => section.indexOf(`"${spec}"`);
  const order = ["@/components/voice-module/VoiceModule", "@/app/vox-site/voice-module-utilities.vox.css", "@/app/vox-site/voice-module-theme.vox.css"];
  for (const spec of order) assert.ok(at(spec) >= 0, `VoxVoiceSection imports ${spec}`);
  assert.ok(at(order[0]) < at(order[1]) && at(order[1]) < at(order[2]), "import order: module → utilities → theme");
  assert.match(section, /data-voice-site="vox"/, "VoxVoiceSection's outer element carries data-voice-site=\"vox\" (the themes' scope)");
  console.log("✓ VoxVoiceSection: module → utilities → theme, wrapper scoped data-voice-site=\"vox\"");

  console.log("\nvoice-module-vox-css: all passed");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
