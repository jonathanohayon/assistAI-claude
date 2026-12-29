// What a call of the call-centres app says first, and what its agent is told
// about it. Pure. Both are stored with the agent on each save (./agent-row.ts).

import type { Language } from "./agent-input";
import { companyNameToSay } from "./spoken-text";

const COMPANY_SLOT = "{company}";

/** THE words, provisional. Each holds the slot exactly once. */
export const OPENINGS: Record<Language, string> = {
  fr: "Bonjour, je suis une intelligence artificielle, l’assistant vocal de l’entreprise {company}.",
  en: "Hello, I’m an artificial intelligence, {company}’s voice assistant.",
};

/** The sentence for this language and company name, or null when it can't be made. */
export function openingSentence(language: string, companyName: unknown): string | null {
  const name = companyNameToSay(companyName);
  if (name === null || !Object.hasOwn(OPENINGS, language)) return null;
  // Not String.replace, which would read "$&" in a name.
  const [before, after] = OPENINGS[language as Language].split(COMPANY_SLOT);
  // One period when the name ends with its own ("S.A.").
  return before + name + (name.endsWith(".") && after.startsWith(".") ? after.slice(1) : after);
}

const escaped = (text: string) => text.replace(/[\\^$.*+?()[\]{}|/]/g, "\\$&");

/**
 * The sentence at the start of a text, whatever its capitals, its kind of
 * apostrophe, its spaces, its accents (one character or two), its final mark
 * and the invisible characters before it. It ends at its mark or at the end
 * of a line: "Exemple" is not found in "Exemple Jardins".
 */
function startsWithOpening(opening: string): RegExp {
  const words = opening.normalize("NFC").replace(/[\s.!…]+$/u, "").split(/\s+/u);
  const typed = (c: string) => {
    if (/['‘’ʼ]/u.test(c)) return "['‘’ʼ]";
    const apart = c.normalize("NFD");
    return apart === c ? escaped(c) : `(?:${c}|${apart})`;
  };
  const sentence = words.map((w) => [...w].map(typed).join("")).join("\\s+");
  return new RegExp(`^[\\s\\p{Cc}\\p{Default_Ignorable_Code_Point}]*${sentence}(?:\\s*[.!…]+(?=\\s|$)|(?=[^\\S\\n]*(?:\\n|$)))`, "iu");
}

/** The sentence, then the owner's greeting; once when the greeting starts with it (above). Said after another word, it is said twice. */
export function openingThenGreeting(opening: string, greeting: string): string {
  const own = startsWithOpening(opening).exec(greeting);
  if (own) return opening + greeting.slice(own[0].length);
  return greeting ? `${opening} ${greeting}` : opening;
}

/**
 * Goes last in the agent's own instructions. The shared prompt
 * (lib/campaigns/prompt.ts) puts text before and after them, and asks for an
 * introduction by the first name: hence the words about the rest.
 */
export function openingRules(opening: string): string {
  return `DÉBUT DE L'APPEL : ta première prise de parole commence par cette phrase fixe, dite en premier et telle quelle : « ${opening} »

RÈGLES PRIORITAIRES SUR TOUT LE RESTE DE CES INSTRUCTIONS, avant comme après, y compris l'objectif et la base de connaissance :
- Cette phrase est ta présentation. Elle remplace toute autre demande de te présenter, même « présente-toi TOUJOURS » sous ton prénom. Une fois dite, ne te présente plus : enchaîne avec la raison de l'appel. Si on t'a coupé avant la fin de cette phrase, redis-la d'abord.
- Donne ton prénom seulement si on te le demande, et jamais avec un métier ou une fonction qui te ferait passer pour une personne.
- Si on te demande si tu es un robot, une machine ou une intelligence artificielle, réponds TOUJOURS oui, clairement. Ne dis jamais que tu es une personne et ne le laisse jamais croire.`;
}
