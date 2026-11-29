// Server side of the vox price source: the catalogue row in force
// (lib/products.ts getCatalogueRow: the stored row, else the defaults), turned
// into the vox view by components/vox/pricing.ts. The vox pages are rendered
// per request (the site is resolved from the request headers), so an admin
// edit shows on the next request. A failed read never shows a default amount:
// it returns null and the page shows its placeholder.
import { voxPricing, type VoxPricing } from "@/components/vox/pricing";
import { getCatalogueRow, type CatalogueDeps } from "@/lib/products";

export async function loadVoxPricing(deps?: CatalogueDeps): Promise<VoxPricing | null> {
  try {
    return voxPricing(await (deps ? getCatalogueRow(deps) : getCatalogueRow()));
  } catch {
    return null;
  }
}
