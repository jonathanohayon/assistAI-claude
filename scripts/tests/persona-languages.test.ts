// Spoken languages (Persona P4) + voice v2's ONE language rule:
// lib/persona/languages.ts. Every call's language block = the tenant's header
// line + tamara-voice languageRule (block B) in the prompt's language (fr),
// naming the supported languages; a call language outside fr / en / he keeps
// the text before voice v2. Mock data only.
// Run with:  npx tsx scripts/tests/persona-languages.test.ts

import assert from "node:assert/strict";

import { DEFAULT_PERSONA, LANGUAGES_TENANT_EDITABLE } from "../../lib/persona/contract";
import { inboundPersonaUpdates, outboundPersonaUpdates } from "../../lib/persona/store";
import {
  callSpokenLanguages,
  effectiveSpokenLanguages,
  inboundLanguageDirective,
  outboundLanguageBlock,
  withOutboundLanguages,
  PROMPT_LANGUAGE,
  supportedCallLanguages,
} from "../../lib/persona/languages";
import { languageRule } from "tamara-voice/engine";

// The receptionist directive BEFORE voice v2, copied verbatim (kept for a call language outside fr / en / he).
const TODAY = (label: string, code: string) => `LANGUE PAR DÉFAUT DU TENANT : ${label} (code: ${code}).
- Utilise cette langue UNIQUEMENT pour le tout premier message d'accueil.
- Dès que ton interlocuteur parle, détecte sa langue et réponds STRICTEMENT dans la sienne.
- S'il/elle bascule à une autre langue, suis-le/la immédiatement.`;
const RULE = (call: string, supported: string[], lock = false) => languageRule({ call, supported, lock, lang: "fr" });
const HEADER = (label: string, code: string) => `LANGUE PAR DÉFAUT DU TENANT : ${label} (code: ${code}).`;

assert.equal(PROMPT_LANGUAGE, "fr", "our prompts are French: the block is rendered in French (VP Q10)");
// No rule given (a caller that doesn't know the served engine): the call's own languages only, no lock.
assert.equal(inboundLanguageDirective("fr", []), `${HEADER("français", "fr")}\n${RULE("fr", ["fr"])}`);
assert.equal(inboundLanguageDirective("he", []), `${HEADER("hébreu", "he")}\n${RULE("he", ["he"])}`);
assert.equal(inboundLanguageDirective("en", []), `${HEADER("anglais (US)", "en")}\n${RULE("en", ["en"])}`);
// The old « détecte / suis-le/la immédiatement » rule is gone (absence), the header kept (presence control).
for (const l of ["fr", "he", "en"]) {
  const d = inboundLanguageDirective(l, []);
  assert.ok(d.startsWith("LANGUE PAR DÉFAUT DU TENANT : "), `${l}: the header line kept`);
  assert.ok(!d.includes("suis-le/la immédiatement") && !d.includes("détecte sa langue"), `${l}: the old rule is gone`);
}
assert.ok(TODAY("français", "fr").includes("suis-le/la immédiatement"), "presence control: the sensor sees the old rule");
// A call language outside fr / en / he: the text before voice v2.
assert.equal(inboundLanguageDirective("xx", []), TODAY("français", "xx"));
// The served rule: the engine's supported languages, the lock variant (with the VP's added sentence).
assert.equal(inboundLanguageDirective("fr", [], { supported: ["fr", "en", "he"], lock: false }), `${HEADER("français", "fr")}\n${RULE("fr", ["fr", "en", "he"])}`);
assert.match(inboundLanguageDirective("fr", [], { supported: ["fr", "en", "he"], lock: false }), /seulement vers : français, anglais, hébreu\./);
const locked = inboundLanguageDirective("he", [], { supported: ["he", "fr"], lock: true });
assert.equal(locked, `${HEADER("hébreu", "he")}\n${RULE("he", ["he", "fr"], true)}`);
assert.match(locked, /parle uniquement en hébreu pendant tout l'appel/);
assert.match(locked, /dis-lui une seule fois, poliment, que tu ne peux répondre qu'en hébreu, puis continue en hébreu\./);
// Outbound: the rule on EVERY call now (voice v2), appended to the instructions.
assert.equal(outboundLanguageBlock("fr", []), RULE("fr", ["fr"]));
assert.equal(withOutboundLanguages("Mock instructions", "fr", []), `Mock instructions\n\n${RULE("fr", ["fr"])}`);
assert.equal(withOutboundLanguages("Mock instructions", "fr", [], { supported: ["fr", "en", "he"], lock: false }), `Mock instructions\n\n${RULE("fr", ["fr", "en", "he"])}`);
// …outside fr / en / he with no list: no block (as before).
assert.equal(withOutboundLanguages("Mock instructions", "xx", []), "Mock instructions");
// The supported list: the persona list when set, else the served engine's, ∩ fr / en / he, call first.
assert.deepEqual(supportedCallLanguages("fr", [], ["fr", "en", "he"]), ["fr", "en", "he"]);
assert.deepEqual(supportedCallLanguages("he", [], ["fr", "en", "he"]), ["he", "fr", "en"]);
assert.deepEqual(supportedCallLanguages("fr", [], ["fr", "en", "es"]), ["fr", "en"], "∩ fr / en / he");
assert.deepEqual(supportedCallLanguages("fr", ["en"], ["fr", "en", "he"]), ["fr", "en"], "the persona's list wins");

// the stored list (P3) is what the prompts use
const stored = { ...DEFAULT_PERSONA, languages: ["he", "en"] };
assert.deepEqual(effectiveSpokenLanguages(stored), ["he", "en"]);
assert.deepEqual(effectiveSpokenLanguages(null), [], "never written → []");
assert.deepEqual(effectiveSpokenLanguages({ broken: true }), [], "invalid → []");
assert.deepEqual(effectiveSpokenLanguages(DEFAULT_PERSONA), [], "default persona → []");

// tenants can't set a non-empty list until the test call (admins can)
{
  assert.equal(LANGUAGES_TENANT_EDITABLE, false);
  const inRow = { agentName: "", primaryLanguage: "fr", greetingInstructions: "", aiDisclosureEnabled: true, aiDisclosureText: "", personaConfig: null };
  const outRow = { agentName: "Sarah", language: "fr", greeting: "", personaConfig: null };
  const set = { personaConfig: { languages: ["he"] } };
  for (const r of [inboundPersonaUpdates(set, inRow, false), outboundPersonaUpdates(set, outRow, false)]) {
    assert.ok(r && "error" in r);
    assert.deepEqual(r.error, { status: 403, body: { error: "admin_only", fields: ["languages"] } });
  }
  for (const r of [inboundPersonaUpdates(set, inRow, true), outboundPersonaUpdates(set, outRow, true)]) {
    assert.ok(r && !("error" in r) && r.persona.languages[0] === "he", "admins can");
  }
  // a tenant clearing the list, or saving other fields with an empty list, is fine
  assert.ok(!("error" in (inboundPersonaUpdates({ personaConfig: { languages: [] } }, inRow, false) ?? {})));
  assert.ok(!("error" in (inboundPersonaUpdates({ personaConfig: { name: "Tamara" } }, inRow, false) ?? {})));
}

// filled list (no served rule): the list named, the rest the rule's
{
  const d = inboundLanguageDirective("fr", ["he", "en"]);
  assert.equal(d, `${HEADER("français", "fr")}\n${RULE("fr", ["fr", "he", "en"])}`);
  assert.match(d, /seulement vers : français, hébreu, anglais\./);
  const o = withOutboundLanguages("Mock instructions", "he", ["fr"]);
  assert.equal(o, `Mock instructions\n\n${RULE("he", ["he", "fr"])}`);
  assert.match(o, /commence l'appel en hébreu\./);
}

// A call's spoken list (a connector agent's own language, lib/voice/engine.ts effectiveCallLanguage).
{
  // No list → none, whatever the call's language (no list block).
  for (const call of ["fr", "he", "en"]) assert.deepEqual(callSpokenLanguages([], "fr", call), []);
  // The account's own language → the list as is (today's).
  assert.deepEqual(callSpokenLanguages(["en"], "fr", "fr"), ["en"]);
  // Another call language → the account's language joins the list (never dropped, never doubled).
  assert.deepEqual(callSpokenLanguages(["en"], "fr", "en"), ["fr", "en"]);
  assert.deepEqual(callSpokenLanguages(["en"], "fr", "he"), ["fr", "en"]);
  // The directive then names ONE primary (the call's), the account's language still allowed.
  const d = inboundLanguageDirective("en", callSpokenLanguages(["he"], "fr", "en"));
  assert.match(d, /^LANGUE PAR DÉFAUT DU TENANT : anglais \(US\) \(code: en\)\./);
  assert.match(d, /commence l'appel en anglais\./);
  assert.match(d, /seulement vers : anglais, français, hébreu\./);
}

console.log("ALL PERSONA-LANGUAGES TESTS PASSED");
