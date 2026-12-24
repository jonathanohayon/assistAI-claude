// The demo agent's PUBLIC questions: what the site shows as chips, and the ids it sends back. SERVER-ONLY (node
// crypto), no I/O. Nothing published → the coffee shop's three questions, under their own ids.
import { createHash } from "node:crypto";

import { DEMO_LABEL_MAX, DEMO_PRESET_LANGUAGES, demoLabel, normalizeQuestion, type DemoPresetLanguage, type DemoPublished } from "@/lib/demo-agent/contract";
import { SAMPLE_QUESTION_IDS, SAMPLE_QUESTIONS } from "@/lib/sample-agent";

export type PublicDemoQuestion = { id: string; text: string };
export type PublicDemoQuestions = Record<DemoPresetLanguage, PublicDemoQuestion[]>;
export type PublicDemo = { questions: PublicDemoQuestions; label: Record<DemoPresetLanguage, string> };

/** The coffee shop's label (20 characters at most, like a published one). */
export const COFFEE_LABEL: Record<DemoPresetLanguage, string> = { fr: "Machines à café", en: "Coffee machines" };

/** A published question's id: its own words. Another question = another id, so a tab left open can't get a wrong answer. */
export const DEMO_QUESTION_ID_RE = /^q[0-9a-f]{12}$/;
export function demoQuestionId(question: string): string {
  return `q${createHash("sha256").update(normalizeQuestion(question), "utf8").digest("hex").slice(0, 12)}`;
}

export function publicDemoQuestions(p: DemoPublished | null): PublicDemoQuestions {
  const of = (l: DemoPresetLanguage): PublicDemoQuestion[] =>
    p ? p.prepared.questions[l].map((q) => ({ id: demoQuestionId(q.question), text: q.question })) : SAMPLE_QUESTION_IDS.map((id) => ({ id, text: SAMPLE_QUESTIONS[l][id] }));
  return { fr: of("fr"), en: of("en") };
}

/** For the site's own page: null = nothing published (the coffee shop); a name longer than the chip's = no name, never a cut one. */
export function tryDemo(p: DemoPublished | null, l: DemoPresetLanguage): { label: string | null; questions: PublicDemoQuestion[] } | null {
  return p && { label: p.prepared.name.length <= DEMO_LABEL_MAX ? p.prepared.name : null, questions: publicDemoQuestions(p)[l] };
}

export function publicDemo(p: DemoPublished | null): PublicDemo {
  const label = p ? demoLabel(p.prepared.name) : null;
  return {
    questions: publicDemoQuestions(p),
    label: Object.fromEntries(DEMO_PRESET_LANGUAGES.map((l) => [l, label ?? COFFEE_LABEL[l]])) as Record<DemoPresetLanguage, string>,
  };
}
