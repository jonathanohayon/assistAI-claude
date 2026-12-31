// The success rule of the call-centres app's campaigns: the examples shared
// with the app, then who reads it. Mock data only.
// Run with:  npx tsx scripts/tests/call-centres-success-rule.test.ts

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

import { campaignCall, type CampaignCallInput } from "../../lib/agent/session-config/campaign-call";
import type { CallPurpose, Language } from "../../lib/call-centres-api/agent-input";
import { newWindow } from "../../lib/call-centres-api/campaign-window";
import { PURPOSE_DEFAULTS } from "../../lib/call-centres-api/purpose-defaults";
import { appliedRule, keptRule, SALE_WITHOUT_QUESTIONS, successRuleOf } from "../../lib/call-centres-api/success-rule";

type Step = { at: string; agentText: string; agentLanguage: Language; hasQuestions: boolean; rule: string };
type Shared = {
  purpose: CallPurpose;
  withQuestions: Record<Language, string>;
  withoutQuestions: Record<Language, string>;
  cases: { name: string; language: Language; stored: string; hasQuestions: boolean; rule: string }[];
  pauses: { name: string; steps: Step[] }[];
};
const text = readFileSync(new URL("./fixtures/call-centres-success-rule.json", import.meta.url));
assert.equal(createHash("sha256").update(text).digest("hex"), "e12479c162bfd2415bf6c58aca6daaff762b545b0b5f0d05ac2d367bf5dd73e8");
const shared = JSON.parse(text.toString("utf8")) as Shared;
assert.deepEqual([shared.cases.length, shared.pauses.length], [33, 23]);
const { purpose } = shared;

// The texts are the app's, word for word.
assert.deepEqual(SALE_WITHOUT_QUESTIONS, shared.withoutQuestions);
for (const language of ["fr", "en"] as const) assert.equal(PURPOSE_DEFAULTS[language][purpose].successRule, shared.withQuestions[language]);
assert.equal(createHash("sha256").update(`${SALE_WITHOUT_QUESTIONS.fr}\n${SALE_WITHOUT_QUESTIONS.en}`, "utf8").digest("hex"), "c322201c4811361c27e1136c4b8100c51b3d28ca6f0d0fb033f57f1e6c983a82");

for (const { name, language, stored, hasQuestions, rule } of shared.cases) assert.equal(appliedRule(keptRule({ language, purpose, successRule: stored }), hasQuestions), rule, `${name}, ${language}`);

// The shared pauses, one step after another.
for (const { name, steps } of shared.pauses) {
  let kept = "";
  for (const { at, agentText, agentLanguage, hasQuestions, rule } of steps) {
    if (at.startsWith("started") || at.startsWith("resumed")) kept = keptRule({ language: agentLanguage, purpose, successRule: agentText });
    assert.equal(appliedRule(kept, hasQuestions), rule, `${name}: ${at}`);
  }
}

// The other purposes: their default, or the owner's words, whatever the questions.
for (const other of ["confirm_or_remind", "survey", "other"] as const) {
  for (const language of ["fr", "en"] as const) {
    const byDefault = PURPOSE_DEFAULTS[language][other].successRule;
    for (const hasQuestions of [true, false]) {
      assert.equal(appliedRule(keptRule({ language, purpose: other, successRule: " " }), hasQuestions), byDefault);
      assert.equal(appliedRule(keptRule({ language, purpose: other, successRule: "Un oui." }), hasQuestions), "Un oui.");
    }
  }
}

// What a call is told, for a campaign of the app and for any other one.
{
  const long = shared.withQuestions.fr;
  const told = (window: unknown, questions: unknown[]) => {
    const campaign = { goalPreset: "custom", objective: "Mock.", successCriteria: long, extractionSchema: questions, callWindow: window } as unknown as CampaignCallInput["campaign"];
    const { persona } = campaignCall({ campaign, agent: null, contact: { contactName: "", phoneNumber: "", vars: {} }, accountSheet: null, framings: {} });
    assert.equal(persona.successCriteria, successRuleOf(campaign));
    return persona.successCriteria;
  };
  const app = newWindow({ days: [1], windows: [] });
  assert.deepEqual([told(app, []), told(app, [{}]), told({}, []), told({ app: "other" }, [])], [shared.withoutQuestions.fr, long, long, long]);
}
console.log("ALL CALL-CENTRES SUCCESS-RULE TESTS PASSED");
