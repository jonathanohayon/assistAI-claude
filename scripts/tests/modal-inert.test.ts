// The page behind a modal dialog is inert while it is open (lib/modal-inert.ts),
// pinned on a fake tree (no DOM): which nodes become inert, which stay live,
// and the exact undo. The hook's wiring is pinned at the end.
// No DB. Run with:  npx tsx scripts/tests/modal-inert.test.ts
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";

import { inertOutside, modalLayer, type InertTreeNode } from "../../lib/modal-inert";

const ROOT = path.resolve(__dirname, "..", "..");

type Fake = InertTreeNode & { name: string; inert: boolean; fixed: boolean; parentElement: Fake | null; children: Fake[] };
function el(name: string, children: Fake[] = [], opts: { inert?: boolean; fixed?: boolean } = {}): Fake {
  const node: Fake = { name, inert: opts.inert ?? false, fixed: opts.fixed ?? false, parentElement: null, children };
  for (const c of children) c.parentElement = node;
  return node;
}
const inertNames = (root: Fake): string[] => {
  const out: string[] = [];
  const walk = (n: Fake) => {
    if (n.inert) out.push(n.name);
    n.children.forEach(walk);
  };
  walk(root);
  return out.sort();
};

// The scan wizard's shape: a portal under <body>, its backdrop a SIBLING of the dialog panel.
{
  const backdrop = el("backdrop");
  const dialog = el("dialog", [el("x-button")]);
  const overlay = el("overlay", [backdrop, dialog], { fixed: true });
  const app = el("app-root", [el("sidebar"), el("main")]);
  const alreadyInert = el("already-inert", [], { inert: true });
  const body = el("body", [app, el("route-announcer"), alreadyInert, overlay]);
  const html = el("html", [el("head"), body]);

  const layer = modalLayer(dialog, (n) => n.fixed, body);
  assert.equal(layer, overlay, "the layer is the dialog's nearest fixed ancestor (it holds the backdrop)");

  const restore = inertOutside(layer, body);
  assert.deepEqual(inertNames(html), ["already-inert", "app-root", "route-announcer"], "every sibling of the layer under <body> is inert");
  assert.equal(backdrop.inert, false, "the backdrop stays live: its click closes the dialog");
  assert.equal(dialog.inert, false, "the dialog stays live");
  assert.equal(html.children[0].inert, false, "nothing above <body> is touched");

  restore();
  assert.deepEqual(inertNames(html), ["already-inert"], "the undo restores exactly what it set: an element inert before stays inert");
  console.log("ok: a portalled dialog: the page beside its layer inert, the backdrop live, the undo exact");
}

// The sign-in notice's shape: the dialog IS the fixed overlay, inline inside <main>.
{
  const dialog = el("dialog", [el("backdrop"), el("ok")], { fixed: true });
  const card = el("sign-in-card", [el("email"), el("submit")]);
  const main = el("main", [el("mesh"), dialog, card]);
  const app = el("app-root", [el("header"), main, el("footer")]);
  const body = el("body", [app, el("script")]);

  const layer = modalLayer(dialog, (n) => n.fixed, body);
  assert.equal(layer, dialog, "a fixed dialog is its own layer");
  const restore = inertOutside(layer, body);
  assert.deepEqual(inertNames(body), ["footer", "header", "mesh", "script", "sign-in-card"], "the siblings at every level up to <body> are inert");
  assert.equal(main.inert || app.inert, false, "the dialog's own ancestors stay live (inert is inherited)");
  restore();
  assert.deepEqual(inertNames(body), [], "all restored");
  console.log("ok: an inline dialog: siblings at every level inert, its ancestors live, all restored");
}

// No fixed ancestor: the dialog itself is the layer. A node without `inert` (an
// old browser, an SVG) is left alone.
{
  const svg = { parentElement: null, children: [] } as unknown as Fake;
  const dialog = el("dialog");
  const body = el("body", [el("app"), dialog]);
  body.children.push(svg);
  assert.equal(modalLayer(dialog, () => false, body), dialog, "no fixed ancestor: the dialog itself");
  const restore = inertOutside(dialog, body);
  assert.deepEqual(inertNames(body), ["app"]);
  assert.equal("inert" in svg, false, "a node with no inert property is never given one");
  restore();
  console.log("ok: no fixed ancestor → the dialog is the layer; a node without inert is skipped");
}

// The hook applies it, and restores BEFORE focus goes back (an inert element cannot take focus).
{
  const hook = readFileSync(path.join(ROOT, "lib/use-modal-dialog.ts"), "utf8");
  assert.match(hook, /inertOutside\(modalLayer\(dialog, \(n\) => getComputedStyle\(n\)\.position === "fixed", document\.body\), document\.body\)/, "the hook makes the page behind inert on open");
  const restoreAt = hook.indexOf("restoreBackground();");
  const focusBackAt = hook.indexOf("returnTo.focus()");
  assert.ok(restoreAt > 0 && focusBackAt > restoreAt, "the background is restored before focus returns to the trigger");
  console.log("ok: the hook wires it: inert on open, restored before focus returns");
}

console.log("modal-inert: ok");
