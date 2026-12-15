// The page BEHIND a modal dialog is out of reach while it is open: neither
// Tab nor a screen reader can get there. `inert` (not aria-hidden) does both:
// an inert subtree is skipped by Tab and by click hit-testing, and it leaves
// the accessibility tree, the way a native <dialog> opened with showModal()
// treats the rest of the page (components/vox/Dialog.tsx).
//
// The modal LAYER is what stays live: the dialog's nearest fixed-position
// ancestor-or-self (the overlay that holds its backdrop: the scan wizard's
// backdrop is a SIBLING of its role="dialog" panel, and an inert backdrop
// would stop the click that closes it). Every sibling of the layer, and of
// each of its ancestors up to <body>, is made inert; on close exactly those
// are restored: a sibling that was inert before stays inert.
//
// Pure (structural types, zero imports): lib/use-modal-dialog.ts applies it
// to the DOM, scripts/tests/modal-inert.test.ts pins it on a fake tree.

export type InertTreeNode = {
  readonly parentElement: InertTreeNode | null;
  readonly children: ArrayLike<unknown>;
};

type Inertable = { inert: boolean };
const canBeInert = (x: unknown): x is Inertable => typeof x === "object" && x !== null && "inert" in x;

/** The dialog's nearest ancestor-or-self that `isLayer` accepts (a fixed overlay), else the dialog itself; never `top` or above. */
export function modalLayer<T extends InertTreeNode>(dialog: T, isLayer: (node: T) => boolean, top: unknown): T {
  for (let n: T | null = dialog; n && n !== top; n = n.parentElement as T | null) {
    if (isLayer(n)) return n;
  }
  return dialog;
}

/** Makes every sibling of `layer` and of its ancestors below `top` inert; returns the exact undo. */
export function inertOutside(layer: InertTreeNode, top: unknown): () => void {
  const marked: Inertable[] = [];
  for (let node: InertTreeNode = layer; node !== top && node.parentElement; node = node.parentElement) {
    for (const sibling of Array.from(node.parentElement.children)) {
      if (sibling === node || !canBeInert(sibling) || sibling.inert) continue;
      sibling.inert = true;
      marked.push(sibling);
    }
  }
  return () => {
    for (const el of marked) el.inert = false;
  };
}

/**
 * Whether `node` sits in an inert subtree (itself or an ancestor): a dialog
 * under a STACKED one (the campaign analytics over the campaigns workspace)
 * is made inert with the rest of the page, and its own keys and focus guard
 * stand down so that only the top dialog traps.
 */
export function insideInert(node: InertTreeNode): boolean {
  for (let n: InertTreeNode | null = node; n; n = n.parentElement) {
    if (canBeInert(n) && n.inert) return true;
  }
  return false;
}
