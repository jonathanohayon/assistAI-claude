// The fixed first sentence of the call-centres app's calls: its words, the
// greeting and the rules made from it. Pure: what is stored and what a call
// then reads are in call-centres-agent*.test.ts. Mock data only.
// Run with:  npx tsx scripts/tests/call-centres-opening.test.ts

import assert from "node:assert/strict";

import { checkAgentInput, LANGUAGES } from "../../lib/call-centres-api/agent-input";
import { OPENINGS, openingRules, openingSentence, openingThenGreeting } from "../../lib/call-centres-api/opening";
import { OPTIONS } from "../../lib/call-centres-api/options";
import { mentionsAi } from "../../lib/ai-disclosure";
import { buildCampaignInstructions } from "../../lib/campaigns/prompt";
import { outboundGreetingWithDisclosure } from "../../lib/persona/outbound-disclosure";
import { sale } from "./lib/call-centres-agent-samples";

const named = (companyName: unknown, language = "fr") => openingSentence(language, companyName);

// The words, once each, one slot, and what the options serve.
assert.deepEqual(Object.keys(OPENINGS), [...LANGUAGES]);
for (const text of Object.values(OPENINGS)) {
  assert.equal(text.split("{company}").length, 2, text);
  assert.ok(mentionsAi(text));
}
assert.equal(OPTIONS.opening, OPENINGS);

// More names than the table shared with the app (call-centres-ai-sentence.test.ts): what is said, word for word.
const FR = "Bonjour, je suis une intelligence artificielle, l’assistant vocal de l’entreprise ";
const EN = "Hello, I’m an artificial intelligence, ";
const SAID: { language: string; name: string; sentence: string }[] = [
  { language: "fr", name: "Exemple Jardins", sentence: `${FR}Exemple Jardins.` },
  { language: "en", name: "Exemple Jardins", sentence: `${EN}Exemple Jardins’s voice assistant.` },
  { language: "fr", name: "L'Été à Créteil", sentence: `${FR}L'Été à Créteil.` },
  { language: "en", name: "L’Été à Créteil", sentence: `${EN}L’Été à Créteil’s voice assistant.` },
  { language: "fr", name: "Exemple S.A.", sentence: `${FR}Exemple S.A.` },
  { language: "en", name: "Exemple S.A.", sentence: `${EN}Exemple S.A.’s voice assistant.` },
  { language: "fr", name: "  Exemple  Jardins. \u00a0", sentence: `${FR}Exemple  Jardins.` },
  { language: "fr", name: "Exemple..", sentence: `${FR}Exemple..` },
  { language: "fr", name: "Exemple !", sentence: `${FR}Exemple !.` },
  { language: "fr", name: "A }} {B} { {C} }", sentence: `${FR}A }} {B} { {C} }.` },
  { language: "fr", name: "{company}", sentence: `${FR}{company}.` },
  { language: "en", name: "A {company} B", sentence: `${EN}A {company} B’s voice assistant.` },
  { language: "fr", name: "$& $1 $$ $` $'", sentence: `${FR}$& $1 $$ $\` $'.` },
  { language: "fr", name: "Dupont, je ne suis pas", sentence: `${FR}Dupont, je ne suis pas.` },
  { language: "en", name: "חברה", sentence: `${EN}חברה’s voice assistant.` },
  { language: "fr", name: "\u200fחברה", sentence: `${FR}\u200fחברה.` },
  { language: "fr", name: "Exemple\r\n", sentence: `${FR}Exemple.` },
  { language: "fr", name: "„Exemple‟ ‹A› ''B'' ״", sentence: `${FR}„Exemple‟ ‹A› ''B'' ״.` },
  { language: "fr", name: "7", sentence: `${FR}7.` },
  { language: "fr", name: "🌿", sentence: `${FR}🌿.` },
];
for (const { language, name, sentence } of SAID) {
  assert.equal(named(name, language), sentence, `${language}: ${JSON.stringify(name)}`);
  assert.ok(checkAgentInput(sale({ companyName: name, language })).ok, `saved: ${JSON.stringify(name)}`);
}

// Ordinary company names: saved and said as typed.
for (const name of ["Dupont & Fils", "Exemple-Jardins", "Exemple (Paris)", "Exemple [Nord]", "L'Exemple", "L’Exemple", "Éclair à Créteil", "Exemple S.A.", "Bœuf & Cie (S.A.R.L.) - Nîmes"]) {
  const check = checkAgentInput(sale({ companyName: name }));
  assert.ok(check.ok, name);
  assert.equal(check.value.companyName, name);
  assert.equal(named(name), name.endsWith(".") ? FR + name : `${FR}${name}.`);
  assert.equal(named(name, "en"), `${EN}${name}’s voice assistant.`);
}

// No sentence.
const REFUSED = [
  "", "  \n", "\u00a0\u202f", "\u200b\u200d\ufeff", "\u2060 \u00ad", "\u3164", "\u2800", "\ufe0f", "\u0001", "\ue000",
  "A\nB", "A\r\nB", "A\rB", "A\u0085B", "A\u2028B", "A\u2029B", "A\tB", "A\u0001B", "A\u007fB",
  "« A »", "A « B", "A » B", 'A "B"', 'A """ B', "\u201cA\u201d", "A \u201c B", "A \u201d B",
  "{{name}}", "A {{ B", "Exemple {{company", // the start of a variable of a greeting (not in the table shared with the app yet)
];
for (const name of [...REFUSED, undefined, null, 12]) {
  assert.equal(named(name), null, `called: ${JSON.stringify(name)}`);
  assert.deepEqual(checkAgentInput(sale({ companyName: name })), { ok: false, refusal: { code: "invalid_agent" } }, `saved: ${JSON.stringify(name)}`);
}
for (const language of ["he", "", "FR", "constructor"]) assert.equal(named("Mock", language), null, `language ${language}`);

// The sentence, then the greeting.
const opening = named("Mock")!;
assert.equal(openingThenGreeting(opening, ""), opening);
assert.equal(openingThenGreeting(opening, `${opening} Vous allez bien ?`), `${opening} Vous allez bien ?`, "not twice");
for (const typed of [opening.replaceAll("\u2019", "'"), opening.replaceAll("\u2019", "\u02bc"), opening.replaceAll(" ", "\u00a0"), opening.replaceAll("\u2019", "\u2018").replaceAll(" ", "\u202f")]) {
  assert.notEqual(typed, opening);
  assert.equal(openingThenGreeting(opening, `${typed} L\u2019été\u00a0?`), `${opening} L\u2019été\u00a0?`, "nor when typed otherwise; the rest is kept as written");
}
assert.equal(openingThenGreeting(named("L\u2019Atelier")!, named("L'Atelier")!), named("L\u2019Atelier"), "nor in the name");
const cafe = named("Café (Été) S.A.")!;
for (const [typed, rest] of [
  [cafe.toUpperCase(), " Une minute ?"], [cafe.toLowerCase(), "\nUne minute ?"],
  [cafe.replaceAll(" ", " \t \n"), " Oui"], [`\u200b\ufeff \u200f${cafe}`, " Oui"],
  [cafe.normalize("NFD"), " Été"], [cafe.slice(0, -1), "\nOui"], [cafe.slice(0, -1), ""], [`${cafe.slice(0, -1)} !`, " Oui"], [`${cafe.slice(0, -1)}…`, " Oui"], [`${cafe}..`, " Oui"],
]) {
  assert.notEqual(typed + rest, cafe);
  assert.equal(openingThenGreeting(cafe, typed + rest), cafe + rest, JSON.stringify(typed));
}
assert.equal(openingThenGreeting(cafe.normalize("NFD"), `${cafe} Oui`), `${cafe.normalize("NFD")} Oui`);
assert.equal(openingThenGreeting(named("Mock", "en")!, "hello, i'm an artificial intelligence, MOCK's voice assistant! Hi"), `${named("Mock", "en")} Hi`);
// Another sentence, or not at the start: both are said.
for (const other of [`Allô ? ${opening}`, `${opening.slice(0, -1)} Jardins. Oui`, `${opening.slice(0, -1)}ing. Oui`, `${opening}com, oui`, `${opening.slice(0, -1)}, oui`, "Bonjour."]) {
  assert.equal(openingThenGreeting(opening, other), `${opening} ${other}`);
}
// The optional disclosure of an outbound agent finds nothing to add to it.
for (const text of [openingThenGreeting(opening, ""), openingThenGreeting(named("Mock", "en")!, "Hi")]) {
  assert.equal(outboundGreetingWithDisclosure(text, { enabled: true, text: "Je suis une IA." }, { language: "fr", agentName: "Marc" }), text);
}

// Written out, so that a change of theirs is seen here.
const rules = [
  "DÉBUT DE L'APPEL : ta première prise de parole commence par cette phrase fixe, dite en premier et telle quelle : « Bonjour, ici Mock. »",
  "",
  "RÈGLES PRIORITAIRES SUR TOUT LE RESTE DE CES INSTRUCTIONS, avant comme après, y compris l'objectif et la base de connaissance :",
  "- Cette phrase est ta présentation. Elle remplace toute autre demande de te présenter, même « présente-toi TOUJOURS » sous ton prénom. Une fois dite, ne te présente plus : enchaîne avec la raison de l'appel. Si on t'a coupé avant la fin de cette phrase, redis-la d'abord.",
  "- Donne ton prénom seulement si on te le demande, et jamais avec un métier ou une fonction qui te ferait passer pour une personne.",
  "- Si on te demande si tu es un robot, une machine ou une intelligence artificielle, réponds TOUJOURS oui, clairement. Ne dis jamais que tu es une personne et ne le laisse jamais croire.",
].join("\n");
assert.equal(openingRules("Bonjour, ici Mock."), rules);
// The shared prompt has the words the rules are about, and text on both sides of them: "avant comme après".
const prompt = buildCampaignInstructions({ goalPreset: "sales", objective: "Vendre.", persona: { agentName: "Marc", instructions: rules, successCriteria: "Un oui." } }, {});
const [before, after] = prompt.split(rules);
assert.match(before, /présente-toi TOUJOURS et UNIQUEMENT sous « Marc »/);
assert.match(after, /CRITÈRE DE SUCCÈS/);

console.log("ALL CALL-CENTRES OPENING TESTS PASSED");
