// The default greetings we used to STORE for new accounts were instructions to
// the agent (« Salue l'appelant brièvement, présente-toi comme… »). Since the
// stored greeting is a literal sentence, callers heard them read out loud.
//
// An account that still has one of them, word for word, is on « Automatique »:
// the caller hears the default sentence (lib/ai-disclosure.ts) and the
// settings show « Automatique » with an empty box. The stored text is never
// rewritten; any other change than the agent's name makes it the customer's own
// sentence.
//
// SHARED WITH THE CLIENT, PURE: zero imports.

/** New accounts since 11/11 (lib/neutral-seed.ts), with the place of the agent's name. */
const NAMED = [
  ["Salue l'appelant brièvement, présente-toi comme ", ", l'assistante de l'entreprise, et demande comment tu peux l'aider."],
  ["ברכי את המתקשר בקצרה, הציגי את עצמך כ", ", העוזרת של העסק, ושאלי איך אפשר לעזור."],
  ["Greet the caller briefly, introduce yourself as ", ", the business's assistant, and ask how you can help."],
] as const;

/**
 * The owner may have changed only the name: one to three words, 40 characters
 * at most, letters, hyphens and apostrophes. Any other change is their text.
 * That name is not kept: callers hear the account's agent name, as the
 * settings show it.
 */
const NAME = /^[\p{L}\p{M}'’-]+(?: [\p{L}\p{M}'’-]+){0,2}$/u;
const isNamedDefault = (t: string) =>
  NAMED.some(([before, after]) => {
    if (!t.startsWith(before) || !t.endsWith(after)) return false;
    const name = t.slice(before.length, -after.length);
    return name.length <= 40 && NAME.test(name);
  });

/** Every old default in clear, except the one below ("Tamara" since 24/11, "Sarah" before). */
export const OLD_DEFAULT_GREETINGS: readonly string[] = [
  ...["Tamara", "Sarah"].flatMap((n) => NAMED.map(([before, after]) => `${before}${n}${after}`)),
  // New accounts from May to November.
  "Salue chaleureusement l'appelant et demande comment l'aider.",
  "Salue chaleureusement l'appelant : 'Bonjour, je suis la secrétaire vocale, comment puis-je t'aider aujourd'hui ?' Si l'appelant répond en hébreu, bascule en hébreu pour la suite.",
  "Salue chaleureusement l'appelant en quelques mots et demande-lui comment tu peux l'aider. Reste sur 1 ou 2 phrases maximum, ton naturel et amical. La langue du premier message suit la directive du système (français par défaut sauf indication contraire).",
  // The example the admin field for new accounts used to show.
  "Salue chaleureusement l'appelant en quelques mots et demande-lui comment tu peux l'aider. Reste sur 1 ou 2 phrases maximum, ton naturel et amical.",
];

/**
 * One more old default (May to November) names a customer: this repository is
 * public, so only its length and fingerprint are here. Never add its text to
 * this file, a test or a failure message.
 */
const OLD_DEFAULT_FINGERPRINT = "216:7dfd31e2ed0a3";

/** Length + a 53-bit hash (cyrb53): enough to recognise one known text, not a security measure. */
export function greetingFingerprint(text: string): string {
  let a = 0xdeadbeef;
  let b = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    a = Math.imul(a ^ c, 2_654_435_761);
    b = Math.imul(b ^ c, 1_597_334_677);
  }
  a = Math.imul(a ^ (a >>> 16), 2_246_822_507) ^ Math.imul(b ^ (b >>> 13), 3_266_489_909);
  b = Math.imul(b ^ (b >>> 16), 2_246_822_507) ^ Math.imul(a ^ (a >>> 13), 3_266_489_909);
  return `${text.length}:${(4_294_967_296 * (2097151 & b) + (a >>> 0)).toString(16)}`;
}

export function isOldDefaultGreeting(text: string | null | undefined): boolean {
  const t = (text ?? "").trim();
  return t !== "" && (OLD_DEFAULT_GREETINGS.includes(t) || isNamedDefault(t) || greetingFingerprint(t) === OLD_DEFAULT_FINGERPRINT);
}

/** The stored greeting as a sentence to say: an old default counts as none. */
export function spokenStoredGreeting(text: string | null | undefined): string {
  return isOldDefaultGreeting(text) ? "" : (text ?? "").trim();
}

/** Speaks TO the agent instead of to the caller? A hint for the admin's warning only, never a refusal. */
export function looksLikeInstruction(text: string): boolean {
  const t = text.trim();
  return (
    /^(salue[zr]?|accueille[zr]?|dis[- ]|dites[- ]|présente[- ]|commence par|réponds |greet |welcome the caller|introduce yourself|say |ברכי|ברך |הציגי|הצג |אמרי |תגידי )/iu.test(t) ||
    /(présente[- ]toi|présentez[- ]vous comme|demande(?:[- ]lui)? comment|introduce yourself|greet the caller|ask how you can|הציגי את עצמך|את המתקשר)/iu.test(t)
  );
}
