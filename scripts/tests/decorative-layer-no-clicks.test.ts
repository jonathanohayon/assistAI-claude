// A decorative layer never takes a click. #622: the scan dialog's header glow
// (an `absolute … blur-2xl` circle) was painted ABOVE the close X, so a click
// on the X landed on the glow and the dialog stayed open.
//
// The rule this guard enforces, across every .tsx under app/ + components/:
//   an element whose className carries BOTH `absolute` and a CSS filter blur
//   utility (`blur`, `blur-2xl`, `md:blur-[40px]` …; NOT `backdrop-blur-*`,
//   which is the clickable dimmed backdrop of a modal) is a decorative glow:
//   it must carry `pointer-events-none` in its className AND `aria-hidden`.
// Why this signature: a blurred absolute layer is unreadable by design (no
// text, no control can live in it), positioned (so it stacks above earlier
// un-positioned siblings), and usually larger than it looks (the blur spills
// past its box). Every one of them in the tree today is an empty <div>/<span>.
// Exemptions: EXEMPT below, each with a reason re-checked against the source;
// a stale exemption (the pattern no longer in the file) fails too.
// Comments are blanked first (#623's guard was tripped by a comment).
// No DB. Run with:  npx tsx scripts/tests/decorative-layer-no-clicks.test.ts
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

const ROOT = path.resolve(__dirname, "..", "..");

/** Comments blanked out (same length, newlines kept for line numbers):
 *  block comments (incl. JSX {/* … *\/}) and whole-line // comments. */
export function blankComments(src: string): string {
  const blank = (s: string) => s.replace(/[^\n]/g, " ");
  return src.replace(/\/\*[\s\S]*?\*\//g, blank).replace(/^[ \t]*\/\/.*$/gm, blank);
}

export interface Tag {
  line: number;
  /** Every attribute of the opening tag, brace contents included. */
  attrs: string;
}

/** Every JSX opening tag (lower- or upper-case name, incl. motion.div). */
export function openingTags(rawSrc: string): Tag[] {
  const src = blankComments(rawSrc);
  const out: Tag[] = [];
  const re = /<([A-Za-z][\w.]*)(?=[\s>/])/g;
  for (let m = re.exec(src); m; m = re.exec(src)) {
    let i = m.index + m[0].length;
    let depth = 0;
    let quote: string | null = null;
    for (; i < src.length; i++) {
      const c = src[i];
      if (quote) {
        if (c === "\\") i++;
        else if (c === quote) quote = null;
        continue;
      }
      if (c === '"' || c === "'" || c === "`") quote = c;
      else if (c === "{") depth++;
      else if (c === "}") depth--;
      else if (c === ">" && depth === 0) break;
    }
    out.push({ line: src.slice(0, m.index).split("\n").length, attrs: src.slice(m.index + m[0].length, i) });
  }
  return out;
}

/** The className attribute's raw value ("…" or {…}, template / ternary included), or null. */
export function classNameOf(tag: Tag): string | null {
  const m = /(?:^|\s)className=/.exec(tag.attrs);
  if (!m) return null;
  let i = m.index + m[0].length;
  const open = tag.attrs[i];
  if (open === '"' || open === "'") {
    const end = tag.attrs.indexOf(open, i + 1);
    return tag.attrs.slice(i + 1, end < 0 ? undefined : end);
  }
  if (open !== "{") return null;
  let depth = 0;
  const start = i;
  for (; i < tag.attrs.length; i++) {
    if (tag.attrs[i] === "{") depth++;
    else if (tag.attrs[i] === "}" && --depth === 0) break;
  }
  return tag.attrs.slice(start, i + 1);
}

const token = (name: string) => new RegExp(`(?<![\\w-])${name}(?![\\w-])`);
const ABSOLUTE = token("absolute");
// `blur` / `blur-…` as its own utility (a variant prefix like `md:` is fine);
// `backdrop-blur-…` is preceded by "-" so it never matches.
// (Built from a string: a lookbehind in a regex literal trips tsc's ES2017 target.)
const FILTER_BLUR = new RegExp("(?<![\\w-])blur(?:-[\\w\\[\\]./%-]+)?(?![\\w-])");
const NO_POINTER = token("pointer-events-none");
const ARIA_HIDDEN = /(?:^|\s)aria-hidden(?=[\s=/]|$)/;

/** A decorative glow: absolute + a filter blur in its className. */
export function isDecorativeGlow(tag: Tag): boolean {
  const cls = classNameOf(tag);
  return cls !== null && ABSOLUTE.test(cls) && FILTER_BLUR.test(cls);
}

/** What a glow is missing ([] = it can never take a click nor be read out). */
export function missing(tag: Tag): string[] {
  const cls = classNameOf(tag) ?? "";
  const out: string[] = [];
  if (!NO_POINTER.test(cls)) out.push("pointer-events-none");
  if (!ARIA_HIDDEN.test(tag.attrs)) out.push("aria-hidden");
  return out;
}

/** Glows allowed without the rule, each with a reason checked against the file. */
const EXEMPT: { file: string; line: string; reason: string; holds: (src: string) => boolean }[] = [];

// ── The sensor sees a glow, and only a glow ──────────────────────────────────
const tags = (src: string) => openingTags(src);
const glows = (src: string) => tags(src).filter(isDecorativeGlow);
assert.equal(glows(`<div className="absolute -right-8 h-32 w-32 rounded-full bg-white/10 blur-2xl" />`).length, 1, "the #622 glow is seen");
assert.deepEqual(missing(glows(`<div className="absolute -right-8 h-32 w-32 rounded-full bg-white/10 blur-2xl" />`)[0]), ["pointer-events-none", "aria-hidden"], "the #622 glow misses both");
assert.equal(glows(`<span\n  className={\`absolute inset-0 \${tone} blur-3xl\`}\n/>`).length, 1, "a template className across lines is seen");
assert.equal(glows(`<motion.div className={on ? "absolute blur-xl" : "absolute"} />`).length, 1, "a ternary className is seen");
assert.equal(glows(`<div className="absolute md:blur-[40px]" />`).length, 1, "a variant / arbitrary blur is seen");
assert.equal(glows(`<div className="absolute inset-0 blur" />`).length, 1, "a bare blur is seen");
assert.equal(glows(`<motion.div className="absolute inset-0 bg-black/40 backdrop-blur-sm" onClick={close} />`).length, 0, "a modal backdrop (backdrop-blur) is not a glow: it takes the closing click");
assert.equal(glows(`<div className="relative blur-2xl" />`).length, 0, "not positioned absolute: not a glow");
assert.equal(glows(`<div className="absolute-ish blur-2xl" />`).length, 0, "absolute must be its own token");
assert.equal(glows(`<div className="absolute" title="blur-2xl" />`).length, 0, "another attribute's words are not the className");
assert.equal(glows(`{/* <div className="absolute blur-2xl" /> */}\n// <div className="absolute blur-2xl" />`).length, 0, "a commented-out glow is not a glow");
assert.deepEqual(
  missing(glows(`<div aria-hidden className="pointer-events-none absolute blur-2xl" />`)[0]),
  [],
  "a fixed glow misses nothing",
);
assert.deepEqual(
  missing(glows(`<div aria-hidden="true" className={\`pointer-events-none absolute \${x} blur-2xl\`} />`)[0]),
  [],
  "aria-hidden=\"true\" and a template className count",
);
assert.deepEqual(
  missing(glows(`<div className="absolute blur-2xl" data-aria-hidden-x />`)[0]),
  ["pointer-events-none", "aria-hidden"],
  "a look-alike attribute is not aria-hidden",
);
assert.equal(tags(`<a onClick={() => a > b} className="absolute blur-2xl" />`).filter(isDecorativeGlow).length, 1, "an arrow inside braces does not end the tag");

// ── The tree ─────────────────────────────────────────────────────────────────
function tsxFiles(dir: string): string[] {
  return readdirSync(path.join(ROOT, dir), { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile() && e.name.endsWith(".tsx"))
    .map((e) => path.relative(ROOT, path.join(e.parentPath ?? e.path, e.name)).split(path.sep).join("/"))
    .sort();
}

const files = [...tsxFiles("app"), ...tsxFiles("components")];
assert.ok(files.length > 100, `the walk reaches the tree (${files.length} .tsx files)`);

let seen = 0;
const offenders: string[] = [];
for (const file of files) {
  const src = readFileSync(path.join(ROOT, file), "utf8");
  const lines = src.split("\n");
  for (const tag of openingTags(src)) {
    if (!isDecorativeGlow(tag)) continue;
    seen++;
    const lack = missing(tag);
    if (lack.length === 0) continue;
    const exempt = EXEMPT.find((e) => e.file === file && lines[tag.line - 1]?.includes(e.line));
    if (exempt) continue;
    offenders.push(`${file}:${tag.line} lacks ${lack.join(" + ")}`);
  }
}
// Presence before absence: the walk does find the glows it is about.
assert.ok(seen >= 20, `the sensor sees the tree's glows (${seen} found)`);
assert.deepEqual(
  offenders,
  [],
  "every decorative glow (absolute + blur) carries pointer-events-none + aria-hidden, so it never steals a control's click",
);

for (const e of EXEMPT) {
  const src = readFileSync(path.join(ROOT, e.file), "utf8");
  assert.ok(src.includes(e.line), `stale exemption: ${e.file} no longer has "${e.line}"`);
  assert.ok(e.holds(src), `exemption reason no longer holds: ${e.file}: ${e.reason}`);
}

console.log(`decorative-layer-no-clicks: ${seen} glows across ${files.length} files, all inert`);
