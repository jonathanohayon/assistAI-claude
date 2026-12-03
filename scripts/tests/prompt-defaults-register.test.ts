// The built-in prompt texts (what an account with NO stored admin text gets)
// never address the caller as "tu" in a quoted example, and carry no wording
// of the first customer's beauty salon (skincare / waxing / treatment type,
// an unconditional "ask for or confirm the centre").
// Run with:  npx tsx scripts/tests/prompt-defaults-register.test.ts

import assert from "node:assert/strict";

import * as defaults from "../../lib/agent-prompt-defaults";
import { inboundSessionInstructions } from "../../lib/agent/session-instructions";
import { renderBusinessPromptBlock, sanitizeBusinessConfig } from "../../lib/business";
import { DEFAULT_GOAL_FRAMINGS } from "../../lib/campaigns/prompt";
import * as seedTexts from "../../lib/db/seed-texts";
import { DEMO_PERSONA, demoSessionOpening } from "../../lib/demo-instructions";
import { demoRegisterDirective } from "../../lib/demo-register";
import { neutralSeed } from "../../lib/neutral-seed";
import { PLANS } from "../../lib/plans";
import { REALTIME_INSTRUCTIONS, REALTIME_TOOLS } from "../../lib/realtime";
import { DEFAULT_SUMMARY_PROMPT } from "../../lib/summarize";

// ── The rules, as pure functions (tested on their own below) ──────────────

/**
 * Caller-facing examples: the text inside example quote marks (“…”, «…»,
 * "…"). Single quotes are not used: they collide with French apostrophes.
 */
function quotedExamples(text: string): string[] {
  const out: string[] = [];
  for (const re of [/“([^”]*)”/g, /«([^»]*)»/g, /"([^"\n]*)"/g]) {
    for (const m of text.matchAll(re)) out.push(m[1]!);
  }
  return out;
}

/** French second person singular (tu / te / toi / ton / ta / tes / t'). */
const TUTOIEMENT = /(?<!\p{L})(tu|te|toi|ton|ta|tes)(?!\p{L})|(?<!\p{L})t['’](?=\p{L})/iu;

/** Imperatives in the 2nd person singular commonly used in caller-facing examples. */
const TU_IMPERATIVE = /\b(dicte|laisse|permets|donne|dis|attends|écoute)-moi\b/iu;

function tutoiementInExamples(text: string): string[] {
  return quotedExamples(text).filter((q) => TUTOIEMENT.test(q) || TU_IMPERATIVE.test(q));
}

const SALON_WORDING = /skin ?care|waxing|treatment type|\bsoins?\b|épilation/i;
const UNCONDITIONAL_PLACE =
  /(ask for|demand\p{L}*)\s+(or|ou)\s+(confirm\p{L}*)\s+(the\s+|l['’]|le\s+|la\s+)?(desired\s+)?(cent(er|re)|place|location|adresse|lieu|établissement)/iu;

/** The business type of the first customer, in the built-in texts. */
const SALON = /\bsalons?\b/i;

/** The caller is not assumed to be a woman ("la cliente"). */
const CALLER_FEMININE = /\bclientes?\b/i;

/**
 * Hebrew caller-facing examples are gender-neutral: no singular "you"
 * (אתה, or the pronoun את: the object marker את is followed by ה / a name).
 */
const HE_SINGULAR_YOU = /(?<![\u0590-\u05FF])(אתה|את(?=\s+[\u0590-\u05FF])(?!\s+ה))(?![\u0590-\u05FF])/u;
function genderedHebrewExamples(text: string): string[] {
  return quotedExamples(text).filter((q) => /[\u0590-\u05FF]/u.test(q) && HE_SINGULAR_YOU.test(q));
}

function violations(name: string, text: string, opts: { allowSalon?: boolean } = {}): string[] {
  const out: string[] = [];
  for (const q of tutoiementInExamples(text)) out.push(`${name}: "tu" in a caller-facing example: "${q}"`);
  for (const q of genderedHebrewExamples(text)) out.push(`${name}: gendered Hebrew "you" in a caller-facing example: "${q}"`);
  const salon = text.match(SALON_WORDING);
  if (salon) out.push(`${name}: salon wording "${salon[0]}"`);
  const salonWord = opts.allowSalon ? null : text.match(SALON);
  if (salonWord) out.push(`${name}: "${salonWord[0]}"`);
  const feminine = text.match(CALLER_FEMININE);
  if (feminine) out.push(`${name}: caller called "${feminine[0]}"`);
  const place = text.match(UNCONDITIONAL_PLACE);
  if (place) out.push(`${name}: unconditional place question "${place[0]}"`);
  return out;
}

// ── The rules catch what they guard against ───────────────────────────────
assert.deepEqual(tutoiementInExamples('- "Donc tu veux X, c\'est bien ça ?" ✅'), ["Donc tu veux X, c'est bien ça ?"]);
assert.equal(tutoiementInExamples('"Excellent, dicte-moi ton message, je t\'écoute."').length, 1);
assert.equal(tutoiementInExamples("“Je regarde pour toi”").length, 1);
assert.equal(tutoiementInExamples("« Je te confirme »").length, 1);
assert.equal(tutoiementInExamples('"Laisse-moi vérifier"').length, 1);
// Instruction voice (unquoted "tu") and "vous" examples are fine.
assert.equal(tutoiementInExamples('Tu es la réceptionniste. Dis "Donc vous voulez X, c\'est bien ça ?"').length, 0);
assert.equal(tutoiementInExamples('"Très bien, dictez-moi votre message, je vous écoute."').length, 0);
assert.equal(tutoiementInExamples('"Un instant, je vérifie..." "Au revoir, à très vite !" "neuf heures et demie"').length, 0);
assert.ok(SALON_WORDING.test("Ask the treatment type (skincare or waxing)."));
assert.ok(SALON_WORDING.test("## Soins & tarifs"));
assert.ok(!SALON_WORDING.test("Si tu as besoin d'aide"), "besoin is not soin");
assert.ok(UNCONDITIONAL_PLACE.test("- Ask for or confirm the desired center"));
assert.ok(UNCONDITIONAL_PLACE.test("- Toujours demander ou confirmer l'adresse souhaitée"));
assert.ok(!UNCONDITIONAL_PLACE.test("If the business has SEVERAL places, ask which one the caller wants."));
assert.ok(SALON.test("la secrétaire vocale d'un salon (médical, beauté ou coiffure)"));
assert.ok(CALLER_FEMININE.test("tu t'adaptes à la cliente dès son premier mot"));
assert.ok(!CALLER_FEMININE.test('"for_client": "…", NUMÉRO DU CLIENT'), "masculine generic / JSON keys are not flagged");
assert.equal(genderedHebrewExamples('"תספר לי בבקשה איזה הודעה את רוצה להעביר?"').length, 1);
assert.equal(genderedHebrewExamples('"מה אתה צריך?"').length, 1);
assert.equal(genderedHebrewExamples('"אני איתך רגע כדי לנסח את ההודעה לפני שאאשר אותה איתך"').length, 0, "object marker את");
assert.equal(genderedHebrewExamples('"בבקשה, איזו הודעה תרצו להעביר?"').length, 0);

// ── Every built-in prompt text ────────────────────────────────────────────
const texts: Array<[string, string]> = [];

// Every string the defaults module exports (a new default is covered too).
for (const [k, v] of Object.entries(defaults)) if (typeof v === "string") texts.push([`agent-prompt-defaults.${k}`, v]);
assert.ok(texts.length >= 6, "the directive defaults were collected");

for (const lang of ["fr", "he", "en"]) {
  const s = neutralSeed(lang);
  texts.push([`neutral-seed.${lang}.instructions`, s.instructions], [`neutral-seed.${lang}.greeting`, s.greeting]);
  texts.push([`demo-opening.${lang}`, demoSessionOpening(lang)], [`demo-register.${lang}`, demoRegisterDirective(lang)]);
}
for (const [k, v] of Object.entries(seedTexts)) if (typeof v === "string") texts.push([`db/seed-texts.${k}`, v]);
texts.push(["demo-instructions.DEMO_PERSONA", DEMO_PERSONA], ["realtime.REALTIME_INSTRUCTIONS", REALTIME_INSTRUCTIONS]);
texts.push(["realtime.REALTIME_TOOLS", JSON.stringify(REALTIME_TOOLS)]);
// The post-call summarizer (used when no per-plan summary prompt is stored).
texts.push(["summarize.DEFAULT_SUMMARY_PROMPT", DEFAULT_SUMMARY_PROMPT]);
for (const [k, v] of Object.entries(DEFAULT_GOAL_FRAMINGS)) texts.push([`campaigns.DEFAULT_GOAL_FRAMINGS.${k}`, v]);

// The company-sheet block, with a mock business that has places and services.
const hours = Object.fromEntries(["mon", "tue", "wed", "thu", "fri", "sat", "sun"].map((d) => [d, { open: d !== "sat", openTime: "09:00", closeTime: "18:00" }]));
const business = sanitizeBusinessConfig({
  identity: { name: "Mock Business", tagline: "", email: "" },
  centres: [
    { id: "c1", name: "Mock Place One", address: "1 Mock Street", hours },
    { id: "c2", name: "Mock Place Two", address: "2 Mock Street", hours },
  ],
  services: [{ id: "s1", name: "Mock Service", durationMinutes: 45, priceILS: 100, centreIds: "all", description: "" }],
  centresRules: "",
});
texts.push(["business.renderBusinessPromptBlock", renderBusinessPromptBlock(business)]);

// The whole receptionist prompt of an account with no stored admin text:
// every directive falls back to its DEFAULT_* (lib/settings.ts readByPlanMap),
// the persona is the neutral seed, for each plan and seed language.
const byPlan = <T>(v: T) => Object.fromEntries(PLANS.map((p) => [p.key, v]));
const directives = {
  globalByPlan: byPlan(""),
  spokenTimeByPlan: byPlan(defaults.DEFAULT_SPOKEN_TIME_DIRECTIVE),
  spokenPhoneByPlan: byPlan(defaults.DEFAULT_SPOKEN_PHONE_DIRECTIVE),
  hangupByPlan: byPlan(defaults.DEFAULT_HANGUP_DIRECTIVE),
  configBlocksByPlan: byPlan(defaults.DEFAULT_CONFIG_BLOCKS_DIRECTIVE),
  blockOrderByPlan: byPlan([...defaults.DEFAULT_PROMPT_BLOCK_ORDER] as string[]),
  capabilitiesByPlan: byPlan(defaults.DEFAULT_CAPABILITIES_DIRECTIVE),
};
for (const p of PLANS) {
  for (const lang of ["fr", "he", "en"]) {
    const seed = neutralSeed(lang);
    const full = inboundSessionInstructions({
      config: { inheritAdminGlobals: true, primaryLanguage: lang, personaConfig: null, business, instructions: seed.instructions, knowledge: null },
      planKey: p.key,
      directives,
      capabilities: { calendar: true, crm: true, orders: true },
    });
    assert.match(full, /RESPECT DES ÉTAPES DU WORKFLOW/, "the defaults are in the assembled prompt");
    texts.push([`inbound prompt (${p.key}, ${lang})`, full]);
  }
}

// The dev seed's business is the fictional "Demo Salon" (dev-seed-neutral.test.ts): only its "salon" word is allowed.
const found = texts.flatMap(([name, text]) => violations(name, text, { allowSalon: name.startsWith("db/seed-texts.") }));
assert.deepEqual(found, [], `built-in prompt texts break the register / salon rules:\n${found.join("\n")}`);

console.log(`prompt-defaults-register: ok (${texts.length} texts)`);
