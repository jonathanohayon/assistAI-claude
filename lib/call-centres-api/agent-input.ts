// The agent as the call-centres app sends it, and why one is refused. Pure.
//
// The shapes, limits, codes and order of refusals are the app's contract:
// nothing is ever cut to fit. Lengths are JavaScript string lengths, as the
// app counts them.

import { EXTRACTION_SCHEMA_MAX_FIELDS } from "@/lib/campaigns/constants";
import { VOICE_SLUGS } from "@/lib/voice/public";
import { outboundVoiceFromWire } from "@/lib/voice/voice-slugs";

import { isSpokenGreeting, companyNameToSay } from "./spoken-text";

export const LANGUAGES = ["fr", "en"] as const;
export type Language = (typeof LANGUAGES)[number];
export const CALL_PURPOSES = ["sell_or_qualify", "confirm_or_remind", "survey", "other"] as const;
export type CallPurpose = (typeof CALL_PURPOSES)[number];
export const QUESTION_TYPES = ["text", "number", "yes_no", "choice"] as const;
export type QuestionType = (typeof QUESTION_TYPES)[number];
/** The goals a sale can have today. */
export const AVAILABLE_GOALS = ["qualification"] as const;
export type AgentGoal = { kind: (typeof AVAILABLE_GOALS)[number] };

export const AGENT_LIMITS = {
  objective: 4000,
  successRule: 4000,
  questions: EXTRACTION_SCHEMA_MAX_FIELDS,
  questionLabel: 120,
  questionOptions: 20,
  questionOption: 60,
  noiseReduction: { min: 1, max: 10 },
  patience: { min: 1, max: 5 },
  keyTerms: { items: 50, chars: 40 },
  pronunciations: { items: 50, termChars: 40, sayAsChars: 80 },
  knowledgeUrls: 10,
  dial: { min: 1, max: 10 },
  // Not in the contract. At least what the app's form accepts; the spoken name
  // is lib/persona/contract.ts's, and its 1000 characters for a greeting also
  // hold the fixed sentence with the longest company name (./opening.ts).
  companyName: 120,
  offer: 2000,
  greeting: 750,
  neverSay: 2000,
  spokenName: 80,
  // The dashboard's limits for an outbound agent. Refused above, never cut.
  instructions: 4000,
  knowledge: 12_000,
  knowledgeUrl: 2000,
} as const;

/**
 * The largest request body of a save. The longest valid agent has some 85,000
 * characters, and JSON may write each one in 6 bytes (\uXXXX).
 */
export const MAX_AGENT_BODY_BYTES = 640 * 1024;

export interface AgentQuestionInput {
  /** Absent for a new question. */
  key?: string;
  label: string;
  type: QuestionType;
  options: string[];
  required: boolean;
}
export type AgentQuestion = AgentQuestionInput & { key: string };

export interface AgentVoice {
  /** The voice's name slug ("liat"). */
  voiceId: string;
  noiseReduction: number;
  patience: number;
  bargeIn: boolean;
  languageLock: boolean;
  keyTerms: string[];
  pronunciations: { term: string; sayAs: string }[];
}

export interface AgentAdvanced {
  spokenName: string;
  instructions: string;
  knowledge: string;
  knowledgeUrls: string[];
  speed: number;
  creativity: number;
  reactivity: number;
}

export interface AgentInput {
  companyName: string;
  offer: string;
  goal: AgentGoal | null;
  purpose: CallPurpose;
  objective: string;
  successRule: string;
  questions: AgentQuestionInput[];
  language: Language;
  voice: AgentVoice;
  greeting: string | null;
  neverSay: string | null;
  advanced: AgentAdvanced | null;
}

export type AgentRefusal =
  | {
      code:
        | "invalid_agent"
        | "goal_not_available"
        | "voice_not_available"
        | "offer_missing"
        | "goal_missing"
        | "goal_not_allowed"
        | "objective_missing"
        | "objective_too_long"
        | "success_rule_missing"
        | "success_rule_too_long"
        | "questions_missing"
        | "too_many_questions";
    }
  /** `question`: its place in the list sent, from 1. */
  | { code: "question_invalid"; question: number };

export type AgentCheck = { ok: true; value: AgentInput } | { ok: false; refusal: AgentRefusal };

const refuse = (code: Exclude<AgentRefusal["code"], "question_invalid">): AgentCheck => ({ ok: false, refusal: { code } });

/** A text the database keeps exactly: no NUL character, no half of a surrogate pair. */
export const isText = (v: unknown): v is string => typeof v === "string" && !v.includes("\0") && !/\p{Surrogate}/u.test(v);
const isTextUpTo = (v: unknown, max: number): v is string => isText(v) && v.length <= max;
export const isObject = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === "object" && !Array.isArray(v);
const isBlank = (s: string) => s.trim() === "";
export const isWhole = (v: unknown, { min, max }: { min: number; max: number }): v is number =>
  typeof v === "number" && Number.isInteger(v) && v >= min && v <= max;
const isOneOf = <T extends string>(v: unknown, list: readonly T[]): v is T => (list as readonly unknown[]).includes(v);

const QUESTION_KEY = /^[a-z][a-z0-9_]{0,59}$/;

/** The question, or null when it is not valid. `seen`: the keys sent before it. */
export function readQuestion(q: unknown, seen: ReadonlySet<string>): AgentQuestionInput | null {
  if (!isObject(q)) return null;
  const { key, label, type, options, required } = q;
  if (key !== undefined && (typeof key !== "string" || !QUESTION_KEY.test(key) || seen.has(key))) return null;
  if (!isTextUpTo(label, AGENT_LIMITS.questionLabel) || isBlank(label)) return null;
  if (!isOneOf(type, QUESTION_TYPES) || typeof required !== "boolean") return null;
  if (!Array.isArray(options) || options.length > AGENT_LIMITS.questionOptions) return null;
  if (!options.every((o): o is string => isTextUpTo(o, AGENT_LIMITS.questionOption) && !isBlank(o))) return null;
  if (type === "choice" && (options.length < 2 || new Set(options).size !== options.length)) return null;
  return { ...(key === undefined ? {} : { key }), label, type, options: [...options], required };
}

/** The voice's settings, or null. Whether the voice is on offer is another question. */
function readVoice(v: unknown): AgentVoice | null {
  if (!isObject(v)) return null;
  const { voiceId, noiseReduction, patience, bargeIn, languageLock, keyTerms, pronunciations } = v;
  const L = AGENT_LIMITS;
  const isTerm = (t: unknown, max: number): t is string => isTextUpTo(t, max) && t !== "" && t === t.trim();
  if (typeof voiceId !== "string" || !isWhole(noiseReduction, L.noiseReduction) || !isWhole(patience, L.patience)) return null;
  if (typeof bargeIn !== "boolean" || typeof languageLock !== "boolean") return null;
  if (!Array.isArray(keyTerms) || keyTerms.length > L.keyTerms.items) return null;
  if (!keyTerms.every((t): t is string => isTerm(t, L.keyTerms.chars))) return null;
  if (!Array.isArray(pronunciations) || pronunciations.length > L.pronunciations.items) return null;
  const said: AgentVoice["pronunciations"] = [];
  for (const p of pronunciations as unknown[]) {
    if (!isObject(p) || !isTerm(p.term, L.pronunciations.termChars) || !isTerm(p.sayAs, L.pronunciations.sayAsChars)) return null;
    said.push({ term: p.term, sayAs: p.sayAs });
  }
  return { voiceId, noiseReduction, patience, bargeIn, languageLock, keyTerms: [...keyTerms], pronunciations: said };
}

/** Offered by its name slug, and with a stored form for outbound calls. */
export const voiceOffered = (slug: string) => VOICE_SLUGS.includes(slug) && outboundVoiceFromWire(slug) !== null;

const isWebAddress = (v: unknown): v is string => isTextUpTo(v, AGENT_LIMITS.knowledgeUrl) && /^https?:\/\//i.test(v) && URL.canParse(v);

function readAdvanced(v: unknown): AgentAdvanced | null {
  if (!isObject(v)) return null;
  const { spokenName, instructions, knowledge, knowledgeUrls, speed, creativity, reactivity } = v;
  const L = AGENT_LIMITS;
  if (!isTextUpTo(spokenName, L.spokenName) || !isTextUpTo(instructions, L.instructions) || !isTextUpTo(knowledge, L.knowledge)) return null;
  if (!isWhole(speed, L.dial) || !isWhole(creativity, L.dial) || !isWhole(reactivity, L.dial)) return null;
  if (!Array.isArray(knowledgeUrls) || knowledgeUrls.length > L.knowledgeUrls || !knowledgeUrls.every(isWebAddress)) return null;
  return { spokenName, instructions, knowledge, knowledgeUrls: [...knowledgeUrls], speed, creativity, reactivity };
}

/** The agent sent, or the first thing wrong with it. Unknown fields are left out. */
export function checkAgentInput(input: Record<string, unknown>): AgentCheck {
  const { companyName, offer, goal, purpose, objective, successRule, language, greeting, neverSay } = input;
  const L = AGENT_LIMITS;
  if (!isText(companyName) || !isText(offer) || !isText(objective) || !isText(successRule)) return refuse("invalid_agent");
  if (!Array.isArray(input.questions) || !(goal === null || (isObject(goal) && typeof goal.kind === "string"))) return refuse("invalid_agent");
  if (companyNameToSay(companyName) === null || companyName.length > L.companyName || offer.length > L.offer) return refuse("invalid_agent");
  if (!isOneOf(language, LANGUAGES) || !isOneOf(purpose, CALL_PURPOSES)) return refuse("invalid_agent");
  if (objective.length > L.objective) return refuse("objective_too_long");
  if (successRule.length > L.successRule) return refuse("success_rule_too_long");

  let kept: AgentGoal | null = null;
  if (purpose === "sell_or_qualify") {
    if (isBlank(offer)) return refuse("offer_missing");
    if (goal === null) return refuse("goal_missing");
    if (!isOneOf(goal.kind, AVAILABLE_GOALS)) return refuse("goal_not_available");
    kept = { kind: goal.kind };
  } else {
    if (goal !== null) return refuse("goal_not_allowed");
    if (isBlank(objective)) return refuse("objective_missing");
    if (purpose === "other" && isBlank(successRule)) return refuse("success_rule_missing");
  }

  if (input.questions.length > L.questions) return refuse("too_many_questions");
  const questions: AgentQuestionInput[] = [];
  const seen = new Set<string>();
  for (const [i, sent] of (input.questions as unknown[]).entries()) {
    const q = readQuestion(sent, seen);
    if (!q) return { ok: false, refusal: { code: "question_invalid", question: i + 1 } };
    if (q.key !== undefined) seen.add(q.key);
    questions.push(q);
  }
  if ((purpose === "survey" || purpose === "confirm_or_remind") && questions.length === 0) return refuse("questions_missing");

  const voice = readVoice(input.voice);
  if (!voice) return refuse("invalid_agent");
  if (!voiceOffered(voice.voiceId)) return refuse("voice_not_available");
  if (!(greeting === null || (isTextUpTo(greeting, L.greeting) && isSpokenGreeting(greeting))) || !(neverSay === null || isTextUpTo(neverSay, L.neverSay))) return refuse("invalid_agent");
  const advanced = input.advanced === null ? null : readAdvanced(input.advanced);
  if (input.advanced !== null && !advanced) return refuse("invalid_agent");

  return {
    ok: true,
    value: {
      companyName, offer, goal: kept, purpose, objective, successRule, questions, language, voice, advanced,
      // A blank one says nothing: the same as none.
      greeting: greeting === null || isBlank(greeting) ? null : greeting,
      neverSay: neverSay === null || isBlank(neverSay) ? null : neverSay,
    },
  };
}

/**
 * Every question with its key. A new one gets "q" and one more than the
 * highest such number among the keys sent now and those the agent `held`, so
 * a key never names two questions.
 */
export function withKeys(sent: AgentQuestionInput[], held: readonly AgentQuestion[]): AgentQuestion[] {
  const used = new Set([...sent, ...held].flatMap((q) => (q.key === undefined ? [] : [q.key])));
  let last = 0;
  for (const key of used) {
    const numbered = /^q(\d{1,9})$/.exec(key);
    if (numbered) last = Math.max(last, Number(numbered[1]));
  }
  return sent.map((q) => {
    if (q.key !== undefined) return { ...q, key: q.key };
    let key = `q${++last}`;
    while (used.has(key)) key = `q${++last}`;
    used.add(key);
    return { ...q, key };
  });
}
