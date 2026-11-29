// T1: the vox tree is reachable only when proxy.ts resolved the request to the
// vox site (SITE5 rewrites a vox-host /<locale>/... to /vox-site/<locale>/...).
// A direct /vox-site/... request carries no such header (the proxy deletes an
// incoming one) → 404, so the tree is inert before SITE5 exists, and after it
// the proxy's own /vox-site 404 still holds.
import { notFound } from "next/navigation";

import { isVoxLocale, type VoxLocale } from "@/components/vox/locales";
import { currentSite } from "@/lib/site-from-headers";

export { VOX_LOCALES, isVoxLocale, type VoxLocale } from "@/components/vox/locales";

/** notFound() unless the request is on the vox site and the locale is fr or en. */
export async function requireVox(locale: string): Promise<VoxLocale> {
  if ((await currentSite()) !== "vox") notFound();
  if (!isVoxLocale(locale)) notFound();
  return locale;
}
