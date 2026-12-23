// EVERY MODAL DIALOG TRAPS THE KEYBOARD (VP 15/12, series b1 / b2 / b3).
//
// Across every .ts / .tsx under app/ + components/, an element that claims to
// be modal (aria-modal true, in any spelling: `aria-modal="true"`,
// `aria-modal={true}`, `aria-modal={"true"}`, a conditional such as
// `aria-modal={isPage ? undefined : "true"}`, an `"aria-modal": true` prop
// object) sits in a file that CALLS useModalDialog (lib/use-modal-dialog.ts:
// Escape, focus in / back, Tab trapped, the page behind inert) at least once
// per modal claim. A native <dialog> is fine only opened with showModal()
// (components/vox/Dialog.tsx): the browser then traps and inerts by itself.
//
// Since b3 the allow-list is EMPTY and pinned at 0: no modal outside the
// hook, ever (a new entry → red; a modal with its own keydown trap and no
// hook → red).
// Comments are blanked first (a commented-out attribute or call is not one).
// No DB. Run with:  npx tsx scripts/tests/modal-dialog-guard.test.ts
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

const ROOT = path.resolve(__dirname, "..", "..");

type AllowEntry = { file: string; claims: number; batch: "b3"; note: string };

/** NOT YET MIGRATED: empty since b3 (every modal uses the hook). It may never grow again. */
export const MODAL_ALLOW_LIST: readonly AllowEntry[] = [];
/** Pinned at 0: a modal uses useModalDialog, never an entry here. */
const ALLOW_COUNT = 0;

// ── Source scanning ──────────────────────────────────────────────────────────

/** Comments blanked out (same length, newlines kept): block comments (incl. JSX {/* … *\/}) and whole-line // comments. */
export function blankComments(src: string): string {
  const blank = (s: string) => s.replace(/[^\n]/g, " ");
  return src.replace(/\/\*[\s\S]*?\*\//g, blank).replace(/^[ \t]*\/\/.*$/gm, blank);
}

/** The JSX attribute value starting at i: a quoted string, or a {…} expression (braces balanced). */
function attrValue(src: string, i: number): string {
  const c = src[i];
  if (c === '"' || c === "'") return src.slice(i, src.indexOf(c, i + 1) + 1);
  if (c !== "{") return "";
  let depth = 0;
  for (let k = i; k < src.length; k++) {
    if (src[k] === "{") depth++;
    else if (src[k] === "}" && --depth === 0) return src.slice(i, k + 1);
  }
  return src.slice(i);
}

/** Whether an aria-modal value can be true: "true", {true}, {"true"}, or an expression with a true branch. */
const canBeTrue = (value: string) => /^["']true["']$/.test(value) || (value.startsWith("{") && /(["'])true\1|\btrue\b/.test(value));

/** How many elements in `src` claim aria-modal true (any spelling). */
export function modalClaims(src: string): number {
  const s = blankComments(src);
  let n = 0;
  for (const m of s.matchAll(/\baria-modal\s*=\s*/g)) {
    if (canBeTrue(attrValue(s, m.index + m[0].length))) n++;
  }
  // A props object: { "aria-modal": true } / { "aria-modal": "true" }.
  n += [...s.matchAll(/["']aria-modal["']\s*:\s*(?:true\b|["']true["'])/g)].length;
  return n;
}

/** How many times `src` CALLS useModalDialog (an import alone does not count). */
export const modalHookCalls = (src: string) => [...blankComments(src).matchAll(/\buseModalDialog\s*\(/g)].length;
/** Whether `src` CALLS useModalDialog. */
export const callsModalHook = (src: string) => modalHookCalls(src) > 0;

/** Whether `src` renders a native <dialog>, and whether it opens it with showModal(). */
const rendersNativeDialog = (src: string) => /<dialog\b/.test(blankComments(src));
const opensWithShowModal = (src: string) => /\.showModal\(\)/.test(blankComments(src));

export type SourceFile = { file: string; src: string };

/** The guard's problems for these files against this allow-list (empty = fine). */
export function modalDialogProblems(files: readonly SourceFile[], allow: readonly AllowEntry[]): string[] {
  const problems: string[] = [];
  const byFile = new Map(files.map((f) => [f.file, f.src]));
  for (const { file, src } of files) {
    const claims = modalClaims(src);
    if (rendersNativeDialog(src) && !opensWithShowModal(src)) {
      problems.push(`${file}: a native <dialog> not opened with showModal() (show() is NOT modal: no trap, no inert page)`);
    }
    if (claims === 0) continue;
    const calls = modalHookCalls(src);
    if (calls > 0) {
      if (claims > calls) problems.push(`${file}: ${claims} aria-modal dialogs, ${calls} useModalDialog call(s): every modal needs its own`);
      continue;
    }
    const entry = allow.find((a) => a.file === file);
    if (!entry) problems.push(`${file}: ${claims} aria-modal dialog(s) without useModalDialog (lib/use-modal-dialog.ts): Escape, focus in / back, Tab trapped, the page behind inert`);
    else if (claims > entry.claims) problems.push(`${file}: ${claims} aria-modal claims, the allow-list holds ${entry.claims}: a new modal must use useModalDialog`);
  }
  if (allow.length !== ALLOW_COUNT) problems.push(`allow-list: ${allow.length} entries, pinned at ${ALLOW_COUNT}: a new modal uses useModalDialog, never a new entry`);
  for (const a of allow) {
    const src = byFile.get(a.file);
    if (src === undefined) problems.push(`allow-list: ${a.file} no longer exists: remove the entry`);
    else if (callsModalHook(src)) problems.push(`allow-list: ${a.file} now uses useModalDialog: remove the entry (and lower ALLOW_COUNT)`);
    else if (modalClaims(src) === 0) problems.push(`allow-list: ${a.file} has no aria-modal dialog any more: remove the entry (and lower ALLOW_COUNT)`);
    else if (modalClaims(src) < a.claims) problems.push(`allow-list: ${a.file} holds ${a.claims} claims, the file ${modalClaims(src)}: lower the entry`);
    if (!/à migrer/.test(a.note) || !a.batch) problems.push(`allow-list: ${a.file} must say « à migrer » and its PR`);
  }
  return problems;
}

function sourcesUnder(dir: string): SourceFile[] {
  const out: SourceFile[] = [];
  const walk = (rel: string) => {
    for (const e of readdirSync(path.join(ROOT, rel), { withFileTypes: true })) {
      const r = `${rel}/${e.name}`;
      if (e.isDirectory()) {
        if (e.name !== "node_modules") walk(r);
      } else if (/\.(ts|tsx)$/.test(e.name) && !/\.test\.tsx?$/.test(e.name)) {
        out.push({ file: r, src: readFileSync(path.join(ROOT, r), "utf8") });
      }
    }
  };
  walk(dir);
  return out;
}

// ── The tree ─────────────────────────────────────────────────────────────────
const TREE = [...sourcesUnder("app"), ...sourcesUnder("components")];
const read = (file: string) => {
  const f = TREE.find((t) => t.file === file);
  assert.ok(f, `${file} is in the scanned tree`);
  return f.src;
};

// Sensor presence: the scan sees today's modals, in every spelling.
const claimed = TREE.filter((f) => modalClaims(f.src) > 0).map((f) => f.file);
assert.ok(claimed.length >= 11, `the scan must see today's modal dialogs (saw ${claimed.length}: ${claimed.join(", ")})`);
assert.equal(modalClaims(`<div role="dialog" aria-modal={isPage ? undefined : "true"} />`), 1, "a conditional `aria-modal={isPage ? undefined : \"true\"}` is seen");
// b3: the campaigns workspace's dead "modal" variant is deleted: the page variant is no modal at all.
assert.equal(modalClaims(read("app/[locale]/dashboard/campaigns/campaigns-workspace.tsx")), 0, "the campaigns workspace claims no modal (its dead « modal » variant is gone)");
assert.ok(!claimed.includes("components/marketing/Nav.tsx"), "`aria-modal=\"false\"` is not a modal claim");
const native = TREE.filter((f) => rendersNativeDialog(f.src)).map((f) => f.file);
assert.ok(native.includes("components/vox/Dialog.tsx"), "the vox native <dialog> is seen");
console.log(`ok: sensor: ${claimed.length} files claim aria-modal true; native <dialog>: ${native.join(", ")}`);

assert.deepEqual(modalDialogProblems(TREE, MODAL_ALLOW_LIST), [], "every modal uses useModalDialog or a showModal() <dialog>");
assert.equal(MODAL_ALLOW_LIST.length, 0, "the allow-list is empty: no modal outside the hook");
assert.equal(ALLOW_COUNT, 0, "the allow-list is pinned at 0");
// b1 + b2 + b3: every modal of the tree, one hook call each.
export const MIGRATED = [
  "app/[locale]/login/already-registered-modal.tsx",
  "app/[locale]/dashboard/billing/client.tsx",
  "app/[locale]/dashboard/website-scan-wizard.tsx",
  "components/dashboard/DashboardSidebar.tsx",
  "app/[locale]/dashboard/campaigns/campaign-analytics.tsx",
  "app/[locale]/dashboard/campaigns/upsell-modal.tsx",
  "app/[locale]/dashboard/config/centres-section.tsx",
  "app/[locale]/dashboard/config/service-edit-modal.tsx",
  "app/admin/users/[userId]/CompanySheetResetControl.tsx",
  "app/admin/users/[userId]/PersonaResetControl.tsx",
  "components/connectors/ConnectorsList.tsx",
  // #723 (admin fresh trial): built on the hook from the start.
  "app/admin/users/[userId]/FreshTrialControl.tsx",
  // The demo agent page's confirmations: built on the hook from the start.
  "app/admin/demo-agent/DemoAgentForm.tsx",
];
for (const f of MIGRATED) assert.ok(modalHookCalls(read(f)) === 1 && modalClaims(read(f)) === 1, `${f} is a modal that uses useModalDialog`);
assert.deepEqual([...claimed].sort(), [...MIGRATED].sort(), "the modals of the tree are exactly the migrated ones (a new one joins this list with its hook)");
console.log(`ok: the tree: ${MIGRATED.length} modals use the hook, vox's <dialog> opens with showModal(), the allow-list is empty (pinned at 0)`);

// ── Mutants: each must turn the guard red ────────────────────────────────────
const red = (what: string, files: SourceFile[], allow: readonly AllowEntry[] = MODAL_ALLOW_LIST, expect?: RegExp) => {
  const p = modalDialogProblems(files, allow);
  assert.ok(p.length > 0, `mutant « ${what} » must be red`);
  if (expect) assert.match(p.join("\n"), expect, `mutant « ${what} »: the right problem`);
  console.log(`ok: mutant red: ${what}`);
};
const replaceFile = (file: string, src: string) => TREE.map((f) => (f.file === file ? { file, src } : f));

for (const spelling of [`aria-modal="true"`, `aria-modal={true}`, `aria-modal={"true"}`, `aria-modal={isPage ? undefined : "true"}`, `aria-modal={open && true}`]) {
  red(`a new view with ${spelling} and no hook`, [...TREE, { file: "app/planted/new-modal.tsx", src: `export const M = () => <div role="dialog" ${spelling}><button>x</button></div>;` }], MODAL_ALLOW_LIST, /new-modal\.tsx: 1 aria-modal/);
}
red("a new view with a props object { \"aria-modal\": true }", [...TREE, { file: "app/planted/spread.tsx", src: `const p = { role: "dialog", "aria-modal": true };` }]);
// A planted modal with its OWN trap (Escape + Tab keydown, focus moved by hand) and no hook: red.
const ownTrap = `"use client";
import { useEffect, useRef } from "react";
export function OwnTrap({ onClose }: { onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    ref.current?.querySelector("button")?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
      if (e.key === "Tab") e.preventDefault();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);
  return <div ref={ref} role="dialog" aria-modal="true"><button onClick={onClose}>x</button></div>;
}`;
red("a planted modal with its own keydown trap and no hook", [...TREE, { file: "components/planted/own-trap.tsx", src: ownTrap }], MODAL_ALLOW_LIST, /own-trap\.tsx: 1 aria-modal dialog\(s\) without useModalDialog/);
red("the own-trap modal allow-listed (any entry: pinned at 0)", [...TREE, { file: "components/planted/own-trap.tsx", src: ownTrap }], [{ file: "components/planted/own-trap.tsx", claims: 1, batch: "b3", note: "à migrer" }], /pinned at 0/);
// Each migrated view: its hook call removed → red; commented out → red.
for (const f of MIGRATED) {
  const src = read(f);
  const stripped = src.replace(/useModalDialog\([^;]*\);/, "");
  assert.notEqual(stripped, src, `${f}: the mutant must remove the call`);
  red(`useModalDialog removed from ${path.basename(f)}`, replaceFile(f, stripped), MODAL_ALLOW_LIST, new RegExp(`${path.basename(f).replace(/[.[\]]/g, "\\$&")}: 1 aria-modal dialog\\(s\\) without useModalDialog`));
}
const signIn = read("app/[locale]/login/already-registered-modal.tsx");
red("the sign-in modal's call commented out", replaceFile("app/[locale]/login/already-registered-modal.tsx", signIn.replace(/useModalDialog\(open/, "// useModalDialog(open")));
// One hook call, two modals in the file: red.
const upsell = "app/[locale]/dashboard/campaigns/upsell-modal.tsx";
red("a second modal in a file with one hook call", replaceFile(upsell, `${read(upsell)}\nconst Second = () => <div aria-modal="true" />;`), MODAL_ALLOW_LIST, /2 aria-modal dialogs, 1 useModalDialog call/);
red("a stale entry (the file calls the hook)", TREE, [{ file: upsell, claims: 1, batch: "b3", note: "à migrer" }], /upsell-modal\.tsx now uses useModalDialog/);
red("a native <dialog> opened with show()", replaceFile("components/vox/Dialog.tsx", read("components/vox/Dialog.tsx").replace(/\.showModal\(\)/g, ".show()")), MODAL_ALLOW_LIST, /showModal/);
red("an entry without « à migrer »", TREE, [{ file: upsell, claims: 1, batch: "b3", note: "later" }], /must say « à migrer »/);
// And a clean planted modal WITH the hook is green.
assert.deepEqual(modalDialogProblems([...TREE, { file: "app/planted/ok.tsx", src: `useModalDialog(open, ref, close);\nexport const M = () => <div role="dialog" aria-modal="true" />;` }], MODAL_ALLOW_LIST), [], "a new modal that calls the hook is green");
console.log("ok: control: a new modal that calls the hook is green");

console.log("modal-dialog-guard: ok");
