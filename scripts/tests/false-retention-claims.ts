// The ONE list of retention claims no user-facing copy may make (VP 15/12).
//
// Why: tamaraVlad's audit (15/12) found the worker's SDK logs may carry the
// caller's words / tool arguments into Railway, and platform request logs
// normally hold client IPs. So no page may say « we don't keep your voice /
// words », « never the address itself », or « not recorded ».
//
// Used by no-false-retention-claims.test.ts (every messages/**/*.json leaf +
// every lib/marketing/landings/*.ts + content/vox-legal.ts string) and meant to be imported by any
// copy test with its own line rule (e.g. the mic test's record line), so the
// list lives in one place.

export type RetentionClaim = { id: string; re: RegExp };

export const FALSE_RETENTION_CLAIMS: readonly RetentionClaim[] = [
  // « not kept » claims about the voice / words
  { id: "ni votre voix", re: /ni votre voix/i },
  { id: "ni vos mots", re: /ni vos mots/i },
  { id: "ne conservons ni", re: /ne conservons ni/i },
  { id: "your voice or your words", re: /your voice or your words/i },
  { id: "don't keep your voice", re: /(?:don't|do not) keep your voice/i },
  // « never the address » claims about the connection address
  { id: "jamais l'adresse", re: /jamais l'adresse/i },
  { id: "never the address", re: /never the address/i },
  // « not recorded » claims
  { id: "n'est pas enregistré", re: /n'est pas enregistré/i },
  { id: "rien n'est enregistré", re: /rien n'est enregistré/i },
  { id: "not recorded", re: /not recorded/i },
  { id: "nothing is recorded", re: /nothing is recorded/i },
  // « only the transcript » claims: the worker's logs may hold more than the transcript
  { id: "seule la transcription", re: /seule la transcription/i },
  { id: "only the transcript", re: /only the transcript/i },
  // « irreversible fingerprint » claims: our fingerprints are KEYED hashes (an address can be checked against
  // them with our key), so « irréversible / non réversible / one-way » overstates it (VP 15/12). Scoped to a
  // fingerprint, so « Cette action est irréversible » (a delete confirmation) is not a claim.
  { id: "empreinte irréversible", re: /empreinte (?:non[ -]réversible|irréversible)/i },
  { id: "irreversible fingerprint", re: /(?:irreversible|non-reversible|one-way) fingerprint/i },
  // he: no Hebrew equivalent exists in the copy today (the try card and the mic
  // test are fr/en only); add one here if a he sentence of this kind appears.
];

/** Typographic variants folded before matching: curly apostrophes, no-break spaces. */
export function normaliseCopy(text: string): string {
  return text.replace(/[’ʼ]/g, "'").replace(/[  ]/g, " ");
}

/** The ids of every forbidden claim this text makes ([] = clean). */
export function retentionClaimOffenders(text: string): string[] {
  const t = normaliseCopy(text);
  return FALSE_RETENTION_CLAIMS.filter((c) => c.re.test(t)).map((c) => c.id);
}
