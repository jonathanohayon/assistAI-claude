// Agents the call-centres app could send, for its two tests. Mock data only.
import { AGENT_LIMITS as L, type AgentInput } from "../../../lib/call-centres-api/agent-input";

export const VOICE: AgentInput["voice"] = { voiceId: "liat", noiseReduction: 8, patience: 3, bargeIn: true, languageLock: false, keyTerms: [], pronunciations: [] };

/** A sale with nothing optional. */
export const sale = (over: Partial<Record<keyof AgentInput, unknown>> = {}) =>
  ({
    companyName: "Exemple Jardins", offer: "Création de jardins.", goal: { kind: "qualification" }, purpose: "sell_or_qualify",
    objective: "", successRule: "", questions: [], language: "fr", voice: VOICE, greeting: null, neverSay: null, advanced: null, ...over,
  }) as Record<string, unknown>;

/** Every field used. */
export const full = (over: Partial<Record<keyof AgentInput, unknown>> = {}) =>
  sale({
    objective: "Présenter l’offre 🌿\nligne 2\ttab",
    successRule: "Réussi si « oui ».",
    questions: [
      { key: "q3", label: "Propriétaire ?", type: "yes_no", options: [], required: true },
      { key: "surface", label: "Surface", type: "number", options: [], required: false },
      { key: "kind", label: "Type", type: "choice", options: ["Créer", "Entretenir"], required: true },
      { key: "note", label: "Autre", type: "text", options: ["laissé tel quel"], required: false },
    ],
    voice: { voiceId: "noam", noiseReduction: 3, patience: 5, bargeIn: false, languageLock: true, keyTerms: ["haie", "gazon"], pronunciations: [{ term: "SARL", sayAs: "sarle" }] },
    greeting: "Bonjour, ici Exemple Jardins.",
    neverSay: "Un prix.",
    advanced: { spokenName: "Marc", instructions: "Reste bref.", knowledge: "Ouvert le samedi.", knowledgeUrls: ["https://example.com/a"], speed: 7, creativity: 2, reactivity: 9 },
    ...over,
  });

/** Every text and list at its limit, in characters JSON writes in 6 bytes, or can ("é" as \u00e9). */
export function largest(): Record<string, unknown> {
  const c = (n: number) => "\u0001".repeat(n);
  const each = <T>(n: number, f: (i: number) => T) => Array.from({ length: n }, (_, i) => f(i));
  const option = (i: number) => c(L.questionOption - 2) + String(i).padStart(2, "0");
  const url = "https://example.com/";
  return sale({
    companyName: "é".repeat(L.companyName), offer: c(L.offer), objective: c(L.objective), successRule: c(L.successRule), greeting: "é".repeat(L.greeting), neverSay: c(L.neverSay),
    questions: each(L.questions, (i) => ({
      key: `k${String(i).padStart(2, "0")}`.padEnd(60, "x"), label: c(L.questionLabel), type: "choice", options: each(L.questionOptions, option), required: false,
    })),
    voice: {
      ...VOICE, languageLock: false, bargeIn: false, noiseReduction: 10,
      keyTerms: each(L.keyTerms.items, () => c(L.keyTerms.chars)),
      pronunciations: each(L.pronunciations.items, () => ({ term: c(L.pronunciations.termChars), sayAs: c(L.pronunciations.sayAsChars) })),
    },
    advanced: {
      spokenName: c(L.spokenName), instructions: c(L.instructions), knowledge: c(L.knowledge),
      knowledgeUrls: each(L.knowledgeUrls, () => url + "é".repeat(L.knowledgeUrl - url.length)), speed: 10, creativity: 10, reactivity: 10,
    },
  });
}
