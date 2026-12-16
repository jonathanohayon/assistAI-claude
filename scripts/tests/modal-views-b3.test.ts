// THE LAST EIGHT MODALS ARE useModalDialog MODALS (VP 15/12, series b3).
//
// For each view migrated in b3: the hook is called with the view's own refs
// (the dialog, its close path, the control focus goes to on open), the dialog
// element carries that ref, the initial-focus control carries its ref, and
// NONE of the view's own modal keyboard / focus code is left beside the hook
// (no Escape / Tab keydown, no hand-moved focus, no autoFocus): one trap only,
// the shared one (lib/use-modal-dialog.ts; suite 94 proves it in a browser).
// Each check has a mutant (the old own-Escape code put back → red) and a
// presence control (the sensor sees the old code in the pre-b3 shape).
// No DB. Run with:  npx tsx scripts/tests/modal-views-b3.test.ts
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";

const ROOT = path.resolve(__dirname, "..", "..");
const read = (f: string) => readFileSync(path.join(ROOT, f), "utf8");

/** Comments blanked out (as the modal-dialog guard does): block comments and whole-line // comments. */
const blankComments = (src: string) =>
  src.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, " ")).replace(/^[ \t]*\/\/.*$/gm, (m) => m.replace(/[^\n]/g, " "));

type View = {
  file: string;
  /** The exact hook call. */
  call: string;
  /** The dialog element's ref attribute (on the role="dialog" / "alertdialog" element). */
  dialogRef: string;
  /** Where focus goes on open: the element that carries this ref. */
  focusRef: RegExp;
  /** Only this slice of the file is the dialog (a file with other keyboard code, e.g. a menu). */
  scope?: (src: string) => string;
};

/** The function body that starts at `export function name(` (up to the next top-level `export`). */
const fnSlice = (name: string) => (src: string) => {
  const a = src.indexOf(`export function ${name}(`);
  assert.ok(a >= 0, `${name} is in the file`);
  const b = src.indexOf("\nexport ", a + 1);
  return src.slice(a, b < 0 ? undefined : b);
};

const VIEWS: View[] = [
  {
    file: "app/[locale]/dashboard/campaigns/campaign-analytics.tsx",
    call: "useModalDialog(mounted, dialogRef, onClose, closeRef);",
    dialogRef: "ref={dialogRef}",
    focusRef: /ref=\{closeRef\}\s+type="button"\s+onClick=\{onClose\}\s+aria-label=\{t\("close"\)\}/,
  },
  {
    file: "app/[locale]/dashboard/campaigns/upsell-modal.tsx",
    call: "useModalDialog(open, dialogRef, onClose, closeRef);",
    dialogRef: "ref={dialogRef}",
    focusRef: /ref=\{closeRef\}\s+type="button"\s+onClick=\{onClose\}/,
  },
  {
    file: "app/[locale]/dashboard/config/centres-section.tsx",
    call: "useModalDialog(true, panelRef, onClose, firstInputRef);",
    dialogRef: "ref={panelRef}",
    focusRef: /ref=\{firstInputRef\}/,
  },
  {
    file: "app/[locale]/dashboard/config/service-edit-modal.tsx",
    call: "useModalDialog(true, dialogRef, onClose, firstInputRef);",
    dialogRef: "ref={dialogRef}",
    focusRef: /ref=\{firstInputRef\}/,
  },
  {
    file: "app/admin/users/[userId]/CompanySheetResetControl.tsx",
    call: "useModalDialog(confirming !== null, dialogRef, cancel, cancelRef);",
    dialogRef: "ref={dialogRef}",
    focusRef: /ref=\{cancelRef\}\s+type="button"\s+onClick=\{cancel\}/,
  },
  {
    file: "app/admin/users/[userId]/PersonaResetControl.tsx",
    call: "useModalDialog(confirming !== null, dialogRef, cancel, cancelRef);",
    dialogRef: "ref={dialogRef}",
    focusRef: /ref=\{cancelRef\}\s+type="button"\s+onClick=\{cancel\}/,
  },
  {
    file: "components/connectors/ConnectorsList.tsx",
    call: "useModalDialog(true, dialogRef, onCancel, cancelRef);",
    dialogRef: "ref={dialogRef}",
    focusRef: /ref=\{cancelRef\}[^>]*onClick=\{onCancel\}/,
    scope: fnSlice("DeleteConnectorDialog"),
  },
];

/** The view's own modal keyboard / focus code, if any is left (empty = none). */
export function ownModalCode(src: string): string[] {
  const s = blankComments(src);
  const found: string[] = [];
  if (/["']Escape["']/.test(s)) found.push("an own Escape check");
  if (/["']Tab["']/.test(s)) found.push("an own Tab check");
  if (/addEventListener\(\s*["']keydown["']/.test(s)) found.push("an own keydown listener");
  if (/\bonKeyDown\s*=/.test(s)) found.push("an onKeyDown handler");
  if (/\.focus\(\)/.test(s)) found.push("focus moved by hand");
  if (/\bautoFocus\b/.test(s)) found.push("an autoFocus");
  return found;
}

for (const v of VIEWS) {
  const full = read(v.file);
  const src = (v.scope ?? ((x: string) => x))(full);
  const name = path.basename(v.file);
  assert.ok(src.includes(v.call), `${name}: calls ${v.call}`);
  assert.match(full, /import \{ useModalDialog \} from "@\/lib\/use-modal-dialog";/, `${name}: imports the shared hook`);
  // The dialog element carries the hook's ref, right on its role="dialog" / "alertdialog" element.
  const dlg = new RegExp(`${v.dialogRef.replace(/[{}]/g, "\\$&")}\\s+role="(alert)?dialog"`);
  assert.match(src, dlg, `${name}: the dialog element carries ${v.dialogRef}`);
  // Focus on open goes to the view's chosen control, and the dialog can hold focus itself (tabIndex -1).
  assert.match(src, v.focusRef, `${name}: the initial-focus control carries its ref`);
  assert.match(src, /role="(alert)?dialog"[\s\S]{0,200}tabIndex=\{-1\}/, `${name}: the dialog takes tabIndex -1 (the hook's fallback focus)`);
  assert.deepEqual(ownModalCode(src), [], `${name}: no own modal keyboard / focus code left beside the hook`);
  console.log(`ok: ${name}: ${v.call} — dialog ${v.dialogRef}, no own Escape / Tab / focus code`);
}

// The centres drawer and the service modal still select their first field's text (not focus code: the hook focuses it).
for (const f of ["app/[locale]/dashboard/config/centres-section.tsx", "app/[locale]/dashboard/config/service-edit-modal.tsx"]) {
  assert.match(read(f), /firstInputRef\.current\?\.select\(\);/, `${path.basename(f)}: the first field's text is still selected on open`);
}
// The admin confirmations: Escape waits while a request runs (as « Annuler », disabled then).
for (const f of ["app/admin/users/[userId]/CompanySheetResetControl.tsx", "app/admin/users/[userId]/PersonaResetControl.tsx"]) {
  assert.match(read(f), /const cancel = useCallback\(\(\) => \{\s+if \(!busy\) setConfirming\(null\);\s+\}, \[busy\]\);/, `${path.basename(f)}: Escape does not close while busy`);
}
// The connector card menu's Delete focuses « … » first: the dialog's trigger, where focus returns on close.
assert.match(read("components/connectors/ConnectorsList.tsx"), /close\(true\);\s+onDelete\(\);/, "the card menu's Delete puts focus on « … » before the dialog opens");
console.log("ok: kept behaviour: first-field select, admin Escape waits while busy, connector dialog trigger = « … »");

// The campaigns workspace's « modal » variant had no caller: deleted (b3), not hooked. The page
// variant is what is left: inline, no portal, no backdrop, no aria-modal, no variant prop; and no
// caller passes one.
{
  const ws = blankComments(read("app/[locale]/dashboard/campaigns/campaigns-workspace.tsx"));
  for (const [what, re] of [
    ["a variant prop", /\bvariant\b/],
    ["isPage", /\bisPage\b/],
    ["a portal", /createPortal/],
    ["aria-modal", /aria-modal/],
    ["the hook", /useModalDialog/],
    ["the modal's backdrop", /backdrop-blur/],
  ] as const) assert.doesNotMatch(ws, re, `campaigns-workspace: no ${what} left`);
  assert.match(ws, /<div className="mx-auto w-full max-w-5xl px-4 pb-12 pt-5 sm:px-6">\s*\{dialog\}\s*\{analytics\}\s*<\/div>/, "campaigns-workspace: the page variant's inline render");
  for (const f of ["app/[locale]/dashboard/campaigns/outbound-home.tsx", "components/preview/SalesPreview.tsx"]) {
    const src = read(f);
    assert.match(src, /<CampaignsWorkspace\b/, `presence: ${path.basename(f)} renders the workspace`);
    assert.doesNotMatch(src, /<CampaignsWorkspace\b[^>]*\bvariant=/, `${path.basename(f)}: passes no variant`);
  }
  console.log("ok: campaigns-workspace: the dead « modal » variant is gone (no variant / portal / aria-modal / hook / backdrop); its two callers pass no variant");
}

// ── Sensor presence + mutants ────────────────────────────────────────────────
// Presence: the sensor sees each kind of own modal code, in the pre-b3 shapes.
const preB3 = {
  "service-edit-modal (own Escape listener + focus)": `useEffect(() => { firstInputRef.current?.focus(); }, []);
useEffect(() => { const handler = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); }; document.addEventListener("keydown", handler); }, [onClose]);`,
  "ConnectorsList (onKeyDown Escape + autoFocus)": `<div role="alertdialog" onKeyDown={(e) => { if (e.key === "Escape") onCancel(); }}><button autoFocus /></div>`,
  "an own Tab trap": `if (e.key !== "Tab") return;`,
};
for (const [what, src] of Object.entries(preB3)) {
  assert.ok(ownModalCode(src).length > 0, `presence: the sensor must see ${what}`);
}
// A commented-out handler is not code.
assert.deepEqual(ownModalCode(`// if (e.key === "Escape") onClose();\n/* el.focus() */`), [], "comments are not own code");
console.log("ok: presence: the sensor sees own Escape / Tab / keydown / focus / autoFocus code; comments do not count");

// Mutants: putting own code back into a migrated view → red.
const upsell = read("app/[locale]/dashboard/campaigns/upsell-modal.tsx");
const mutated = upsell.replace(
  "useModalDialog(open, dialogRef, onClose, closeRef);",
  `useModalDialog(open, dialogRef, onClose, closeRef);\n  useEffect(() => { const k = (e: KeyboardEvent) => e.key === "Escape" && onClose(); document.addEventListener("keydown", k); }, [onClose]);`,
);
assert.notEqual(mutated, upsell, "the mutant applies");
assert.ok(ownModalCode(mutated).length > 0, "mutant red: an own Escape listener back in the upsell modal");
const connectors = fnSlice("DeleteConnectorDialog")(read("components/connectors/ConnectorsList.tsx"));
assert.ok(ownModalCode(connectors.replace("onClick={onCancel}>", "onClick={onCancel} autoFocus>")).length > 0, "mutant red: autoFocus back on the connector dialog's Cancel");
// The connector menu's own keys (a menu, not a dialog) stay out of the dialog's scope.
assert.ok(ownModalCode(read("components/connectors/ConnectorsList.tsx")).length > 0, "control: the whole ConnectorsList file has menu keys: the scope matters");
console.log("ok: mutants red: own Escape back, autoFocus back; control: the card menu's keys are out of the dialog's scope");

console.log("modal-views-b3: ok");
