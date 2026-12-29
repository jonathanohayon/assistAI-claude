// The fixed opening of the call-centres app's calls, and the proof that no
// other account's outbound texts moved. Pure: the real routes are in
// call-centres-opening-db.test.ts. Mock data only.
// Run with:  npx tsx scripts/tests/call-centres-opening.test.ts

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { outboundSessionInstructions } from "../../lib/agent/session-instructions";
import { LANGUAGES } from "../../lib/call-centres-api/agent-input";
import { OPENINGS, openingRules, openingSentence, openingThenGreeting } from "../../lib/call-centres-api/opening";
import { OPTIONS } from "../../lib/call-centres-api/options";
import { mentionsAi } from "../../lib/ai-disclosure";
import { GOAL_PRESETS } from "../../lib/campaigns/constants";
import { outboundGreetingWithDisclosure } from "../../lib/persona/outbound-disclosure";
import { promptDigests } from "./fixtures/outbound-prompt-cases";

const ME = "account-1";
const agent = (over: { userId?: string; language?: string; mission?: unknown } = {}) => ({
  userId: ME, language: "fr", mission: { version: 1, app: "call-centres", companyName: "Exemple Jardins" }, ...over,
});
const named = (companyName: unknown, language = "fr") => openingSentence(ME, agent({ language, mission: { version: 1, app: "call-centres", companyName } }));

// Every other account: the texts of before, for every preset, language, greeting and disclosure.
assert.deepEqual(promptDigests(), JSON.parse(readFileSync("scripts/tests/fixtures/outbound-prompt-digests.json", "utf8")));

// The words, once each, one slot, and what the options serve.
assert.deepEqual(Object.keys(OPENINGS), [...LANGUAGES]);
for (const text of Object.values(OPENINGS)) {
  assert.equal(text.split("{company}").length, 2, text);
  assert.ok(mentionsAi(text));
}
assert.equal(OPTIONS.opening, OPENINGS);
assert.equal(named("Exemple Jardins"), "Bonjour, je suis l'assistant vocal de l'entreprise Exemple Jardins, une intelligence artificielle.");
assert.equal(named("Exemple Jardins", "en"), "Hello, I'm Exemple Jardins's voice assistant, an artificial intelligence.");

// A name is plain text, exactly as saved.
for (const name of ["$& $1 $$ $` $'", "{company}", "{{name}} {{phone}}", " A  B ", "\\n «»\"", "חברה", "7", "🌿", "\u200fחברה"]) {
  assert.equal(named(name), `Bonjour, je suis l'assistant vocal de l'entreprise ${name}, une intelligence artificielle.`);
}

// No sentence: no call.
for (const name of [undefined, null, "", "  \n", "\u00a0\u202f", "\u200b\u200d\ufeff", "\u2060 \u00ad", "\u3164", "\u2800", "\ufe0f", 12]) assert.equal(named(name), null, `name ${String(name)}`);
for (const language of ["he", "", "FR", "constructor"]) assert.equal(named("Mock", language), null, `language ${language}`);
assert.equal(openingSentence(ME, null), null, "no agent");
assert.equal(openingSentence(ME, agent({ userId: "account-2" })), null, "another account's agent");
for (const mission of [null, { companyName: "Mock" }, { app: "other", companyName: "Mock" }]) assert.equal(openingSentence(ME, agent({ mission })), null, "not an app agent");

// The sentence, then the greeting; whatever the optional disclosure says.
const opening = named("Mock")!;
assert.equal(openingThenGreeting(opening, ""), opening);
assert.equal(openingThenGreeting(opening, `${opening} Vous allez bien ?`), `${opening} Vous allez bien ?`, "not twice");
for (const typed of [opening.replaceAll("'", "\u2019"), opening.replaceAll("'", "\u02bc"), opening.replaceAll(" ", "\u00a0"), opening.replaceAll("'", "\u2018").replaceAll(" ", "\u202f")]) {
  assert.notEqual(typed, opening);
  assert.equal(openingThenGreeting(opening, `${typed} L\u2019été\u00a0?`), `${opening} L\u2019été\u00a0?`, "nor when typed otherwise; the rest is kept as written");
}
assert.equal(openingThenGreeting(named("L\u2019Atelier")!, named("L'Atelier")!), named("L\u2019Atelier"), "nor in the name");
for (const d of [{ enabled: false, text: "" }, { enabled: true, text: "Je suis une IA." }]) {
  for (const greeting of ["Bonjour ! Vous avez une minute ?", "Je suis une intelligence artificielle, un robot."]) {
    assert.equal(outboundGreetingWithDisclosure(greeting, { ...d, opening }, { language: "fr", agentName: "Marc" }), `${opening} ${greeting}`);
  }
}

// The instructions: no order to introduce itself by its first name only, and the rules last.
for (const goalPreset of GOAL_PRESETS) {
  for (const baseGreeting of ["", "Bonjour !"]) {
    const text = outboundSessionInstructions({
      campaign: { goalPreset, objective: "Vendre.", persona: { agentName: "Marc", instructions: "Présente-toi par ton prénom.", knowledge: "Fiche.", successCriteria: "Un oui." } },
      contact: { contactName: "{{phone}}" }, framings: undefined, primaryLanguage: "fr", spokenLanguages: ["en"], baseGreeting,
      disclosure: { enabled: true, text: "Je suis une IA.", opening },
    });
    assert.ok(text.endsWith(`\n\n${openingRules(opening)}`), goalPreset);
    assert.match(text, /^Ton prénom est Marc\. Tu es un assistant vocal, une intelligence artificielle/);
    assert.doesNotMatch(text, /présente-toi TOUJOURS|ANNONCE IA/);
  }
}
const rules = openingRules(opening);
for (const said of ["ne te présente plus", "Donne ton prénom seulement si on te le demande", "réponds TOUJOURS oui"]) assert.ok(rules.includes(said), said);

console.log("ALL CALL-CENTRES OPENING TESTS PASSED");
