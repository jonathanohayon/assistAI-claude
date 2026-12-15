// EVERY MODAL DIALOG TRAPS THE KEYBOARD (VP 15/12, series b1 / b2 / b3).
//
// Across every .ts / .tsx under app/ + components/, an element that claims to
// be modal (aria-modal true, in any spelling: `aria-modal="true"`,
// `aria-modal={true}`, `aria-modal={"true"}`, a conditional such as
// `aria-modal={isPage ? undefined : "true"}`, an `"aria-modal": true` prop
// object) sits in a file that CALLS useModalDialog (lib/use-modal-dialog.ts:
// Escape, focus in / back, Tab trapped, the page behind inert), or is in the
// ALLOW-LIST below. A native <dialog> is fine only opened with showModal()
// (components/vox/Dialog.tsx): the browser then traps and inerts by itself.
//
// The allow-list can only SHRINK:
//   - its length is pinned (ALLOW_COUNT): a new entry → red;
//   - a stale entry (the file now calls the hook, or no longer has a modal
//     claim) → red: remove it.
// Comments are blanked first (a commented-out attribute is not one).
// No DB. Run with:  npx tsx scripts/tests/modal-dialog-guard.test.ts
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

const ROOT = path.resolve(__dirname, "..", "..");

type AllowEntry = { file: string; claims: number; batch: "b3"; note: string };

/** NOT YET MIGRATED: each « à migrer » in the named PR of the series. */
export const MODAL_ALLOW_LIST: readonly AllowEntry[] = [
  { file: "app/[locale]/dashboard/campaigns/campaign-analytics.tsx", claims: 1, batch: "b3", note: "à migrer" },
  { file: "app/[locale]/dashboard/campaigns/campaigns-workspace.tsx", claims: 1, batch: "b3", note: "à migrer (its conditional aria-modal: modal only when not a page)" },
  { file: "app/[locale]/dashboard/campaigns/upsell-modal.tsx", claims: 1, batch: "b3", note: "à migrer" },
  { file: "app/[locale]/dashboard/config/centres-section.tsx", claims: 1, batch: "b3", note: "à migrer" },
  { file: "app/[locale]/dashboard/config/service-edit-modal.tsx", claims: 1, batch: "b3", note: "à migrer" },
  { file: "app/admin/users/[userId]/CompanySheetResetControl.tsx", claims: 1, batch: "b3", note: "à migrer" },
  { file: "app/admin/users/[userId]/PersonaResetControl.tsx", claims: 1, batch: "b3", note: "à migrer" },
  { file: "components/connectors/ConnectorsList.tsx", claims: 1, batch: "b3", note: "à migrer (the delete confirmation)" },
];
/** Pinned: the list can only shrink. Lower it when an entry is migrated; never raise it. */
const ALLOW_COUNT = 8;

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

/** Whether `src` CALLS useModalDialog (an import alone does not count). */
export const callsModalHook = (src: string) => /\buseModalDialog\s*\(/.test(blankComments(src));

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
    if (claims === 0 || callsModalHook(src)) continue;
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
    if (!/à migrer/.test(a.note) || !a.batch) problems.push(`allow-list: ${a.file} must say « à migrer » and its PR (b3)`);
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
assert.ok(claimed.length >= 12, `the scan must see today's modal dialogs (saw ${claimed.length}: ${claimed.join(", ")})`);
assert.ok(claimed.includes("app/[locale]/dashboard/campaigns/campaigns-workspace.tsx"), "the conditional `aria-modal={isPage ? undefined : \"true\"}` is seen");
assert.ok(!claimed.includes("components/marketing/Nav.tsx"), "`aria-modal=\"false\"` is not a modal claim");
const native = TREE.filter((f) => rendersNativeDialog(f.src)).map((f) => f.file);
assert.ok(native.includes("components/vox/Dialog.tsx"), "the vox native <dialog> is seen");
console.log(`ok: sensor: ${claimed.length} files claim aria-modal true; native <dialog>: ${native.join(", ")}`);

assert.deepEqual(modalDialogProblems(TREE, MODAL_ALLOW_LIST), [], "every modal uses useModalDialog, a showModal() <dialog>, or the allow-list");
assert.equal(MODAL_ALLOW_LIST.length, ALLOW_COUNT, `the allow-list is pinned at ${ALLOW_COUNT} entries: a new modal uses useModalDialog, never a new entry`);
assert.equal(new Set(MODAL_ALLOW_LIST.map((a) => a.file)).size, MODAL_ALLOW_LIST.length, "no duplicate entry");
const migrated = ["app/[locale]/login/already-registered-modal.tsx", "app/[locale]/dashboard/billing/client.tsx", "app/[locale]/dashboard/website-scan-wizard.tsx", "components/dashboard/DashboardSidebar.tsx"];
for (const f of migrated) assert.ok(callsModalHook(read(f)) && modalClaims(read(f)) === 1, `${f} is a modal that uses useModalDialog`);
console.log(`ok: the tree: ${migrated.length} modals use the hook, vox's <dialog> opens with showModal(), ${MODAL_ALLOW_LIST.length} à migrer (pinned at ${ALLOW_COUNT})`);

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
const signIn = read("app/[locale]/login/already-registered-modal.tsx");
red("useModalDialog removed from the sign-in modal", replaceFile("app/[locale]/login/already-registered-modal.tsx", signIn.replace(/useModalDialog\(open, dialogRef, close, okRef\);/, "")), MODAL_ALLOW_LIST, /already-registered-modal\.tsx/);
red("the sign-in modal's call commented out", replaceFile("app/[locale]/login/already-registered-modal.tsx", signIn.replace(/useModalDialog\(open/, "// useModalDialog(open")));
const billing = read("app/[locale]/dashboard/billing/client.tsx");
red("useModalDialog removed from the billing dialog", replaceFile("app/[locale]/dashboard/billing/client.tsx", billing.replace(/useModalDialog\(true, dialogRef, onClose, closeRef\);/, "")));
const upsell = "app/[locale]/dashboard/campaigns/upsell-modal.tsx";
red("a stale entry (the file now calls the hook)", replaceFile(upsell, `${read(upsell)}\nuseModalDialog(open, ref, close);`), MODAL_ALLOW_LIST, /upsell-modal\.tsx now uses useModalDialog/);
red("a stale entry (the file has no modal any more)", replaceFile(upsell, read(upsell).replace(/aria-modal="true"/g, "")), MODAL_ALLOW_LIST, /no aria-modal dialog any more/);
red("a second modal in an allow-listed file", replaceFile(upsell, `${read(upsell)}\nconst Second = () => <div aria-modal="true" />;`), MODAL_ALLOW_LIST, /2 aria-modal claims/);
red("a native <dialog> opened with show()", replaceFile("components/vox/Dialog.tsx", read("components/vox/Dialog.tsx").replace(/\.showModal\(\)/g, ".show()")), MODAL_ALLOW_LIST, /showModal/);
red("an entry without « à migrer »", TREE, MODAL_ALLOW_LIST.map((a, i) => (i === 0 ? { ...a, note: "later" } : a)));
// The pinned count: a 9th entry, even for a real unmigrated modal, is red.
const planted = { file: "app/planted/new-modal.tsx", src: `export const M = () => <div role="dialog" aria-modal="true" />;` };
red("a 9th allow-list entry (the planted modal allow-listed)", [...TREE, planted], [...MODAL_ALLOW_LIST, { file: planted.file, claims: 1, batch: "b3", note: "à migrer" }], /pinned at 8/);
// The mobile menu (b2) may not grow back: its hook call removed → red, and re-listing it → red (count).
const sidebar = read("components/dashboard/DashboardSidebar.tsx");
red("useModalDialog removed from the dashboard mobile menu", replaceFile("components/dashboard/DashboardSidebar.tsx", sidebar.replace(/useModalDialog\(open, panelRef, close, closeRef\);/, "")), MODAL_ALLOW_LIST, /DashboardSidebar\.tsx: 1 aria-modal/);
red("the mobile menu re-listed in the allow-list", TREE, [...MODAL_ALLOW_LIST, { file: "components/dashboard/DashboardSidebar.tsx", claims: 1, batch: "b3", note: "à migrer" }], /pinned at 8/);
// And a clean planted modal WITH the hook is green.
assert.deepEqual(modalDialogProblems([...TREE, { file: "app/planted/ok.tsx", src: `useModalDialog(open, ref, close);\nexport const M = () => <div role="dialog" aria-modal="true" />;` }], MODAL_ALLOW_LIST), [], "a new modal that calls the hook is green");
console.log("ok: control: a new modal that calls the hook is green");

console.log("modal-dialog-guard: ok");
