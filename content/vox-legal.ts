// V11: the ONE content file of the vox legal pages (footer: mentions légales,
// confidentialité, conditions). Jonathan supplies these texts; nothing here is
// ever written by anyone else (no invented legal text, ever).
//
// Until a text is supplied its entry stays `null`: the page then shows only
// the placeholder ("Texte en cours de rédaction." / "Text being drafted.").
// `npm run gate:vox` FAILS while any entry is still the placeholder
// (scripts/gates/vox-launch-gates.ts, the launch gate).
//
// To fill one: replace `null` with { sections: [{ heading?, paragraphs }] },
// plain text only (no HTML, no Markdown: the page renders it as text).
// It lives outside components/vox and messages/vox on purpose: legal text
// carries figures (company numbers, dates, amounts) that the vox copy gates
// (contract limits only, no typed price) would rightly refuse there.

export const VOX_LEGAL_PAGES = ["legal", "privacy", "terms"] as const;
export type VoxLegalPage = (typeof VOX_LEGAL_PAGES)[number];

export type VoxLegalText = {
  sections: readonly { heading?: string; paragraphs: readonly string[] }[];
};

export type VoxLegalContent = Record<VoxLegalPage, Record<"fr" | "en", VoxLegalText | null>>;

export const VOX_LEGAL: VoxLegalContent = {
  legal: { fr: null, en: null },
  privacy: { fr: null, en: null },
  terms: { fr: null, en: null },
};
