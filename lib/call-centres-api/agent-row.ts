// The app's agent ↔ its outbound_agents row. Pure.
//
//   mission      what its owner wrote that no column holds as such, marked
//                `app`. lib/mission/store.ts reads this shape as "never set"
//                and refuses it in a save, so the two never mix. The
//                dashboard does not edit such an agent;
//   the columns  what a call reads: language, voice, spoken name, and three
//                texts made here on each save:
//                  greeting      the fixed sentence (./opening.ts), then the
//                                owner's greeting;
//                  knowledge     the company, what a sale offers, then the
//                                owner's knowledge;
//                  instructions  the owner's instructions, what the agent
//                                must never say, then the sentence's rules.
// The objective, success rule and questions are in no column: a call reads
// them from its campaign.

import type { OutboundAgent } from "@/lib/db/schema";
import { CALL_CENTRES_APP_MARK as APP_MARK } from "@/lib/mission/store";
import { outboundPersonaUpdates } from "@/lib/persona/store";
import { outboundVoiceConfigUpdates } from "@/lib/voice/route-writes";
import { currentOutboundVoice } from "@/lib/voice/store";
import { voiceName } from "@/lib/voice/voice-label";
import { catalogueIdForSlug, slugForVoice } from "@/lib/voice/voice-slugs";
import { personalityToRealtime } from "@/lib/voice-tuning";

import { withKeys, type AgentInput, type AgentQuestion, type Language } from "./agent-input";
import { openingRules, openingSentence, openingThenGreeting } from "./opening";

const VERSION = 1;

/** The agent as the app reads it. */
export type Agent = AgentInput & { id: string; updatedAt: string; questions: AgentQuestion[] };

type Written = Pick<AgentInput, "companyName" | "offer" | "goal" | "purpose" | "objective" | "successRule" | "neverSay" | "advanced"> & {
  questions: AgentQuestion[];
  /** The owner's own greeting; absent on an agent saved before the fixed sentence, whose column holds it alone. */
  greeting?: string | null;
};
export type AppMission = Written & { version: typeof VERSION; app: typeof APP_MARK };

/** Throws on a value this code did not write: better no answer than a wrong agent saved over it. */
function writtenOf(mission: unknown): AppMission {
  const m = mission as AppMission | null;
  if (m?.app !== APP_MARK || m.version !== VERSION || !Array.isArray(m.questions)) throw new Error("unreadable agent");
  return m;
}

export function agentFromRow(row: OutboundAgent): Agent {
  const m = writtenOf(row.mission);
  const v = currentOutboundVoice(row.voiceConfig, row);
  return {
    id: row.id,
    updatedAt: row.updatedAt.toISOString(),
    companyName: m.companyName,
    offer: m.offer,
    goal: m.goal,
    purpose: m.purpose,
    objective: m.objective,
    successRule: m.successRule,
    questions: m.questions,
    language: row.language === "en" ? "en" : "fr",
    voice: {
      voiceId: slugForVoice(v.voiceId) ?? v.voiceId,
      noiseReduction: v.noiseReduction,
      patience: v.patience,
      bargeIn: v.bargeIn,
      languageLock: v.languageLock,
      keyTerms: v.keyTerms,
      pronunciations: v.pronunciations,
    },
    greeting: m.greeting !== undefined ? m.greeting : row.greeting || null,
    neverSay: m.neverSay,
    advanced: m.advanced,
  };
}

const LABELS: Record<Language, { company: string; offer: string; neverSay: string }> = {
  fr: { company: "Entreprise : ", offer: "Ce que l’entreprise propose :\n", neverSay: "Ne dis jamais :\n" },
  en: { company: "Company: ", offer: "What the company offers:\n", neverSay: "Never say:\n" },
};

const paragraphs = (...parts: string[]) => parts.map((p) => p.trim()).filter(Boolean).join("\n\n");

/** The shared code's updates. The input was checked before: a refusal here is a fault. */
function updatesOf(result: { error: unknown } | { updates: Record<string, unknown> } | null): Record<string, unknown> {
  if (!result || "error" in result) throw new Error("agent refused by the shared rules");
  return result.updates;
}

/**
 * The columns of a save, over the row `held` before (null = a first save).
 * What the app does not send (an engine, a disclosure) stays as stored.
 */
export function rowFromAgent(input: AgentInput, held: OutboundAgent | null) {
  const { language, voice, greeting, advanced } = input;
  const label = LABELS[language];
  const opening = openingSentence(language, input.companyName);
  if (opening === null) throw new Error("agent without its first sentence");
  const personality = { vitesse: advanced?.speed ?? 5, creativite: advanced?.creativity ?? 5, reactivite: advanced?.reactivity ?? 5 };

  const { voiceId, ...listening } = voice;
  const voiceColumns = updatesOf(
    outboundVoiceConfigUpdates(
      { voiceConfig: { ...listening, voiceId, advanced: { speed: personalityToRealtime(personality, null).speed } } },
      { voice: held?.voice ?? null, noiseReductionLevel: held?.noiseReductionLevel ?? null, personality, voiceConfig: held?.voiceConfig ?? null },
      false,
    ),
  );
  // Without a name of its own, the agent takes its voice's, so the two always go together.
  const spokenName = advanced?.spokenName.trim() || voiceName(catalogueIdForSlug(voiceId) ?? "") || "";
  const personaColumns = updatesOf(
    outboundPersonaUpdates(
      { personaConfig: { name: spokenName, primaryLanguage: language, greeting: { mode: "custom", text: openingThenGreeting(opening, greeting ?? "") } } },
      { agentName: held?.agentName ?? null, language: held?.language ?? null, greeting: held?.greeting ?? null, personaConfig: held?.personaConfig ?? null },
      false,
    ),
  );

  const mission: AppMission = {
    version: VERSION,
    app: APP_MARK,
    purpose: input.purpose,
    companyName: input.companyName,
    offer: input.offer,
    goal: input.goal,
    objective: input.objective,
    successRule: input.successRule,
    questions: withKeys(input.questions, held ? writtenOf(held.mission).questions : []),
    greeting,
    neverSay: input.neverSay,
    advanced,
  };
  return {
    ...voiceColumns,
    ...personaColumns,
    name: spokenName,
    knowledge: paragraphs(
      label.company + input.companyName.trim(),
      input.purpose === "sell_or_qualify" ? label.offer + input.offer.trim() : "",
      advanced?.knowledge ?? "",
    ),
    knowledgeSources: advanced?.knowledgeUrls ?? [],
    instructions: paragraphs(advanced?.instructions ?? "", input.neverSay === null ? "" : label.neverSay + input.neverSay.trim(), openingRules(opening)),
    mission,
  };
}
