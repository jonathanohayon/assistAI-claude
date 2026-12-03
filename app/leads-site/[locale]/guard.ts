// H: the leads tree is reachable only when proxy.ts resolved the request to
// the leads site (it sets x-tamara-site after deleting any incoming one).
//
// ROUTING TODAY: the proxy has NO rewrite of the leads host to /leads-site
// (vox has SITE5's /<locale>/... → /vox-site/<locale>/...), and no 404 on a
// direct /leads-site path (vox has VOX_TREE). The leads host is closed
// anyway (SITE10: 404 on every page until SITES_LIVE names leads). So this
// tree is inert: off the leads site → 404 here; on the leads host → the
// proxy's own 404 first.
import { notFound } from "next/navigation";

import { isLeadsLocale, type LeadsLocale } from "@/components/leads/locales";
import { currentSite } from "@/lib/site-from-headers";

export { LEADS_LOCALES, isLeadsLocale, type LeadsLocale } from "@/components/leads/locales";

/** notFound() unless the request is on the leads site and the locale is fr, he or en. */
export async function requireLeads(locale: string): Promise<LeadsLocale> {
  if ((await currentSite()) !== "leads") notFound();
  if (!isLeadsLocale(locale)) notFound();
  return locale;
}
