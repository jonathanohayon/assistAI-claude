// The vox SAMPLE AGENT (task C): a scripted agent of a fictional business, so
// a new user can try the voice before having any server of their own. It
// speaks the CURRENT client-agent contract (question → { answer }) and has NO
// model behind it: keyword matching over fixed answers in fr / en / he, so it
// costs nothing, answers instantly and has nothing to abuse. The Realtime
// model does the talking; the sample only supplies facts.
//
// CLIENT-SAFE and PURE (no database, no network): the route is
// app/api/public/sample-agent/route.ts; the FE reads SAMPLE_AGENT_URL through
// components/vox/sample-agent.ts.
//
// The request signature (X-Tamara-Signature) is accepted and IGNORED: the
// sample cannot know a connector's secret without reading the database, and
// it reads nothing. It is not an example of how to verify a request.

/** Where the sample is served (the main site: vox.* goes through the relay). */
import { coffeeAnswer, GREETING, MACHINES } from "@/lib/sample-agent-coffee";

export const SAMPLE_AGENT_URL = "https://aitamara.com/api/public/sample-agent";

/** This stored address IS the sample's (exact match). */
export function isSampleAgentUrl(url: string | null | undefined): boolean {
  return url === SAMPLE_AGENT_URL;
}

export const SAMPLE_AGENT_LANGUAGES = ["fr", "en", "he"] as const;
export type SampleAgentLanguage = (typeof SAMPLE_AGENT_LANGUAGES)[number];

/** The request body cap (the precedent for public bodies is 4 KB; a turn carries ≤ 6 history items). */
export const SAMPLE_AGENT_MAX_BODY_BYTES = 16 * 1024;

/** The per-IP limit. Every call's turns come from the voice worker's ONE egress IP, so it is generous. */
export const SAMPLE_AGENT_LIMIT = { bucket: "sample_agent_ip", windowMs: 60_000, perAccount: 120, global: 2000 } as const;

/**
 * The per-connector limit (#724): when OUR voice worker calls the sample
 * (x-tamara-sample-secret verified against SAMPLE_AGENT_SECRET), each connector gets its own count, so one
 * tenant's calls never starve another's behind the worker's shared IP. The
 * same numbers as the per-IP limit; its own bucket, so anonymous traffic
 * (bounded by the per-IP bucket's global ceiling) cannot exhaust it.
 */
export const SAMPLE_AGENT_CONNECTOR_LIMIT = { ...SAMPLE_AGENT_LIMIT, bucket: "sample_agent_connector" } as const;

/** The connector id the worker names, read ONLY when its sample secret verifies. */
export const SAMPLE_AGENT_CONNECTOR_HEADER = "x-tamara-connector-id";

/**
 * The sample's OWN secret header (SAMPLE_AGENT_SECRET, read only by the
 * route). Never the INTERNAL_SECRET: the worker sends this on the
 * client-agent path, so a leak must unlock nothing but this count.
 */
export const SAMPLE_AGENT_SECRET_HEADER = "x-tamara-sample-secret";

/**
 * The fictional business (Jonathan 21/12): a warm COFFEE-MACHINE SPECIALIST of
 * « Comptoir Exemple », a fictional shop. Still scripted (no model): a pure
 * advisor over a catalogue of 10 fictional machines + 12 barista topics
 * (lib/sample-agent-coffee.ts). Nothing is sold or recorded.
 */
export const SAMPLE_GREETING = GREETING;

/** fr / en / he as asked, anything else → fr (the contract's own default). */
export function sampleLanguage(value: unknown): SampleAgentLanguage {
  return value === "en" || value === "he" ? value : "fr";
}

/** The answer to a turn (1–3 spoken sentences + a next-step question). Pure. */
export function sampleAnswer(question: string, language: SampleAgentLanguage): string {
  return coffeeAnswer(question, language);
}

/** The names of the sample's machines in the call's language, without their article (« la Moka » → « Moka »). */
export function sampleMachineNames(language: unknown): string[] {
  const l = sampleLanguage(language);
  return MACHINES.map((m) => m.name[l].replace(/^(?:la |le |l'|the )/i, ""));
}

export type SampleAgentRequest = { question: string; language: SampleAgentLanguage };

/**
 * The turn from a parsed body: `question` (the current contract; `caller_said`
 * as a fallback) and `language`. A non-object → null (400).
 */
export function parseSampleAgentBody(body: unknown): SampleAgentRequest | null {
  if (!body || typeof body !== "object" || Array.isArray(body)) return null;
  const b = body as Record<string, unknown>;
  const q = typeof b.question === "string" ? b.question : typeof b.caller_said === "string" ? b.caller_said : "";
  return { question: q.slice(0, 500), language: sampleLanguage(b.language) };
}

/**
 * The public test's preset questions for the SAMPLE (the vox page's chips):
 * an id per chip, its text per language (VP's fr wording). Only for the
 * sample's exact URL; a visitor's own agent always gets the fixed test question.
 */
export const SAMPLE_QUESTION_IDS = ["budget", "milk", "espresso"] as const;
export type SampleQuestionId = (typeof SAMPLE_QUESTION_IDS)[number];
/** The salon's chip ids, still accepted (a tab opened before the deploy): each → today's nearest chip. */
export const LEGACY_SAMPLE_QUESTION_IDS: Readonly<Record<string, SampleQuestionId>> = { hours: "budget", prices: "budget", address: "budget", booking: "milk" };
export const SAMPLE_QUESTIONS: Record<SampleAgentLanguage, Record<SampleQuestionId, string>> = {
  fr: {
    budget: "J'ai 400 euros, que me conseillez-vous\u202f?",
    milk: "Je veux faire des cappuccinos.",
    espresso: "Comment réussir un bon espresso\u202f?",
  },
  en: {
    budget: "I have 400 euros, what do you recommend?",
    milk: "I want to make cappuccinos.",
    espresso: "How do I make a good espresso?",
  },
  he: {
    budget: "יש לי 400 אירו, מה אתם ממליצים?",
    milk: "אני רוצה להכין קפוצ'ינו.",
    espresso: "איך מכינים אספרסו טוב?",
  },
};
