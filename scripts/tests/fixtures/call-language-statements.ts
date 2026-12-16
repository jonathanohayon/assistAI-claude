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

export function languageStatements(prompt: string): string[] {
  const out: string[] = [];
  for (const m of prompt.matchAll(/LANGUE PAR DÉFAUT DU TENANT : (.+?) \(code: (\w+)\)/g)) {
    out.push(LABEL_CODE[m[1]] ?? m[1]);
    out.push(m[2]);
  }
  for (const m of prompt.matchAll(/réponds poliment en ([^.]+)\./g)) out.push(LABEL_CODE[m[1]] ?? m[1]);
  for (const m of prompt.matchAll(/Start the call in (\w+)/g)) out.push(NAME_CODE[m[1]] ?? m[1]);
  for (const m of prompt.matchAll(/Always answer in (\w+)/g)) out.push(NAME_CODE[m[1]] ?? m[1]);
  return out;
}
