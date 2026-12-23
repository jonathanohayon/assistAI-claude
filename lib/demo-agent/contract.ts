// The admin-editable demo agent (one pasted text, a knowledge base): the shapes, the limits and the strict parses.
// PURE and client-safe (no database, no network, no node module): the admin screen may import the types and limits.
//
// Stored in app_settings, one row per part (lib/demo-agent/store.ts); every row is parsed with the schemas below on
// write AND on read. Nothing published = the coffee shop (lib/sample-agent-coffee.ts), exactly as before.
import { z } from "zod";

import type { SampleAgentLanguage } from "@/lib/sample-agent";

export const DEMO_TEXT_MAX = 20_000;
/** The public contract's own cap (lib/sample-agent.ts parseSampleAgentBody). */
export const DEMO_QUESTION_MAX = 500;
export const DEMO_NAME_MAX = 60;
export const DEMO_LABEL_MAX = 20;
export const DEMO_GREETING_MAX = 420;
export const DEMO_PRESET_QUESTION_MAX = 160;
export const DEMO_ANSWER_MAX = 600;
export const DEMO_NAMES_MAX = 20;
/** lib/voice-profile.ts key terms: 1..40 characters each (pinned by scripts/tests/demo-agent.test.ts). */
export const DEMO_NAME_TERM_MAX = 40;
/** Example questions per language. */
export const DEMO_QUESTION_COUNT = 3;
export const DEMO_HISTORY_MAX = 10;
export const DEMO_PREPARED_TTL_MS = 60 * 60 * 1000;

/** The languages an admin prepares (the site's); a caller may also speak Hebrew. */
export const DEMO_PRESET_LANGUAGES = ["fr", "en"] as const;
export type DemoPresetLanguage = (typeof DEMO_PRESET_LANGUAGES)[number];

/** The start of the opening line: fixed (an AI, a demo). Only what follows is prepared from the text. */
export const DEMO_GREETING_START: Record<DemoPresetLanguage, string> = {
  fr: "Bonjour, je suis Tamara, une voix d'intelligence artificielle. Ceci est une démo : ",
  en: "Hello, I'm Tamara, an AI voice. This is a demo: ",
};

const greeting = (l: DemoPresetLanguage) =>
  z.string().max(DEMO_GREETING_MAX).refine((s) => s.startsWith(DEMO_GREETING_START[l]) && s.length > DEMO_GREETING_START[l].length && !/[\r\n]/.test(s));
const presetQuestion = z.strictObject({
  question: z.string().trim().min(1).max(DEMO_PRESET_QUESTION_MAX),
  answer: z.string().trim().min(1).max(DEMO_ANSWER_MAX),
});
export const preparedSchema = z.strictObject({
  name: z.string().trim().min(1).max(DEMO_NAME_MAX).regex(/^[^\r\n]+$/),
  greeting: z.strictObject({ fr: greeting("fr"), en: greeting("en") }),
  questions: z.strictObject({ fr: z.array(presetQuestion).length(DEMO_QUESTION_COUNT), en: z.array(presetQuestion).length(DEMO_QUESTION_COUNT) }),
  names: z.array(z.string().trim().min(1).max(DEMO_NAME_TERM_MAX)).max(DEMO_NAMES_MAX),
});
/** What « prepare » returns, what the admin sees, and what is published: the same object. */
export type DemoPrepared = z.infer<typeof preparedSchema>;

const text = z.string().min(1).max(DEMO_TEXT_MAX);
const instant = z.iso.datetime();
export const draftSchema = z.strictObject({ text, savedAt: instant, rev: z.int().min(1) });
export type DemoDraft = z.infer<typeof draftSchema>;

export const publishedSchema = z.strictObject({
  text,
  prepared: preparedSchema,
  at: instant,
  version: z.int().min(1),
  /** The « prepare » it came from (absent after « back »): publishing the same one twice publishes once. */
  preparedId: z.uuid().optional(),
});
export type DemoPublished = z.infer<typeof publishedSchema>;
/** The scripted coffee shop as a version of the history: online = no published row. */
const originalSchema = z.strictObject({ original: z.literal(true), at: instant, version: z.int().min(0) });
export type DemoOriginal = z.infer<typeof originalSchema>;
/** The last versions put online, newest first, the current one included. */
export const historySchema = z.array(z.union([publishedSchema, originalSchema])).max(DEMO_HISTORY_MAX);
export type DemoVersion = z.infer<typeof historySchema>[number];

export const pendingSchema = z.array(
  z.strictObject({ id: z.uuid(), rev: z.int().min(0), textHash: z.string().regex(/^[0-9a-f]{64}$/), prepared: preparedSchema, at: instant }),
).max(5);
export type DemoPending = z.infer<typeof pendingSchema>[number];

export class DemoRowInvalid extends Error {}

/** A stored row, strictly: absent → null; not JSON or not the exact shape → throws (never a half-read value). */
export function parseRow<T>(schema: z.ZodType<T>, raw: string | null | undefined): T | null {
  if (raw == null) return null;
  let v: unknown;
  try {
    v = JSON.parse(raw);
  } catch {
    throw new DemoRowInvalid("demo agent: a stored row is not JSON");
  }
  const r = schema.safeParse(v);
  // No detail from zod: it could quote the content.
  if (!r.success) throw new DemoRowInvalid("demo agent: a stored row has an unexpected shape");
  return r.data;
}

/** The pasted text as stored: one kind of line break, no control character, no surrounding blank. */
export function cleanText(raw: string): string {
  return raw
    .replace(/\r\n?/g, "\n")
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, "")
    .trim();
}

/** The chip's label (20 characters at most), cut at a word: the published name, which the admin has seen. */
export function demoLabel(name: string): string {
  if (name.length <= DEMO_LABEL_MAX) return name;
  const cut = name.slice(0, DEMO_LABEL_MAX - 1);
  const at = cut.lastIndexOf(" ");
  return `${(at >= 8 ? cut.slice(0, at) : cut).trim()}…`;
}

/** The opening turn of a call in the caller's language. Hebrew is not prepared: a fixed line around the name. */
export function demoGreeting(p: DemoPrepared, language: SampleAgentLanguage): string {
  return language === "he" ? `שלום, אני Tamara, קול של בינה מלאכותית. זו הדגמה: אני עונה בשם ${p.name}. איך אפשר לעזור?` : p.greeting[language];
}

/** Said whenever the text gives no answer (unknown, too slow, refused, over the ceiling): never silence, never an error. */
export const DEMO_UNKNOWN: Record<SampleAgentLanguage, string> = {
  fr: "Je n'ai pas cette information dans cette démo.",
  en: "I don't have that information in this demo.",
  he: "אין לי את המידע הזה בהדגמה הזאת.",
};

/** Two wordings of one question are the same: case, accents, punctuation and spaces ignored (a currency sign counts). */
export function normalizeQuestion(q: string): string {
  return q
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\p{Sc}]+/gu, " ")
    .trim();
}

/**
 * An admin's text may go on the site. false = publish and back are refused by the SERVER (lib/demo-agent/admin-handler.ts)
 * and the page says so; writing, trying and the original coffee shop work. It turns true in a PR of its own, once the
 * check of the answers' truth has passed. A CODE constant, never an env switch.
 */
export const DEMO_PUBLISH_OPEN: boolean = false;

/** What the admin routes answer (the screen's contract). */
export type DemoSummary = DemoPrepared;
export type DemoAdminState = {
  draft: { text: string; savedAt: string | null; rev: number };
  published: { at: string } | null;
  changed: boolean;
  /** What « back » puts online; { original: true } = the coffee shop as it was before the first publication. */
  previous: { at: string; summary: DemoSummary } | { original: true } | null;
  /** `answerMsMax`: a caller doesn't wait longer; a try whose `ms` reaches it would have been « I don't have that information ». */
  limits: { textMax: number; questionMax: number; answerMsMax: number };
  spend: { todayUsd: number; capUsd: number };
  /** false = publish and back answer 409 publish_closed. */
  publishOpen: boolean;
};
export type DemoErrorCode =
  | "text_empty"
  | "text_too_long"
  | "not_enough"
  | "daily_limit"
  | "rate_limited"
  | "unavailable"
  | "draft_changed"
  | "prepare_expired"
  | "publish_closed";
