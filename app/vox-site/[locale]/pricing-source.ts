// Server side of the vox price source: the catalogue row in force
// (lib/products.ts getCatalogueRow: the stored row, else the defaults), turned
// into the vox view by components/vox/pricing.ts. The vox pages are rendered
// per request (the site is resolved from the request headers), so an admin
// edit shows on the next request. A failed read never shows a default amount:
// it returns null and the page shows its placeholder.
import { voxPricing, type VoxPricing } from "@/components/vox/pricing";
import { productOrdersMode } from "@/lib/product-orders-switch";
import { getCatalogueRow, type CatalogueDeps } from "@/lib/products";

/**
 * Whether the public pages may state the per-minute overage charge: only when
 * the server's product-orders decision (lib/product-orders-switch.ts) is "on"
 * for everyone, since overage is only invoiced as a line of a product order.
 * A public page has no account, so "admin" counts as off. Only the boolean
 * reaches the page.
 */
export function voxOrdersOn(env: Record<string, string | undefined> = process.env): boolean {
  return productOrdersMode(env) === "on";
}

export async function loadVoxPricing(deps?: CatalogueDeps): Promise<VoxPricing | null> {
  try {
    return voxPricing(await (deps ? getCatalogueRow(deps) : getCatalogueRow()));
  } catch {
    return null;
  }
}
