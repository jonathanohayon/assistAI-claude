// The vox legal pages' PUBLISHER facts: the only values in the legal texts
// (content/vox-legal.ts) that are not already written in the drafts. Jonathan
// alone supplies them; nobody else fills, guesses or invents one.
//
// Every bracketed field of the drafts ("[DÉNOMINATION]", "[PAYS]"…) is read
// from here. While ANY field a page needs is null (or blank), that page keeps
// the placeholder sentence and shows none of its text: never a bracket on a
// live page. Which page needs which field: VOX_LEGAL_FIELDS in
// content/vox-legal.ts.
//
// Import-free on purpose (read by the pages, the tests and the launch gate).

export type VoxLegalConfig = {
  /** [DÉNOMINATION]: the publisher's name, e.g. the company name. */
  publisherName: string | null;
  /** [FORME JURIDIQUE]: the legal form, as registered (not translated). */
  legalForm: string | null;
  /** [NUMÉRO D'IMMATRICULATION]: the registration number, as registered. */
  registrationNumber: string | null;
  /** [ADRESSE COMPLÈTE, PAYS]: the registered office, full address and country. */
  address: string | null;
  /** [NOM DU RESPONSABLE]: the publication director's name. */
  publicationDirector: string | null;
  /**
   * [PAYS] in "soumises au droit [PAYS]": the governing law, per locale, as it
   * reads in each sentence (fr: the adjective, "français"; en: "French").
   */
  governingLaw: { fr: string | null; en: string | null } | null;
  /** [VILLE]: the city of the competent courts. */
  courtsCity: string | null;
  /** [DATE DE PUBLICATION]: the texts' "last updated" date, YYYY-MM-DD. */
  lastUpdated: string | null;
};

export const VOX_LEGAL_CONFIG: VoxLegalConfig = {
  publisherName: null,
  legalForm: null,
  registrationNumber: null,
  address: null,
  publicationDirector: null,
  governingLaw: null,
  courtsCity: null,
  lastUpdated: null,
};
