/**
 * Normalisation des numéros de téléphone — source unique de vérité.
 *
 * Trois niveaux de normalisation coexistent dans l'app, chacun pour un
 * usage précis. NE PAS les mélanger :
 *
 * 1. `normalizeE164` — affichage / envoi (permissif).
 *    Nettoie une saisie « raisonnable » (espaces, parenthèses, tirets,
 *    préfixe `whatsapp:`) et garantit un `+` en tête. Ne VALIDE PAS le
 *    numéro : "abc" devient "+abc". À utiliser quand le numéro vient
 *    d'une source déjà fiable (DB, Twilio, worker) et qu'on veut juste
 *    un format homogène pour matcher / envoyer.
 *
 * 2. `normalizePhoneStrict` — validation stricte (import de contacts).
 *    Vérifie le format E.164 (regex) et renvoie `null` si le numéro est
 *    irrécupérable ou ambigu (pas d'indicatif pays). À utiliser sur
 *    toute saisie utilisateur brute (CSV de campagne, formulaires).
 *
 * 3. `normalizePhoneForDedup` — clé de dédoublonnage (digits only).
 *    Réduit le numéro à ses chiffres pour matcher "0500000123" et
 *    "0500000123" comme la même clé. N'altère JAMAIS la valeur
 *    stockée — uniquement pour la comparaison (Google Sheets, CRM).
 *
 * Fichier CLIENT-SAFE : aucune dépendance serveur (db, env…), il peut
 * être importé depuis l'UI comme depuis les routes API.
 */

// E.164 : "+" puis 8 à 15 chiffres (premier chiffre non nul).
const E164_RE = /^\+[1-9]\d{7,14}$/;

/**
 * Normalisation permissive vers un format E.164 « de bonne foi ».
 * Strip le préfixe `whatsapp:`, retire espaces/parenthèses/tirets et
 * préfixe `+` si absent. Ne valide pas — voir `normalizePhoneStrict`
 * pour la validation stricte des saisies utilisateur.
 */
export const normalizeE164 = (number: string): string => {
  const trimmed = number.trim();
  const stripped = trimmed.replace(/^whatsapp:/, "").replace(/[\s()-]/g, "");
  return stripped.startsWith("+") ? stripped : `+${stripped}`;
};

// France and Israel: the "(0)" people write after the country code is not
// dialled ("+33 (0)6…" is +336…). Only the bracketed form is removed: a bare
// extra 0 makes the length wrong, so the number is refused, never repaired.
// After any other country code "(0)" is refused: some countries drop that 0
// (the UK), others keep it (Italy).
const BRACKETED_ZERO_RE = /^\(?(\+|00)(33|972)\)?\(0\)/;

// What may follow these two country codes. Any other country is only checked
// as E.164 (Italy, for one, keeps its 0).
const NATIONAL_RE: ReadonlyArray<readonly [prefix: string, national: RegExp]> = [
  ["+33", /^[1-9]\d{8}$/],
  // 8 or 9 digits, or a 10-digit service number (1-800, 1-700).
  ["+972", /^(?:[2-9]\d{7,8}|1\d{9})$/],
];

/**
 * Normalise une saisie utilisateur en E.164 si possible. Renvoie null si
 * irrécupérable. Gère : espaces, tirets, points, parenthèses, "00" → "+".
 * Un numéro sans "+" ni "00" est rejeté (on ne devine pas l'indicatif pays).
 */
export function normalizePhoneStrict(raw: string): string | null {
  if (!raw) return null;
  let s = raw.replace(/[\s\-./]/g, "").replace(BRACKETED_ZERO_RE, "$1$2");
  if (s.includes("(0)")) return null;
  s = s.replace(/[()]/g, "");
  if (s.startsWith("00")) s = "+" + s.slice(2);
  // Pas de "+" mais que des chiffres → on ne devine pas l'indicatif pays.
  if (!s.startsWith("+")) {
    if (/^\d+$/.test(s)) return null; // ambigu, rejet explicite
    return null;
  }
  if (!E164_RE.test(s)) return null;
  for (const [prefix, national] of NATIONAL_RE) {
    if (s.startsWith(prefix)) return national.test(s.slice(prefix.length)) ? s : null;
  }
  return s;
}

/**
 * Normalise un numéro pour le dédoublonnage (digits only). N'altère PAS la
 * valeur stockée — sert uniquement à matcher "0500000123" et
 * "0500000123" comme la même clé.
 */
export const normalizePhoneForDedup = (phone: string): string =>
  (phone ?? "").replace(/[^\d]/g, "");

/**
 * Entoure une valeur de marques d'isolation bidi LTR (U+2066 … U+2069) pour
 * qu'elle s'affiche correctement quand elle est insérée dans un texte RTL
 * (hébreu) : sans ça, le « + » en tête d'un numéro E.164 ("+972…") est rejeté
 * en fin de chaîne par l'algorithme bidi (rendu "972…+"). À utiliser pour tout
 * numéro/identifiant LTR injecté dans un message multilingue (WhatsApp, email…).
 * Renvoie la chaîne vide inchangée.
 */
export const ltrIsolate = (s: string): string => {
  const LRI = String.fromCharCode(0x2066); // LEFT-TO-RIGHT ISOLATE
  const PDI = String.fromCharCode(0x2069); // POP DIRECTIONAL ISOLATE
  return s ? LRI + s + PDI : s;
};
