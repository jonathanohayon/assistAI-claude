// GET /api/public/support-contact's logic (pure, injectable env): the support
// WhatsApp link for a PRERENDERED page, resolved per request. The landings
// (/, /sales, /connect) are prerendered at build, so a link built there is
// frozen at build time; this answer is read per request (and cached briefly by
// the CDN), so a changed SUPPORT_WHATSAPP shows without a rebuild. The link is
// the same public wa.me URL the page shows: nothing secret, and the number is
// never baked into a client chunk.
import { supportWhatsappUrl, type SupportSite } from "./support-contact";

/** A changed number reaches visitors within a minute (the CDN's copy), like the plan prices. */
export const PUBLIC_SUPPORT_CONTACT_CACHE_CONTROL = "public, s-maxage=60, stale-while-revalidate=300";

const SITES: readonly SupportSite[] = ["reception", "leads"];
const LOCALES = ["fr", "en", "he"] as const;

export type PublicSupportContactAnswer = { status: number; body: { whatsappUrl: string | null } | { error: "bad_request" }; cacheControl: string };

/** Only the public landings' sites and locales; anything else is a 400 (no echo of the input). */
export function publicSupportContact(site: string | null, locale: string | null, env: Record<string, string | undefined> = process.env): PublicSupportContactAnswer {
  const s = SITES.find((x) => x === site);
  const l = LOCALES.find((x) => x === locale);
  if (!s || !l) return { status: 400, body: { error: "bad_request" }, cacheControl: "no-store" };
  return { status: 200, body: { whatsappUrl: supportWhatsappUrl(s, l, env) }, cacheControl: PUBLIC_SUPPORT_CONTACT_CACHE_CONTROL };
}
