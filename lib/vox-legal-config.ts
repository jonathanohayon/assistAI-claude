// The vox legal pages' PUBLISHER facts: the only values in the legal texts
// (content/vox-legal.ts) that are not already written in the drafts. Jonathan
// alone supplies them (07/12, via the VP); nobody else fills, guesses or
// invents one.
//
// Every variable field of the drafts is read from here. While ANY field a
// page needs is null (or blank), that page keeps the placeholder sentence and
// shows none of its text: never a bracket on a live page. Which page needs
// which field: VOX_LEGAL_FIELDS in content/vox-legal.ts.
//
// Import-free on purpose (read by the pages, the tests and the launch gate).

/**
 * "in_formation": the company is being incorporated; the texts say so and
 * that its number and address will follow (legalForm, registrationNumber and
 * address are NOT required). "registered": those three become REQUIRED and
 * replace that sentence.
 */
export type VoxPublisherStatus = "in_formation" | "registered";

export type VoxLegalConfig = {
  /** The publisher's name, e.g. the company name. */
  publisherName: string | null;
  publisherStatus: VoxPublisherStatus | null;
  /** The legal form, as registered (not translated). Required once "registered". */
  legalForm: string | null;
  /** The registration number, as registered. Required once "registered". */
  registrationNumber: string | null;
  /** The registered office, full address and country. Required once "registered". */
  address: string | null;
  /** The publication director's name. */
  publicationDirector: string | null;
  /**
   * The governing law, per locale, as it reads in its sentence:
   * fr « Ces conditions sont soumises {fr}, … », en "These terms are governed by {en}, …".
   */
  governingLaw: { fr: string | null; en: string | null } | null;
  /** The texts' "last updated" date, YYYY-MM-DD (set by the VP on the release day). */
  lastUpdated: string | null;
};

export const VOX_LEGAL_CONFIG: VoxLegalConfig = {
  publisherName: "aitamara",
  publisherStatus: "in_formation",
  legalForm: null,
  registrationNumber: null,
  address: null,
  publicationDirector: "Jonathan Ohayon",
  governingLaw: { fr: "au droit français", en: "French law" },
  lastUpdated: "2026-12-07",
};
