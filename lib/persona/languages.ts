// Spoken languages (Persona P4): the agent may switch, among a list, when the
// caller does. Pure. The language rules live in the prompts the web builds,
// so this is a web-only change.
//
// Voice v2 (4): every call's language block is the ONE language rule
// (tamara-voice languageRule), in the prompt's language (PROMPT_LANGUAGE).
// Until Jonathan's test call in a second language, only admins can set a
// list (LANGUAGES_TENANT_EDITABLE in lib/persona/contract.ts, enforced on
// write in lib/persona/store.ts).

import { languageRule } from "tamara-voice/engine";

import { parsePersona, type PersonaLanguage } from "@/lib/persona/contract";

/**
 * Voice v2 (4): the language the call PROMPTS are written in. Our receptionist
 * and campaign prompts are French, so the language block (tamara-voice
 * languageRule, block B) is rendered in French (VP Q10: the block is written
 * in the prompt's language, naming the supported languages).
 */
export const PROMPT_LANGUAGE = "fr";

/** The languages a language block may name (tamara-voice PROMPT_LANGUAGES). */
const RULE_LANGUAGES: readonly string[] = ["fr", "en", "he"];

/**
 * What the language rule of ONE call says (voice v2): the languages the
 * caller may switch to and the admin's language lock. Absent = the call's
 * own language and spoken list only, no lock (a caller that does not know
 * the served engine never names a language that engine may not speak).
 */
export type CallLanguageRule = { supported: readonly string[]; lock: boolean };

/**
 * The supported languages of a call: the persona's spoken list when it has
 * one (with the call's language first), else the SERVED engine's languages
 * (lib/engine-languages.ts engineLanguagesFor, GPT-Live's own list), always
 * intersected with fr / en / he and de-duplicated, the call's language first.
 */
export function supportedCallLanguages(primary: string, spoken: readonly string[], engineLanguages: readonly string[]): string[] {
  const list = spoken.length ? [primary, ...spoken] : [primary, ...engineLanguages];
  return list.filter((l, i, all) => RULE_LANGUAGES.includes(l) && all.indexOf(l) === i);
}

/** The block B text of a call; "" for a call language outside fr / en / he (the caller keeps today's text). */
function ruleText(primary: string, languages: readonly string[], rule: CallLanguageRule | undefined): string {
  const supported = rule ? rule.supported : [primary, ...languages];
  return languageRule({ call: primary, supported, lock: rule?.lock ?? false, lang: PROMPT_LANGUAGE });
}

const LABEL: Record<PersonaLanguage, string> = { fr: "français", he: "hébreu", en: "anglais (US)" };

/** The list stored in personaConfig (never written / invalid → []). */
export function effectiveSpokenLanguages(personaConfig: unknown): PersonaLanguage[] {
  const p = parsePersona(personaConfig);
  return p.ok ? p.value.languages : [];
}

/**
 * The spoken list of a call whose ONE language is `callPrimary` (lib/voice/
 * engine.ts effectiveCallLanguage). The account's list never restricts the
 * call's language (VP); when the call's language is not the account's, the
 * account's own language joins the list so it stays allowed. Empty list →
 * [] (no list block); callPrimary = the account's → the list as is (today).
 */
export function callSpokenLanguages(
  languages: readonly PersonaLanguage[],
  accountPrimary: string,
  callPrimary: string,
): PersonaLanguage[] {
  if (!languages.length || callPrimary === accountPrimary) return [...languages];
  return [accountPrimary as PersonaLanguage, ...languages].filter((l, i, all) => all.indexOf(l) === i);
}

/** The receptionist directive before voice v2, verbatim (a call language outside fr / en / he keeps it). */
function todayInbound(primary: string): string {
  return `LANGUE PAR DÉFAUT DU TENANT : ${LABEL[primary as PersonaLanguage] ?? "français"} (code: ${primary}).
- Utilise cette langue UNIQUEMENT pour le tout premier message d'accueil.
- Dès que ton interlocuteur parle, détecte sa langue et réponds STRICTEMENT dans la sienne.
- S'il/elle bascule à une autre langue, suis-le/la immédiatement.`;
}

/**
 * Receptionist language block (voice v2): the tenant's default-language
 * header line (kept), then the ONE language rule (tamara-voice languageRule,
 * in the prompt's language, naming the supported languages; the lock variant
 * under the admin's language lock). A call language outside fr / en / he →
 * the text before voice v2.
 */
export function inboundLanguageDirective(primary: string, languages: readonly PersonaLanguage[], rule?: CallLanguageRule): string {
  const text = ruleText(primary, languages, rule);
  if (text) return `LANGUE PAR DÉFAUT DU TENANT : ${LABEL[primary as PersonaLanguage] ?? "français"} (code: ${primary}).\n${text}`;
  return inboundDirectiveBeforeV2(primary, languages);
}

/** The receptionist block before voice v2, verbatim. */
function inboundDirectiveBeforeV2(primary: string, languages: readonly PersonaLanguage[]): string {
  const others = languages.filter((l) => l !== primary);
  if (!others.length) return todayInbound(primary);
  const allowed = [primary, ...others].map((l) => `${LABEL[l as PersonaLanguage] ?? l} (${l})`).join(", ");
  return `LANGUE PAR DÉFAUT DU TENANT : ${LABEL[primary as PersonaLanguage] ?? "français"} (code: ${primary}).
- Utilise cette langue pour le tout premier message d'accueil.
- LANGUES PARLÉES : ${allowed}. Si ton interlocuteur parle l'une d'elles, réponds STRICTEMENT dans la sienne et suis-le/la s'il/elle bascule entre elles.
- S'il/elle parle une autre langue, réponds poliment en ${LABEL[primary as PersonaLanguage] ?? primary}.`;
}

/**
 * Outbound language block, appended to the campaign instructions (voice v2:
 * on EVERY outbound call, the ONE language rule). A call language outside
 * fr / en / he → the block before voice v2 (none without a spoken list).
 */
export function outboundLanguageBlock(primary: string, languages: readonly PersonaLanguage[], rule?: CallLanguageRule): string {
  return ruleText(primary, languages, rule) || outboundBlockBeforeV2(primary, languages);
}

/** The outbound block before voice v2, verbatim. Empty list → "". */
function outboundBlockBeforeV2(primary: string, languages: readonly PersonaLanguage[]): string {
  const others = languages.filter((l) => l !== primary);
  if (!others.length) return "";
  const allowed = [primary, ...others].map((l) => `${LABEL[l as PersonaLanguage] ?? l} (${l})`).join(", ");
  return `LANGUES PARLÉES : ${allowed}. Commence en ${LABEL[primary as PersonaLanguage] ?? primary}. Si la personne parle l'une de ces langues, poursuis dans la sienne ; sinon reste en ${LABEL[primary as PersonaLanguage] ?? primary}.`;
}

/** Instructions + the outbound block (unchanged when the block is empty). */
export function withOutboundLanguages(instructions: string, primary: string, languages: readonly PersonaLanguage[], rule?: CallLanguageRule): string {
  const block = outboundLanguageBlock(primary, languages, rule);
  return block ? `${instructions}\n\n${block}` : instructions;
}
