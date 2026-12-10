// The hosting statement of the legal notices, per locale: ONE source for
// vox's « Mentions légales » (content/vox-legal.ts) and aitamara.com's legal
// notice (app/[locale]/legal/page.tsx). The text is vox's, from tamaraVP's
// legal draft of 07/12, verbatim: never reworded here without a new draft.
// Only the locales the draft has (fr, en): a locale without an entry shows
// no hosting paragraph (no invented fact on a legal page).
//
// It names the host, a supplier: the bundle guards let exactly these
// phrases through (scripts/tenant-bundle-match.mjs ALLOWED_HOSTING_PHRASES,
// kept in step with this file by scripts/tests/legal-publisher.test.ts).
// Import-free on purpose.
export const SITE_HOSTING: Readonly<Partial<Record<"fr" | "en" | "he", string>>> = {
  fr: "Le site et sa base de données sont hébergés par Railway Corporation, sur des serveurs situés dans l'Union européenne (Pays-Bas).",
  en: "The website and its database are hosted by Railway Corporation, on servers located in the European Union (the Netherlands).",
};
