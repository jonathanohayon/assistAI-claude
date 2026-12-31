// The rule a campaign's calls are judged on. Pure.
//
// A campaign keeps its agent's text. When that text is today's default for a
// sale, the rule also depends on the campaign's own questions: without any,
// it doesn't speak of them. So it is worked out each time it is read.
// Shared examples: scripts/tests/fixtures/call-centres-success-rule.json.

import type { Campaign } from "@/lib/db/schema";

import type { Language } from "./agent-input";
import type { Agent } from "./agent-row";
import { isAppWindow } from "./campaign-window";
import { PURPOSE_DEFAULTS } from "./purpose-defaults";

/** The default for a sale without a question, copied word for word from the call-centres app. */
export const SALE_WITHOUT_QUESTIONS: Record<Language, string> = {
  fr: "L’appel est réussi quand la personne se dit intéressée.",
  en: "The call is a success when the person says they are interested.",
};

const saleDefault = (language: Language) => PURPOSE_DEFAULTS[language].sell_or_qualify.successRule;
/** The language of a sale's default, or null for any other text: that one is the owner's. */
const defaultIn = (text: string): Language | null => (["fr", "en"] as const).find((language) => saleDefault(language) === text) ?? null;

/** The text a campaign takes from its agent: a default is written in the agent's language. */
export function keptRule({ language, purpose, successRule }: Pick<Agent, "language" | "purpose" | "successRule">): string {
  const text = successRule.trim();
  return text === "" || (purpose === "sell_or_qualify" && defaultIn(text)) ? PURPOSE_DEFAULTS[language][purpose].successRule : successRule;
}

export function appliedRule(kept: string, hasQuestions: boolean): string {
  const language = hasQuestions ? null : defaultIn(kept);
  return language ? SALE_WITHOUT_QUESTIONS[language] : kept;
}

/** The rule of any campaign, by its row: only the app's is worked out. */
export const successRuleOf = (campaign: Pick<Campaign, "callWindow" | "successCriteria" | "extractionSchema">): string =>
  isAppWindow(campaign.callWindow) ? appliedRule(campaign.successCriteria, campaign.extractionSchema.length > 0) : campaign.successCriteria;
