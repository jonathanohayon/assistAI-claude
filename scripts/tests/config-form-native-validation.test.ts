// The settings <form> (config-form.tsx) never lets the BROWSER block a save.
// Before the fix, an address the browser judged invalid in the "Learn from my
// site" field (an <input type="url">, which also refused a bare "example.com"
// the scan accepts) made native validation stop Save silently: no request,
// no message of ours, nothing saved.
//
// The rule this guard enforces (file set = config-form.tsx and its imports,
// transitively, within app/ + components/, as in the button-type guard):
//   1. the only <form> in the set is config-form's, and it has noValidate;
//   2. every <input> / <textarea> / <select> in the set that carries a
//      constraint the browser would check on submit — type url / email /
//      number / date / time / datetime-local / month / week, a type={...}
//      expression, a {...spread}, required, pattern, minLength, or min / max /
//      step on anything but a range — is EITHER marked by our own validation
//      (it has an aria-invalid= attribute: we say when it is wrong) OR listed
//      in REVIEWED below with the reason it can never hold a value we would
//      save wrongly, each reason checked against the file's source;
//   3. a REVIEWED entry whose count no longer matches fails too (no stale
//      exemption hides a new field).
// Not counted: maxLength (the browser stops typing at the limit, and
// tooLong is only raised by a user edit, so it can never block a submit),
// range inputs (always clamped), tel/text without pattern (no check).
// The server stays the source of truth; this is about never failing silently.
// No DB. Run with:  npx tsx scripts/tests/config-form-native-validation.test.ts
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

const ROOT = path.resolve(__dirname, "..", "..");
const ENTRY = path.join(ROOT, "app", "[locale]", "dashboard", "config-form.tsx");

/** A module's local imports (static, dynamic, re-exports), resolved to files. */
function importsOf(file: string): string[] {
  const src = readFileSync(file, "utf8");
  const out: string[] = [];
  for (const m of src.matchAll(/(?:\bfrom\s*|\bimport\s*\(?\s*)["']([^"']+)["']/g)) {
    const spec = m[1];
    const base = spec.startsWith("@/") ? path.join(ROOT, spec.slice(2)) : spec.startsWith(".") ? path.resolve(path.dirname(file), spec) : null;
    if (!base) continue;
    const hit = [base, `${base}.tsx`, `${base}.ts`, path.join(base, "index.tsx"), path.join(base, "index.ts")].find(
      (p) => existsSync(p) && /\.tsx?$/.test(p),
    );
    if (hit) out.push(hit);
  }
  return out;
}

/** config-form.tsx and everything it reaches through imports, inside app/ + components/. */
function renderedUnderForm(entry = ENTRY): string[] {
  const inTree = (f: string) => {
    const rel = path.relative(ROOT, f);
    return rel.startsWith(`app${path.sep}`) || rel.startsWith(`components${path.sep}`);
  };
  const seen = new Set<string>();
  const todo = [entry];
  while (todo.length) {
    const f = todo.pop()!;
    if (seen.has(f)) continue;
    seen.add(f);
    for (const n of importsOf(f)) if (inTree(n)) todo.push(n);
  }
  return [...seen].sort();
}

export interface Tag {
  name: string;
  line: number;
  /** The tag's attributes at brace depth 0: {...} contents become "{}"
   *  (a spread keeps its "..."), quoted strings at depth 0 are kept. */
  attrs: string;
}

/** Opening tags of the given element names, with their top-level attributes. */
/** Comments blanked out (same length, newlines kept for line numbers):
 *  block comments (incl. JSX {/* … *\/}) and whole-line // comments. A
 *  comment that mentions "the settings <form>" is not a form. */
export function blankComments(src: string): string {
  const blank = (s: string) => s.replace(/[^\n]/g, " ");
  return src.replace(/\/\*[\s\S]*?\*\//g, blank).replace(/^[ \t]*\/\/.*$/gm, blank);
}

export function openingTags(rawSrc: string, names: readonly string[]): Tag[] {
  const src = blankComments(rawSrc);
  const out: Tag[] = [];
  const re = new RegExp(`<(${names.map((n) => n.replace(".", "\\.")).join("|")})(?=[\\s>/])`, "g");
  for (let m = re.exec(src); m; m = re.exec(src)) {
    let i = m.index + m[0].length;
    let depth = 0;
    let quote: string | null = null;
    let attrs = "";
    for (; i < src.length; i++) {
      const c = src[i];
      if (quote) {
        if (depth === 0) attrs += c;
        if (c === quote) quote = null;
        continue;
      }
      if (c === '"' || c === "'" || c === "`") {
        quote = c;
        if (depth === 0) attrs += c;
        continue;
      }
      if (c === "{") {
        if (depth === 0) attrs += src.startsWith("{...", i) ? "{..." : "{";
        depth++;
        continue;
      }
      if (c === "}") {
        depth--;
        if (depth === 0) attrs += "}";
        continue;
      }
      if (c === ">" && depth === 0) break;
      if (depth === 0) attrs += c;
    }
    out.push({ name: m[1], line: src.slice(0, m.index).split("\n").length, attrs });
  }
  return out;
}

const BLOCKING_TYPES = new Set(["url", "email", "number", "date", "time", "datetime-local", "month", "week"]);

/** The constraints the browser would check on submit, as short labels ([] = none). */
export function nativeConstraints(tag: Tag): string[] {
  const a = tag.attrs;
  const has = (attr: string) => new RegExp(`(^|\\s)${attr}(?=[\\s=/]|$)`).test(a);
  const typeLit = a.match(/(?:^|\s)type="([^"]*)"/)?.[1];
  const typeExpr = /(?:^|\s)type=\{/.test(a);
  const out: string[] = [];
  if (typeLit && BLOCKING_TYPES.has(typeLit)) out.push(`type=${typeLit}`);
  if (typeExpr) out.push("type={expr}");
  if (/\{\.\.\./.test(a)) out.push("{...spread}");
  for (const attr of ["required", "pattern", "minLength"]) if (has(attr)) out.push(attr);
  if (typeLit !== "range") for (const attr of ["min", "max", "step"]) if (has(attr)) out.push(attr);
  return out;
}

/** Marked by our own validation: the element states aria-invalid. */
export const ownMarked = (tag: Tag) => /(^|\s)aria-invalid=/.test(tag.attrs);

/** Elements with native constraints and no aria-invalid, by file, each with
 *  why it can never hold a value we would save wrongly. `holds` checks the
 *  reason against the file's own source. */
const REVIEWED: { file: string; count: number; reason: string; holds: (src: string) => boolean }[] = [
  {
    file: "app/[locale]/dashboard/config/service-edit-modal.tsx",
    count: 2,
    reason: "rendered through createPortal into document.body: not under the <form> in the DOM, so never part of its submit",
    holds: (src) => /createPortal\(/.test(src) && /document\.body/.test(src),
  },
  {
    file: "app/[locale]/dashboard/config/centres-section.tsx",
    count: 2,
    reason: "the centre drawer is rendered through createPortal into document.body: not under the <form> in the DOM",
    holds: (src) => /createPortal\(/.test(src) && /document\.body/.test(src),
  },
  {
    file: "app/[locale]/dashboard/website-scan-wizard.tsx",
    count: 2,
    reason:
      "review-step numbers: every keystroke goes through wholeNumber() (a whole number >= 0), the state never holds what the number check refused; and since #622 the whole dialog is portalled into document.body, out of the <form>",
    holds: (src) => (src.match(/wholeNumber\(e\.target\.value\)/g) ?? []).length === 2 && /createPortal\(/.test(src) && /document\.body/.test(src),
  },
  {
    file: "app/[locale]/dashboard/config/notif-channel-card.tsx",
    count: 1,
    reason: 'type={inputType}: the prop is typed "tel" | "text", neither of which the browser checks on submit',
    holds: (src) => /inputType: "tel" \| "text";/.test(src),
  },

  {
    // The voice module's developer limit field (moved from VoiceBrick's NumberField in the voice-module PR, #772): the
    // SAME handling as before. commit() on blur / Enter (Enter's submit prevented) runs commitLimit, which clamps to
    // [min, max] on the step with VoiceBrick's exact formula (dev-fields/dev-edits.ts); only the clamped value
    // reaches the voice config, so the browser's native bubble never decides.
    file: "components/voice-module/dev-fields/fields.tsx",
    count: 1,
    reason: "LimitField: commit() on blur / Enter runs commitLimit, which clamps to [min, max] on the step; only the clamped value reaches the voice config",
    holds: (src) =>
      /onBlur=\{commit\}/.test(src) &&
      /e\.key === "Enter"[\s\S]{0,80}e\.preventDefault\(\);[\s\S]{0,40}commit\(\)/.test(src) &&
      /commitLimit\(draft, value, range\)/.test(src) &&
      /Math\.min\(range\.max, Math\.max\(range\.min, Math\.round\(n \/ range\.step\) \* range\.step\)\)/.test(
        readFileSync(path.join(ROOT, "components/voice-module/dev-fields/dev-edits.ts"), "utf8"),
      ),
  },
];

// ── The scanner sees each kind of constraint, and only those ─────────────────
const one = (src: string) => openingTags(src, ["input", "textarea", "select"]);
assert.deepEqual(nativeConstraints(one(`<input type="url" value={u} />`)[0]), ["type=url"], "type=url is seen");
assert.deepEqual(nativeConstraints(one(`<input\n  type="email"\n  onChange={(e) => a > b}\n/>`)[0]), ["type=email"], "across lines, past an arrow");
assert.deepEqual(nativeConstraints(one(`<input type="number" min={0} max={9} step={1} />`)[0]), ["type=number", "min", "max", "step"]);
assert.deepEqual(nativeConstraints(one(`<input required value={v} />`)[0]), ["required"], "a bare required");
assert.deepEqual(nativeConstraints(one(`<textarea minLength={3} />`)[0]), ["minLength"], "minLength on a textarea");
assert.deepEqual(nativeConstraints(one(`<select required={x}><option /></select>`)[0]), ["required"], "required on a select");
assert.deepEqual(nativeConstraints(one(`<input pattern="[0-9]*" />`)[0]), ["pattern"]);
assert.deepEqual(nativeConstraints(one(`<input type={kind} />`)[0]), ["type={expr}"], "an expression type may be anything");
assert.deepEqual(nativeConstraints(one(`<input {...props} />`)[0]), ["{...spread}"], "a spread may carry anything");
assert.deepEqual(nativeConstraints(one(`<input type="range" min={0} max={4} step={1} />`)[0]), [], "a range always clamps");
assert.deepEqual(nativeConstraints(one(`<input type="text" maxLength={80} />`)[0]), [], "maxLength never blocks a submit");
assert.deepEqual(nativeConstraints(one(`<input type="tel" placeholder="required" />`)[0]), [], "words inside strings are not attributes");
assert.deepEqual(nativeConstraints(one(`<input onChange={() => set({ required: true, min: 1 })} />`)[0]), [], "object keys in a handler are not attributes");
assert.deepEqual(nativeConstraints(one(`<input aria-required="true" />`)[0]), [], "aria-required is not required");
assert.ok(ownMarked(one(`<input type="email" aria-invalid={bad || undefined} />`)[0]), "aria-invalid marks our own validation");
assert.ok(!ownMarked(one(`<input type="email" aria-describedby={x} />`)[0]), "aria-describedby alone does not");
assert.deepEqual(one(`<inputs /> <Input type="url" />`), [], "other tags are ignored");
assert.deepEqual(openingTags(`  // opened from inside the settings <form>, and\n<form noValidate>`, ["form"]).map((t) => t.line), [2], "a // comment is not a form; line numbers kept");
assert.deepEqual(one(`{/* <input type="url" /> */}\n<input type="email" />`).map((t) => t.line), [2], "a JSX block comment is not an input");
assert.equal(openingTags(`const u = "https://x.y"; <form noValidate>`, ["form"]).length, 1, "a URL in a string is not a comment");

// ── The real set ─────────────────────────────────────────────────────────────
const files = renderedUnderForm();
for (const must of [
  ENTRY,
  path.join(ROOT, "components", "bricks", "knowledge", "SheetCard.tsx"),
  path.join(ROOT, "app", "[locale]", "dashboard", "website-scan-wizard.tsx"),
  path.join(ROOT, "app", "[locale]", "dashboard", "config", "owner-email-card.tsx"),
]) assert.ok(files.includes(must), `${path.relative(ROOT, must)} is reached from config-form.tsx`);

// 1. The one <form>, noValidate.
const forms = files.flatMap((f) => openingTags(readFileSync(f, "utf8"), ["form"]).map((t) => ({ f, t })));
assert.equal(forms.length, 1, `exactly one <form> under the settings screen:\n${forms.map((x) => `${path.relative(ROOT, x.f)}:${x.t.line}`).join("\n")}`);
assert.equal(forms[0].f, ENTRY, "the <form> is config-form's");
assert.match(forms[0].t.attrs, /(^|\s)noValidate(?=[\s=/]|$)/, "the settings <form> has noValidate: the browser never blocks a save");

// 2 + 3. Every natively constrained field is ours or reviewed.
const unhandled: string[] = [];
const perFile = new Map<string, string[]>();
let constrained = 0;
for (const f of files) {
  const rel = path.relative(ROOT, f);
  for (const tag of openingTags(readFileSync(f, "utf8"), ["input", "textarea", "select", "motion.input", "motion.textarea"])) {
    const c = nativeConstraints(tag);
    if (c.length === 0) continue;
    constrained++;
    if (ownMarked(tag)) continue;
    const list = perFile.get(rel) ?? [];
    list.push(`${rel}:${tag.line} <${tag.name}> ${c.join(" ")}`);
    perFile.set(rel, list);
  }
}
for (const [rel, list] of perFile) {
  const reviewed = REVIEWED.find((r) => r.file === rel);
  if (!reviewed) {
    unhandled.push(...list.map((l) => `${l}  (no aria-invalid, not reviewed)`));
    continue;
  }
  if (reviewed.count !== list.length) unhandled.push(`${rel}: ${list.length} unmarked constrained field(s), ${reviewed.count} reviewed:\n  ${list.join("\n  ")}`);
  else if (!reviewed.holds(readFileSync(path.join(ROOT, rel), "utf8"))) unhandled.push(`${rel}: the reviewed reason no longer holds: ${reviewed.reason}`);
}
for (const r of REVIEWED) if (!perFile.has(r.file)) unhandled.push(`${r.file}: reviewed, but has no unmarked constrained field any more (remove the entry)`);

console.log(
  `config-form-native-validation: ${files.length} files under the settings <form>, ${constrained} natively constrained field(s), ${REVIEWED.reduce((n, r) => n + r.count, 0)} reviewed, ${unhandled.length} unhandled`,
);
assert.deepEqual(unhandled, [], `every natively constrained field under the settings <form> has our own handling:\n${unhandled.join("\n")}`);
console.log("config-form-native-validation: ok");
