// The language statements of a call's full resolved prompt: the web's
// instructions (lib/persona/languages.ts inboundLanguageDirective) + the
// worker's profile lines (tamara-voice profileInstructions, built from the
// served voiceProfile and the served primaryLanguage). Each statement → the
// language code it names. Used by voice-v2-reader.test.ts (pure) and
// connector-route-db.test.ts (through buildInboundConfig).
//
// The worker's closing rule follows the CALLER's language (names none); the
// greeting is a text, not a rule.

const LABEL_CODE: Record<string, string> = { français: "fr", hébreu: "he", "anglais (US)": "en" };
const NAME_CODE: Record<string, string> = { French: "fr", English: "en", Hebrew: "he", Spanish: "es", Arabic: "ar", Russian: "ru" };
/** tamara-voice LANGUAGE_NAMES, every block language → the code. */
const RULE_NAME_CODE: Record<string, string> = {
  français: "fr", anglais: "en", hébreu: "he",
  French: "fr", English: "en", Hebrew: "he",
  "צרפתית": "fr", "אנגלית": "en", "עברית": "he",
};

export function languageStatements(prompt: string): string[] {
  const out: string[] = [];
  for (const m of prompt.matchAll(/LANGUE PAR DÉFAUT DU TENANT : (.+?) \(code: (\w+)\)/g)) {
    out.push(LABEL_CODE[m[1]] ?? m[1]);
    out.push(m[2]);
  }
  for (const m of prompt.matchAll(/réponds poliment en ([^.]+)\./g)) out.push(LABEL_CODE[m[1]] ?? m[1]);
  for (const m of prompt.matchAll(/Start the call in (\w+)/g)) out.push(NAME_CODE[m[1]] ?? m[1]);
  for (const m of prompt.matchAll(/Always answer in (\w+)/g)) out.push(NAME_CODE[m[1]] ?? m[1]);
  // Voice v2: the ONE language rule (tamara-voice languageRule, block B) in the
  // web's language block and the worker's lock line, in fr / en / he: the
  // call's language (start / lock / « only answer in » / « continue in »).
  // The {LIST} of supported languages names where a switch MAY go: not a statement.
  for (const m of prompt.matchAll(/(?:commence l'appel en|parle uniquement en|ne peux répondre qu'en|puis continue en) (\p{L}+)/gu)) out.push(RULE_NAME_CODE[m[1]] ?? m[1]);
  for (const m of prompt.matchAll(/(?:start the call in|speak only|you can only answer in|then continue in) (\p{L}+)/gu)) out.push(RULE_NAME_CODE[m[1]] ?? m[1]);
  for (const m of prompt.matchAll(/(?:לפתוח את השיחה ב|לדבר רק ב|לענות רק ב|ולהמשיך ב)(\p{L}+)/gu)) out.push(RULE_NAME_CODE[m[1]] ?? m[1]);
  return out;
}
