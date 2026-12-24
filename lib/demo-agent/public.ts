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

/**
 * The name's width in the site's font (Archivo regular), in em: each class counts its widest letter, so never too
 * little. The chip's field holds 226 px at 320 px, its text is 17 px and « Démo : » takes 58: 9.6 em are left.
 */
const NAME_MAX_EM = 9.6;
const NAME_WIDTHS: readonly (readonly [RegExp, number])[] = [
  [/[ijlI .,:'’îï]/, 0.28],
  [/[frt-]/, 0.34],
  [/[a-ln-vx-z0-9àâäçéèêëôöùûüÿñ]/, 0.58],
  [/[A-LN-VX-ZÀÂÄÇÉÈÊËÎÏÔÖÙÛÜŸÑ]/, 0.8],
  [/[mwMW&œ]/, 0.94],
];
function nameFits(name: string): boolean {
  const em = [...name.normalize("NFC")].reduce((sum, c) => sum + (NAME_WIDTHS.find(([re]) => re.test(c))?.[1] ?? 1.25), 0);
  return name.length <= DEMO_LABEL_MAX && em <= NAME_MAX_EM;
}

/** For the site's own page: null = nothing published (the coffee shop); a name wider than the chip's field on a small phone = no name, never a cut one. */
export function tryDemo(p: DemoPublished | null, l: DemoPresetLanguage): { label: string | null; questions: PublicDemoQuestion[] } | null {
  return p && { label: nameFits(p.prepared.name) ? p.prepared.name : null, questions: publicDemoQuestions(p)[l] };
}

export function publicDemo(p: DemoPublished | null): PublicDemo {
  const label = p ? demoLabel(p.prepared.name) : null;
  return {
    questions: publicDemoQuestions(p),
    label: Object.fromEntries(DEMO_PRESET_LANGUAGES.map((l) => [l, label ?? COFFEE_LABEL[l]])) as Record<DemoPresetLanguage, string>,
  };
}
