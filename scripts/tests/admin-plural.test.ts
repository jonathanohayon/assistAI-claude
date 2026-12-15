// Admin counts use real French plurals, never a « (s) » suffix.
//   1. frPlural / frCount follow Intl.PluralRules("fr"): 0, 1 and 1.5 are
//      singular; 2 and large numbers (ICU's "many" for 1 000 000) are plural.
//   2. Render: the transcripts explorer's result header (ResultCount) shows
//      « 0 résultat », « 1 résultat », « 2 résultats » (same for « affiché »)
//      and no « (s) ».
//   3. Guard: no user-visible « (s) »-style plural in app/admin/** or
//      components/admin/** (string literals, template parts and JSX text,
//      parsed with the TypeScript AST; comments and console.* args skipped,
//      test files excluded). Planted mutants prove the scanner sees each
//      shape, and a console / comment control proves it skips those.
// Run with:  npx tsx scripts/tests/admin-plural.test.ts

import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";

import { ResultCount } from "../../app/admin/api-transcripts-explorer";
import { frCount, frPlural } from "../../lib/admin/plural";

const ROOT = join(__dirname, "..", "..");
let passed = 0;
function test(name: string, fn: () => void) {
  fn();
  passed++;
  console.log(`  ok ${name}`);
}

// ---- 1. helper ----
test("frPlural: 0 and 1 are singular in French", () => {
  assert.equal(frPlural(0, "résultat", "résultats"), "résultat");
  assert.equal(frPlural(1, "résultat", "résultats"), "résultat");
});
test("frPlural: 1.5 is singular (fr rule: integer part 0 or 1)", () => {
  assert.equal(frPlural(1.5, "résultat", "résultats"), "résultat");
});
test("frPlural: 2 and 1234 are plural", () => {
  assert.equal(frPlural(2, "résultat", "résultats"), "résultats");
  assert.equal(frPlural(1234, "résultat", "résultats"), "résultats");
});
test("frPlural: 1 000 000 (ICU category 'many') takes the plural", () => {
  assert.equal(new Intl.PluralRules("fr").select(1_000_000), "many");
  assert.equal(frPlural(1_000_000, "résultat", "résultats"), "résultats");
});
test("frCount prefixes the number", () => {
  assert.equal(frCount(0, "affiché", "affichés"), "0 affiché");
  assert.equal(frCount(3, "affiché", "affichés"), "3 affichés");
});

// ---- 2. render ----
const header = (count: number, shown: number) =>
  renderToStaticMarkup(createElement(ResultCount, { count, shown }));
test("explorer header: 0 / 1 / 2 render the right word", () => {
  assert.equal(header(0, 0), "0 résultat · 0 affiché");
  assert.equal(header(1, 1), "1 résultat · 1 affiché");
  assert.equal(header(2, 2), "2 résultats · 2 affichés");
  assert.equal(header(120, 50), "120 résultats · 50 affichés");
});
test("explorer header: no « (s) » in the render", () => {
  for (const [c, s] of [[0, 0], [1, 1], [2, 2], [120, 50]]) {
    assert.ok(!header(c, s).includes("(s)"), header(c, s));
  }
});
test("explorer source: the old « résultat(s) » line is gone and ResultCount is used", () => {
  const src = readFileSync(join(ROOT, "app/admin/api-transcripts-explorer.tsx"), "utf8");
  assert.ok(!src.includes("résultat(s)"));
  assert.ok(!src.includes("affiché(s)"));
  assert.match(src, /<ResultCount count=\{result\.count\} shown=\{result\.items\.length\} \/>/);
});

// ---- 3. guard ----
// A word glued to a parenthesised plural/gender suffix: résultat(s), jour(s),
// connecté(e), animal(aux)… Only user-visible text is checked.
const PAREN_PLURAL = /[A-Za-zÀ-ÿ]\((s|x|e|es|aux)\)/;

function isConsoleArg(node: ts.Node): boolean {
  for (let p = node.parent; p; p = p.parent) {
    if (ts.isCallExpression(p)) {
      const callee = p.expression;
      if (
        ts.isPropertyAccessExpression(callee) &&
        ts.isIdentifier(callee.expression) &&
        callee.expression.text === "console"
      ) {
        return true;
      }
    }
  }
  return false;
}

function findParenPlurals(source: string, fileName: string): string[] {
  const sf = ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const hits: string[] = [];
  const check = (node: ts.Node, text: string) => {
    if (PAREN_PLURAL.test(text) && !isConsoleArg(node)) {
      const line = sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;
      hits.push(`${fileName}:${line}: ${text.trim()}`);
    }
  };
  const visit = (node: ts.Node) => {
    if (
      ts.isStringLiteral(node) ||
      ts.isNoSubstitutionTemplateLiteral(node) ||
      ts.isTemplateHead(node) ||
      ts.isTemplateMiddle(node) ||
      ts.isTemplateTail(node)
    ) {
      check(node, node.text);
    } else if (ts.isJsxText(node)) {
      check(node, node.getText(sf));
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return hits;
}

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (/\.(ts|tsx)$/.test(name) && !/\.test\.(ts|tsx)$/.test(name)) out.push(p);
  }
  return out;
}

test("guard: planted mutants are caught (JSX text, string, template, gender)", () => {
  const mutant = [
    "export const A = () => <p>{n} résultat(s)</p>;",
    'export const B = "3 jour(s) restants";',
    "export const C = `${n} appel(s) manqué(s)`;",
    'export const D = "Restez connecté(e)";',
  ].join("\n");
  const hits = findParenPlurals(mutant, "mutant.tsx");
  assert.equal(hits.length, 4, hits.join("\n"));
});
test("guard: the real explorer with its old line planted back is caught", () => {
  const real = readFileSync(join(ROOT, "app/admin/api-transcripts-explorer.tsx"), "utf8");
  assert.deepEqual(findParenPlurals(real, "explorer.tsx"), []);
  const reverted = real.replace(
    "<ResultCount count={result.count} shown={result.items.length} />",
    "{result.count} résultat(s) · {result.items.length} affiché(s)",
  );
  assert.notEqual(reverted, real);
  // Two JSX text runs: « résultat(s) · » and « affiché(s) ».
  assert.equal(findParenPlurals(reverted, "explorer.tsx").length, 2);
});
test("guard: console args, comments and code like view(s) are not flagged", () => {
  const control = [
    "// 3 résultat(s) in a comment",
    "/* jour(s) */",
    'console.warn("retry(s) left", n);',
    "const v = view(s); const k = items.map((s) => s);",
  ].join("\n");
  assert.deepEqual(findParenPlurals(control, "control.tsx"), []);
});
test("guard: no « (s) » plural left in app/admin/** or components/admin/**", () => {
  const files = [...walk(join(ROOT, "app/admin")), ...walk(join(ROOT, "components/admin"))];
  assert.ok(files.length > 20, `scanned only ${files.length} files`);
  const hits = files.flatMap((f) =>
    findParenPlurals(readFileSync(f, "utf8"), relative(ROOT, f)),
  );
  assert.deepEqual(hits, []);
});

console.log(`\nadmin-plural: ${passed} passed`);
