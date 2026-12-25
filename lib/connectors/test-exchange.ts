// The connection test's question and answer, as its owner reads them once on
// the screen: { question, answer } in the test's own response, never stored
// and never in a log or an event (lib/connectors/write.ts testConnector).
// `answer` = the ONE field a call speaks (client-agent-test.ts spokenAnswer),
// as plain characters: markup is not interpreted nor removed, a call would be
// given it too. Pure.

import type { DemoPublished } from "@/lib/demo-agent/contract";
import { publicDemoQuestions } from "@/lib/demo-agent/public";
import { isSampleAgentUrl, SAMPLE_QUESTION_IDS, SAMPLE_QUESTIONS, sampleLanguage } from "@/lib/sample-agent";

export type TestExchange = { question: string; answer: string };

/** Characters shown at most, the "…" of a cut answer included. */
export const EXCHANGE_ANSWER_MAX = 300;

/**
 * The answer on one line, without control or invisible formatting characters
 * (direction changes included), cut with a visible "…". null = nothing to read
 * in it (no letter, no digit).
 */
export function exchangeAnswer(raw: string): string | null {
  const line = raw
    .replace(/[\p{Cf}\p{Cs}]+/gu, "")
    .replace(/[\p{Cc}\s]+/gu, " ")
    .trim();
  if (!/[\p{L}\p{N}]/u.test(line)) return null;
  const chars = [...line];
  return chars.length <= EXCHANGE_ANSWER_MAX ? line : `${chars.slice(0, EXCHANGE_ANSWER_MAX - 1).join("").trimEnd()}…`;
}

/**
 * The question for the demo agent's exact address: one it can answer, in the
 * test's language: the published text's first question, else the home page's
 * first chip. null = the general question (any other address; Hebrew over a
 * published text, whose questions are French and English only).
 */
export async function demoTestQuestion(url: string, language: string, published: () => Promise<DemoPublished | null>): Promise<string | null> {
  if (!isSampleAgentUrl(url)) return null;
  const l = sampleLanguage(language);
  const demo = await published().catch(() => null);
  if (!demo) return SAMPLE_QUESTIONS[l][SAMPLE_QUESTION_IDS[0]];
  return l === "he" ? null : (publicDemoQuestions(demo)[l][0]?.text ?? null);
}
