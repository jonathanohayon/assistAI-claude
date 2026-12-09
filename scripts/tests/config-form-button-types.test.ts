// Every <button> rendered under the settings <form> (config-form.tsx) states its
// type. An untyped button inside a form is a submit: before the fix, the
// website-scan wizard's "scan", "rescan", "apply", merge toggles, service
// remove and close buttons each submitted the settings form, i.e. saved the
// customer's pending edits without them pressing Save.
//   - the file set is derived from the import graph: config-form.tsx and its
//     imports, transitively, within app/ + components/ (printed with its count);
//   - every <button> / <motion.button> in that set has an explicit type=;
//   - the scanner is shown to see an untyped button (and to accept typed ones,
//     arrows and nested JSX in attributes, spreads that are not a type).
// No DB. Run with:  npx tsx scripts/tests/config-form-button-types.test.ts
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
export function renderedUnderForm(entry = ENTRY): string[] {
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

/** The opening tags of <button> / <motion.button> without an explicit type=, as "line: tag start". */
export function untypedButtons(src: string): string[] {
  const out: string[] = [];
  const re = /<(?:motion\.)?button(?=[\s>/])/g;
  for (let m = re.exec(src); m; m = re.exec(src)) {
    // Read the attributes up to the tag's closing ">" at brace depth 0 (skips
    // "=>" in handlers, JSX and strings inside {...}).
    let i = m.index + m[0].length;
    let depth = 0;
    let quote: string | null = null;
    let attrsTop = ""; // attribute text at depth 0 only
    for (; i < src.length; i++) {
      const c = src[i];
      if (quote) {
        // String contents never count as attributes ("a type=x" is a label).
        if (c === quote) {
          quote = null;
          if (depth === 0) attrsTop += c;
        }
        continue;
      }
      if (c === '"' || c === "'" || c === "`") quote = c;
      else if (c === "{") depth++;
      else if (c === "}") depth--;
      else if (c === ">" && depth === 0) break;
      if (depth === 0 || (depth === 1 && c === "{")) attrsTop += c;
    }
    if (!/(^|\s)type\s*=/.test(attrsTop)) {
      const line = src.slice(0, m.index).split("\n").length;
      out.push(`${line}: ${src.slice(m.index, m.index + 60).replace(/\s+/g, " ")}`);
    }
  }
  return out;
}

// ── The scanner sees an untyped button, and only that ───────────────────────
assert.deepEqual(untypedButtons(`<button onClick={() => go()}>x</button>`).length, 1, "an untyped button is seen");
assert.deepEqual(untypedButtons(`<motion.button\n  onClick={go}\n>x</motion.button>`).length, 1, "an untyped motion.button is seen");
assert.deepEqual(untypedButtons(`<button {...props}>x</button>`).length, 1, "a spread is not an explicit type");
assert.deepEqual(untypedButtons(`<button type="button" onClick={() => a > b}>x</button>`), [], "typed, arrow and > in a handler");
assert.deepEqual(untypedButtons(`<button\n  onClick={() => set({ a: <span>{"type="}</span> })}\n  type="submit"\n>x</button>`), [], "type after nested JSX");
assert.deepEqual(untypedButtons(`<button type={busy ? "button" : "submit"}>x</button>`), [], "an expression type is explicit");
assert.deepEqual(untypedButtons(`<button aria-label="a type=x" onClick={f}>x</button>`).length, 1, "type= inside a string is not a type");
assert.deepEqual(untypedButtons(`<ButtonGroup onClick={f} /> <buttonish />`), [], "other tags are ignored");

// ── The real set ────────────────────────────────────────────────────────────
const files = renderedUnderForm();
assert.ok(files.includes(ENTRY), "the entry itself");
for (const must of [
  path.join(ROOT, "app", "[locale]", "dashboard", "website-scan-wizard.tsx"),
  path.join(ROOT, "components", "bricks", "knowledge", "KnowledgeBrick.tsx"),
]) assert.ok(files.includes(must), `${path.relative(ROOT, must)} is reached from config-form.tsx`);

const offenders: string[] = [];
for (const f of files) for (const u of untypedButtons(readFileSync(f, "utf8"))) offenders.push(`${path.relative(ROOT, f)}:${u}`);
console.log(`config-form-button-types: ${files.length} files rendered under the settings <form> (import graph), ${offenders.length} untyped button(s)`);
assert.deepEqual(offenders, [], `every <button> under the settings <form> states its type:\n${offenders.join("\n")}`);
console.log("config-form-button-types: ok");
