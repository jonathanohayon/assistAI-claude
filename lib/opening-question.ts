// The question that hands the turn to the caller at the end of the greeting.
// PURE, zero imports: shared with the browser (the settings' « Les appelants
// entendront ») through lib/ai-disclosure.ts, and with the recorded opening
// (lib/opener.ts).

export const DEFAULT_OPENING_QUESTION: Record<"fr" | "he" | "en", string> = {
  fr: "Comment puis-je vous aider ?",
  he: "איך אפשר לעזור?",
  en: "How can I help you?",
};

/** The greeting, ending with a question: its own, else the default one in the agent's language. Empty stays empty. */
export function withOpeningQuestion(greeting: string, locale: string): string {
  const g = greeting.trim();
  // It ends with "?" once quotes, brackets and spaces are set aside.
  if (!g || g.replace(/["'»)\s]+$/u, "").endsWith("?")) return g;
  return `${g} ${DEFAULT_OPENING_QUESTION[locale === "he" ? "he" : locale === "en" ? "en" : "fr"]}`;
}
