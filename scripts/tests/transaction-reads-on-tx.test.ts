// What a transaction reads and writes goes through the transaction: inside
// every `x.transaction(callback)` of lib/ and app/, the callback and the
// functions it calls use the `tx` they are given, never lib/db's `db`. So
// settings are read and saved together. A helper used on both sides takes
// where to read: `(…, on = db)`, called with `tx` inside a transaction.
//
// Followed with the TypeScript checker, call by call. Left out: what is not
// waited for (`void …`, fireSafely, trackAlertSideEffect: a log, an alert).
// ITS LIMIT: it does not follow a function handed over as a parameter,
// injected (a `deps` member) or loaded on demand (`await import(…)`). Those are
// read by hand, and shown by a test that runs them
// (scripts/tests/tool-settings-saved-together-db.test.ts).
// Pure (nothing is run, no database). Run with:
//   npx tsx scripts/tests/transaction-reads-on-tx.test.ts

import assert from "node:assert/strict";
import { join, relative } from "node:path";

import ts from "typescript";

const ROOT = join(new URL(".", import.meta.url).pathname, "../..");
const DB_FILE = join(ROOT, "lib/db/index.ts");
const FIXTURE = join(ROOT, "scripts/tests/fixtures/transaction-reads/sample.ts");
const NOT_WAITED_FOR = /^(fireSafely|trackAlertSideEffect)$/;

const config = ts.getParsedCommandLineOfConfigFile(join(ROOT, "tsconfig.json"), {}, { ...ts.sys, onUnRecoverableConfigFileDiagnostic: (d) => assert.fail(String(d.messageText)) })!;
const inScope = (f: string) => /^(lib|app)\//.test(relative(ROOT, f));
const program = ts.createProgram([...config.fileNames.filter(inScope), FIXTURE], config.options);
const checker = program.getTypeChecker();

type Fn = ts.FunctionLikeDeclaration & { body: ts.ConciseBody };
const at = (n: ts.Node) => {
  const s = n.getSourceFile();
  return `${relative(ROOT, s.fileName)}:${s.getLineAndCharacterOfPosition(n.getStart()).line + 1}`;
};
const target = (s: ts.Symbol | undefined) => (s && s.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(s) : s);

/** The function a declaration holds, or null. */
function functionOf(d: ts.Declaration | undefined): Fn | null {
  if (!d) return null;
  const init = ts.isVariableDeclaration(d) || ts.isPropertyAssignment(d) ? d.initializer : d;
  if (init && ts.isFunctionLike(init) && "body" in init && init.body) return init as Fn;
  if (init && ts.isIdentifier(init) && init !== d) return functionOf(target(checker.getSymbolAtLocation(init))?.valueDeclaration);
  return null;
}

const isDb = (n: ts.Node): boolean =>
  ts.isIdentifier(n) && n.text === "db" && !ts.isPropertyAssignment(n.parent) && target(checker.getSymbolAtLocation(n))?.valueDeclaration?.getSourceFile().fileName === DB_FILE;

/** Every use of `db` reached from `node`, as the path of calls to it. */
function usesOfDb(node: ts.Node, path: string[], seen: Set<string>, found: string[]): string[] {
  const visit = (n: ts.Node): void => {
    if (ts.isTypeNode(n) || ts.isVoidExpression(n)) return;
    if (isDb(n)) found.push([...path, at(n)].join(" > "));
    if (ts.isCallExpression(n)) {
      const name = ts.isPropertyAccessExpression(n.expression) ? n.expression.name : n.expression;
      if (NOT_WAITED_FOR.test(name.getText())) return;
      const fn = functionOf(target(checker.getSymbolAtLocation(name))?.valueDeclaration);
      if (fn) {
        // A default value counts only when the call leaves the argument out.
        const omitted = fn.parameters.filter((p, i) => p.initializer && (i >= n.arguments.length || n.arguments[i].getText() === "undefined"));
        const key = `${at(fn)}:${fn.pos}:${omitted.map((p) => p.pos)}`;
        if (!seen.has(key)) {
          seen.add(key);
          const next = [...path, `${at(n)} ${name.getText()}`];
          for (const p of omitted) usesOfDb(p.initializer!, next, seen, found);
          usesOfDb(fn.body, next, seen, found);
        }
      }
    }
    ts.forEachChild(n, visit);
  };
  visit(node);
  return found;
}

let transactions = 0;
function check(file: ts.SourceFile): string[] {
  const found: string[] = [];
  const visit = (n: ts.Node): void => {
    if (ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression) && n.expression.name.text === "transaction" && n.arguments.length) {
      transactions++;
      const cb = n.arguments[0];
      const fn = ts.isIdentifier(cb) ? functionOf(target(checker.getSymbolAtLocation(cb))?.valueDeclaration) : functionOf(cb as unknown as ts.Declaration);
      if (fn) usesOfDb(fn.body, [at(n)], new Set(), found);
    }
    ts.forEachChild(n, visit);
  };
  visit(file);
  return found;
}

// The check itself: the sample's four « no » are found, its « yes » are not.
{
  const found = check(program.getSourceFile(FIXTURE)!);
  const no = program.getSourceFile(FIXTURE)!.text.split("\n").flatMap((l, i) => (l.includes("// no") ? [i + 1] : []));
  assert.deepEqual([...new Set(found.map((f) => Number(/sample\.ts:(\d+)/.exec(f)![1])))], no, found.join("\n"));
  assert.equal(no.length, 4);
}

transactions = 0;
const found = program.getSourceFiles().filter((f) => inScope(f.fileName)).flatMap(check);
assert.ok(transactions >= 40, `only ${transactions} transactions seen`);
assert.deepEqual(found, [], `use the transaction's own \`tx\` (or give it to the helper):\n${found.join("\n")}`);
console.log(`ok: ${transactions} transactions, each reads and writes on its own tx`);
