// SERVER ONLY. The ONE builder of every support contact link (pages, and
// e-mail templates): the wa.me URL with the site's greeting typed in, plus the
// link's label, or null while no support number is set (SUPPORT_WHATSAPP,
// lib/support-whatsapp.ts). No React, no Next, no DB import: a mail
// template can call it (scripts/tests/support-whatsapp.test.ts proves the
// import graph). Pages hand the result down as props; client modules never
// import this file.
//
// The greeting per site: vox names « Vox Tamara » (the vox catalogues,
// Vox.activate.waGreeting); reception and leads use the reception copy
// (messages/<locale>.json Support.waGreeting), never "aitamara".
import en from "../messages/en.json";
import fr from "../messages/fr.json";
import he from "../messages/he.json";
import voxEn from "../messages/vox/en.json";
import voxFr from "../messages/vox/fr.json";
import { supportWhatsapp } from "./support-whatsapp";

export type SupportSite = "reception" | "vox" | "leads";

export type SupportContact = {
  /** https://wa.me/<digits>?text=<greeting> */
  whatsappUrl: string;
  /** The greeting typed into the conversation. */
  greeting: string;
  /** The link's label (e.g. « Contacter le support sur WhatsApp », « Nous écrire sur WhatsApp »). */
  label: string;
};

const RECEPTION = { fr, en, he } as const;
const VOX = { fr: voxFr, en: voxEn } as const;

/** The site's greeting and label in `locale` (unknown locale → French). */
export function supportCopy(site: SupportSite, locale: string): { greeting: string; label: string } {
  if (site === "vox") {
    const m = (VOX[locale as keyof typeof VOX] ?? VOX.fr).Vox.activate;
    return { greeting: m.waGreeting, label: m.whatsapp };
  }
  const m = (RECEPTION[locale as keyof typeof RECEPTION] ?? RECEPTION.fr).Support;
  return { greeting: m.waGreeting, label: m.waLabel };
}

/** The support WhatsApp contact for a site and locale, or null while SUPPORT_WHATSAPP is unset or invalid. */
export function supportContact(
  site: SupportSite,
  locale: string,
  env: Record<string, string | undefined> = process.env,
): SupportContact | null {
  const phone = supportWhatsapp(env);
  if (phone === null) return null;
  const { greeting, label } = supportCopy(site, locale);
  return { whatsappUrl: `https://wa.me/${phone}?text=${encodeURIComponent(greeting)}`, greeting, label };
}

/** The URL alone (what pages hand down as a prop), or null. */
export function supportWhatsappUrl(site: SupportSite, locale: string, env: Record<string, string | undefined> = process.env): string | null {
  return supportContact(site, locale, env)?.whatsappUrl ?? null;
}
