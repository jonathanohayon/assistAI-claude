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
 * "in_formation" (an internal status value, never shown): no registered
 * company; the legal notice and the privacy page state the approved
 * publisher / controller sentences (messages Footer.publisher,
 * LegalNotice.controller), and legalForm, registrationNumber and address are
 * NOT required. "registered": those three become REQUIRED and the texts
 * name the registered company instead.
 */
export type VoxPublisherStatus = "in_formation" | "registered";

export type VoxLegalConfig = {
  /** The publisher's name, e.g. the company name. */
  publisherName: string | null;
  publisherStatus: VoxPublisherStatus | null;
  /** The legal form, as registered (not translated). Required once "registered". */
  legalForm: string | null;
  /** The registration number, as registered. Required once "registered", NEVER rendered (VP 10/12, content/vox-legal.ts). */
  registrationNumber: string | null;
  /** The registered office, full address and country. Required once "registered". */
  address: string | null;
  /**
   * The governing law, per locale, as it reads in its sentence:
   * fr « Ces conditions sont soumises {fr}, … », en "These terms are governed by {en}, …".
   */
  governingLaw: { fr: string | null; en: string | null } | null;
  /** The terms' "last updated" date, YYYY-MM-DD (set by the VP on the release day). */
  lastUpdated: string | null;
  /** The privacy page's own "last updated" date, YYYY-MM-DD (split from the terms' date, VP 15/12). */
  privacyLastUpdated: string | null;
};

export const VOX_LEGAL_CONFIG: VoxLegalConfig = {
  publisherName: "aitamara",
  publisherStatus: "in_formation",
  legalForm: null,
  registrationNumber: null,
  address: null,
  governingLaw: { fr: "au droit français", en: "French law" },
  lastUpdated: "2026-12-07",
  privacyLastUpdated: "2026-12-15",
};
