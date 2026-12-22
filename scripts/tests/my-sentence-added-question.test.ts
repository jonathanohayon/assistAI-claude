// « Ma phrase »: the recorded greeting adds a question to an owner's sentence that does not end with one.
// The settings show it apart from the owner's words, and only when the server says the recording is played.
// Run with:  npx tsx scripts/tests/my-sentence-added-question.test.ts
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { NextIntlClientProvider } from "next-intl";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { PersonaPanel } from "../../app/[locale]/dashboard/config/persona-panel";
import { addedQuestion, heardGreeting } from "../../components/bricks/persona/persona-ui";
import { effectiveGreeting } from "../../lib/ai-disclosure";
import { buildOpenerText } from "../../lib/opener";
import { DEFAULT_PERSONA, type Persona } from "../../lib/persona/contract";

type Lang = Persona["primaryLanguage"];
const P = (text: string, primaryLanguage: Lang = "fr", over: Partial<Persona> = {}): Persona => ({ ...DEFAULT_PERSONA, name: "Tamara", primaryLanguage, greeting: { mode: "custom", text }, ...over });
const OFF = { aiDisclosure: { enabled: false, text: "" } };

// What the page shows (the sentence, then the question) = what the recording says, whatever the sentence.
const SENTENCES = ["Demo Salon, à votre écoute.", "  Demo Salon  ", "Bonjour ! Que puis-je faire ?", "Ici Demo Salon, « je vous écoute ? » ", "Comment allez-vous ? Ici Demo Salon.", "Je suis une IA.", "שלום, הגעתם לסלון.", "Hello.", ""];
let added = 0;
for (const l of ["fr", "en", "he"] as const) {
  for (const text of SENTENCES) {
    for (const over of [{}, OFF]) {
      const p = P(text, l, over);
      const cfg = { greetingInstructions: text, agentName: p.name, primaryLanguage: l, aiDisclosureEnabled: p.aiDisclosure.enabled, aiDisclosureText: "" };
      const recorded = buildOpenerText(effectiveGreeting(cfg, "Demo Salon"), l);
      const heard = heardGreeting(p, "inbound", { businessName: "Demo Salon" });
      const q = addedQuestion(heard, l);
      if (q) added++;
      assert.equal([heard?.trim() ?? "", q].filter(Boolean).join(" "), recorded, `${l} « ${text} »`);
    }
  }
}
assert.ok(added > 20, `a question added in ${added} cases`);
assert.equal(addedQuestion(heardGreeting(P("Bonjour ! Que puis-je faire ?", "fr", OFF), "inbound"), "fr"), null, "its own question: nothing added");
assert.equal(addedQuestion("Comment allez-vous ? Ici Demo Salon.", "fr"), "Comment puis-je vous aider ?", "a question, but not at the end");
assert.equal(addedQuestion(null, "fr"), null);

// The page.
const html = (l: Lang, persona: Persona, recordedGreeting?: unknown) =>
  renderToStaticMarkup(
    createElement(
      NextIntlClientProvider,
      { locale: l, messages: JSON.parse(readFileSync(`messages/${l}.json`, "utf8")), timeZone: "UTC" } as never,
      createElement(PersonaPanel, { form: { business: { identity: { name: "Demo Salon" } } }, persona, onPersonaChange: () => {}, onAddBusinessName: () => {}, isAdmin: false, ...(recordedGreeting === undefined ? {} : { recordedGreeting }) } as never),
    ),
  );
const QUESTION = { fr: "Comment puis-je vous aider ?", en: "How can I help you?", he: "איך אפשר לעזור?" };
for (const l of ["fr", "en", "he"] as const) {
  const mine = P("Demo Salon.", l);
  const shown = html(l, mine, true);
  const block = /<div[^>]*data-added-question[^>]*>(.*?)<\/div>/.exec(shown)?.[1] ?? "";
  const note = JSON.parse(readFileSync(`messages/${l}.json`, "utf8")).PersonaBrick.addedQuestion as string;
  assert.ok(block.includes(QUESTION[l]) && block.replaceAll("&#x27;", "'").includes(note), `${l}: the question and who adds it`);
  assert.equal(shown.split(QUESTION[l]).length, 2, `${l}: said once, never inside the owner's words`);
  assert.match(shown, /<textarea[^>]*>Demo Salon\.<\/textarea>/, `${l}: the owner's text as typed`);
  // No, missing or unreadable → the page exactly as before.
  const before = html(l, mine);
  assert.ok(!before.includes("data-added-question") && !before.includes(QUESTION[l]));
  for (const no of [false, null, "true", 1]) assert.equal(html(l, mine, no), before, `${l}: ${JSON.stringify(no)}`);
  assert.equal(shown.replace(/<div[^>]*data-added-question.*?<\/div>/, ""), before, `${l}: nothing else changes`);
  // Nothing to add: its own question, or « Automatique » (which already ends with one).
  for (const p of [P("Demo Salon ?", l, OFF), P("Demo Salon.", l, { greeting: { mode: "auto", text: "Demo Salon." } }), P("", l), P("", l, OFF)]) assert.equal(html(l, p, true), html(l, p), `${l}: nothing added`);
}

// The settings page hands over the saved answer, and takes the new one after a save.
const form = readFileSync("app/[locale]/dashboard/config-form.tsx", "utf8");
assert.match(form, /recordedGreeting=\{recordedGreeting\}/);
assert.match(form, /setRecordedGreeting\(saved\?\.recordedGreeting === true\)/);
console.log("ALL MY-SENTENCE-ADDED-QUESTION TESTS PASSED");
