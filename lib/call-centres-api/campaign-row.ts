// The app's campaign, read from its campaigns row. Pure.
//
// A draft follows its agent: its success rule is made from the agent's text of
// now. From its launch on, it is made from the one its row holds.

import type { Campaign as Row } from "@/lib/db/schema";

import type { AgentQuestion, QuestionType } from "./agent-input";
import type { Agent } from "./agent-row";
import { windowOf, type CampaignHours } from "./campaign-window";
import { MAX_TRIES } from "./options";
import { PURPOSE_DEFAULTS } from "./purpose-defaults";
import { CALL_CENTRES_TIME_ZONE } from "./site";
import { appliedRule, keptRule } from "./success-rule";

export type CampaignState = "draft" | "running" | "paused" | "finished";
export type Progress = { callableTotal: number; called: number; done: number; remaining: number; held: number; inCall: number };
export const NO_PROGRESS: Progress = { callableTotal: 0, called: 0, done: 0, remaining: 0, held: 0, inCall: 0 };

/** What the app sends of a campaign. */
export type CampaignInput = {
  name: string;
  callingHours: CampaignHours & { timeZone: string };
  tries: number;
  captureFields: AgentQuestion[];
};
/** What the app reads. */
export type Campaign = CampaignInput & {
  id: string;
  createdAt: string;
  state: CampaignState;
  dialingConfirmed: boolean;
  successRule: string;
  progress: Progress;
  startedAt: string | null;
  finishedAt: string | null;
  pausedBecause: string | null;
  endedBecause: string | null;
};

type Field = Row["extractionSchema"][number];
const COLUMN_TYPE: Record<QuestionType, Field["type"]> = { text: "string", number: "number", yes_no: "boolean", choice: "enum" };
const QUESTION_TYPE: Record<Field["type"], QuestionType> = { string: "text", number: "number", boolean: "yes_no", enum: "choice" };

export const columnFields = (questions: AgentQuestion[]): Field[] =>
  questions.map(({ key, label, type, options, required }) => ({ key, label, type: COLUMN_TYPE[type], ...(options.length ? { options } : {}), required }));

const questionsOf = (fields: Field[]): AgentQuestion[] =>
  fields.map(({ key, label, type, options, required }) => ({ key, label, type: QUESTION_TYPE[type], options: options ?? [], required: required === true }));

const STATES: Record<string, CampaignState> = { draft: "draft", running: "running", paused: "paused", completed: "finished", archived: "finished" };

export function stateOf(row: Pick<Row, "status">): CampaignState {
  const state = STATES[row.status];
  if (!state) throw new Error("unreadable campaign state");
  return state;
}
/** The statuses a row can have for each state. */
export const statusesOf = (state: CampaignState): string[] => Object.keys(STATES).filter((status) => STATES[status] === state);
export const isCampaignState = (v: unknown): v is CampaignState => Object.values(STATES).some((state) => state === v);

type Goal = Pick<Agent, "language" | "purpose" | "objective" | "successRule">;
/** What a campaign keeps of its agent: its own objective and rule, or the texts by default for its purpose and language. */
export function goalOf(agent: Goal | null): { objective: string; successRule: string } {
  if (!agent) return { objective: "", successRule: "" };
  return { objective: agent.objective.trim() ? agent.objective : PURPOSE_DEFAULTS[agent.language][agent.purpose].objective, successRule: keptRule(agent) };
}

/** The settings alone, as the app sends them back. */
export function settingsOf(row: Row): CampaignInput {
  const { days, windows } = windowOf(row).hours;
  return {
    name: row.name,
    callingHours: { timeZone: CALL_CENTRES_TIME_ZONE, days, windows: windows.map(({ startMinute, endMinute }) => ({ startMinute, endMinute })) },
    tries: Math.min(row.retryRules.maxAttempts, MAX_TRIES),
    captureFields: questionsOf(row.extractionSchema),
  };
}

export function campaignFromRow(row: Row, now: { agent: Goal | null; progress: Progress; pausedBecause: string | null }): Campaign {
  const state = stateOf(row);
  return {
    id: row.id,
    createdAt: row.createdAt.toISOString(),
    state,
    ...settingsOf(row),
    dialingConfirmed: false,
    successRule: appliedRule(state === "draft" ? goalOf(now.agent).successRule : row.successCriteria, row.extractionSchema.length > 0),
    progress: now.progress,
    startedAt: row.startedAt?.toISOString() ?? null,
    finishedAt: row.completedAt?.toISOString() ?? null,
    pausedBecause: now.pausedBecause,
    endedBecause: state === "finished" ? (windowOf(row).endedBecause ?? null) : null,
  };
}
