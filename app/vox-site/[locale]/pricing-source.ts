// Server side of the vox price source: the catalogue row in force
// (lib/products.ts getCatalogueRow: the stored row, else the defaults), turned
// into the vox view by components/vox/pricing.ts. The vox pages are rendered
// per request (the site is resolved from the request headers), so an admin
// edit shows on the next request. A failed read never shows a default amount:
// it returns null and the page shows its placeholder.
import { voxPricing, type VoxPricing } from "@/components/vox/pricing";
import { PAID_EXTRA_NUMBER_BUILT } from "@/lib/connectors/paid-extra-number";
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

/**
 * Can a customer really order an extra agent WITH its number? Orders open to
 * everyone AND the paid extra number built (numbers.ts refuses it until then).
 * The ONE condition of the « Bientôt » tag on the extra agent's price and of
 * the pricing page's description. `built` is injectable for tests.
 */
export function extraAgentOrderable(env: Record<string, string | undefined> = process.env, built: boolean = PAID_EXTRA_NUMBER_BUILT): boolean {
  return voxOrdersOn(env) && built;
}

/** The pricing page's description key: a description cannot carry a tag, so until an extra agent can be ordered it names none. */
export function pricingDescriptionKey(orderable: boolean = extraAgentOrderable()) {
  return orderable ? ("pages.pricing.description" as const) : ("pages.pricing.descriptionClosed" as const);
}

export async function loadVoxPricing(deps?: CatalogueDeps): Promise<VoxPricing | null> {
  try {
    return voxPricing(await (deps ? getCatalogueRow(deps) : getCatalogueRow()));
  } catch {
    return null;
  }
}
