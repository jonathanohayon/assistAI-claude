// The coffee shop as ONE plain text: what the admin finds in the box before anything is saved. Generated from the
// scripted sample's own data (lib/sample-agent-coffee.ts), so the two never disagree. Pure.
import { BARISTA, GREETING, MACHINES, RECIPE, SHOP } from "@/lib/sample-agent-coffee";

/** The scripted answers end with a question to the caller: not a fact, so not in the text. */
const withoutLastQuestion = (s: string) => s.replace(/\s*[^.!?]*\?\s*$/, "").trim();
const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

export function coffeeText(): string {
  const machines = MACHINES.map((m) => {
    const why = Object.values(m.why).map((w) => w.fr);
    return [
      `${capital(m.name.fr)} : ${m.price} euros`,
      `- C'est ${m.kind.fr}, ${m.suits.fr}.`,
      ...[...new Set([...m.facts.map((f) => f.fr), ...why])].map((f) => `- ${capital(f)}.`),
    ].join("\n");
  });
  return [
    SHOP.fr,
    "Spécialiste fictif des machines à café. C'est un exemple : rien n'est vendu ni enregistré.",
    GREETING.fr,
    "",
    "NOS MACHINES (prix en euros)",
    "",
    machines.join("\n\n"),
    "",
    "CONSEILS CAFÉ",
    "",
    ...[RECIPE.fr, ...Object.values(BARISTA).map((b) => b.answer.fr)].map((a) => `- ${withoutLastQuestion(a)}`),
  ].join("\n");
}
