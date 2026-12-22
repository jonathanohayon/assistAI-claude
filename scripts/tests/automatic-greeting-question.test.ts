// « Automatique » is ONE text, live, recorded and in the settings: the recorded one, which always ended with a
// question. Its characters, so its recording's key, do not change (no new paid recording).
// Run with:  npx tsx scripts/tests/automatic-greeting-question.test.ts
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { heardGreeting } from "../../components/bricks/persona/persona-ui";
import { effectiveGreeting } from "../../lib/ai-disclosure";
import { buildOpenerText, openerHash } from "../../lib/opener";
import { personaFromInbound } from "../../lib/persona/adapters";

const cfg = (primaryLanguage: string, over: { greetingInstructions?: string; aiDisclosureText?: string; aiDisclosureEnabled?: boolean; agentName?: string } = {}) => ({
  greetingInstructions: "", agentName: "Tamara", aiDisclosureEnabled: true, aiDisclosureText: "", ...over, primaryLanguage,
});
const settings = (c: ReturnType<typeof cfg>) => heardGreeting(personaFromInbound(c), "inbound", { businessName: "Demo Salon" });

// The recordings' texts before this change, typed out: the same characters now, with the same key.
const RECORDED: [string, string, string][] = [
  ["fr", "Tamara", "Bonjour, vous êtes chez Demo Salon, je suis Tamara, une intelligence artificielle. Comment puis-je vous aider ?"],
  ["en", "Tamara", "Hello, you've reached Demo Salon, I'm Tamara, an AI assistant. How can I help you?"],
  ["he", "Tamara", "שלום, הגעתם לDemo Salon, כאן Tamara, בינה מלאכותית. איך אפשר לעזור?"],
  ["fr", "", "Bonjour, vous êtes chez Demo Salon, vous parlez à une intelligence artificielle. Comment puis-je vous aider ?"],
];
for (const [l, agentName, text] of RECORDED) {
  const c = cfg(l, { agentName });
  const live = effectiveGreeting(c, "Demo Salon");
  assert.equal(live, text, `${l}: live`);
  assert.equal(buildOpenerText(live, l), text, `${l}: recorded, one question only`);
  assert.equal(openerHash(buildOpenerText(live, l)), openerHash(text), `${l}: the same key`);
  assert.equal(settings(c), text, `${l}: the settings`);
}

// The owner's own AI announcement without a greeting: the question too, unless it already asks one.
const own = "Vous parlez à une intelligence artificielle.";
assert.equal(effectiveGreeting(cfg("fr", { aiDisclosureText: own }), ""), `${own} Comment puis-je vous aider ?`);
for (const asks of ["Ici une IA, que puis-je faire ?", "Ici une IA, « je vous écoute ? »"]) assert.equal(effectiveGreeting(cfg("fr", { aiDisclosureText: asks }), ""), asks);

// « Ma phrase » is never completed here, and with the announcement off « Automatique » stays empty.
const mine = "Demo Salon, à votre écoute.";
assert.equal(effectiveGreeting(cfg("fr", { greetingInstructions: mine, aiDisclosureEnabled: false }), ""), mine);
assert.equal(effectiveGreeting(cfg("fr", { greetingInstructions: mine }), ""), `${mine} Je suis Tamara, une intelligence artificielle.`);
assert.equal(effectiveGreeting(cfg("fr", { aiDisclosureEnabled: false }), ""), "");
assert.doesNotMatch(readFileSync("lib/opening-question.ts", "utf8"), /^import /m, "shared with the browser");
console.log("ALL AUTOMATIC-GREETING-QUESTION TESTS PASSED");
