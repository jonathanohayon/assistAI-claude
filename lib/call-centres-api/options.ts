// What the call-centres app may offer its accounts, and the limits it shows
// before a save. The same for every account. Pure.

import { EXTRACTION_SCHEMA_MAX_FIELDS, MAX_CONTACTS_PER_IMPORT } from "@/lib/campaigns/constants";

import { AVAILABLE_GOALS, LANGUAGES, type AgentGoal, type Language } from "./agent-input";
import { OPENINGS } from "./opening";

/** The most calls to one contact in a campaign of this app. The shared rules (lib/campaigns/validate.ts) allow one more. */
export const MAX_TRIES = 4;

export type CallingLimits = {
  /** 0 = Sunday … 6 = Saturday. */
  days: number[];
  /** Minutes since midnight, start included, end excluded. In order, not overlapping. */
  windows: { startMinute: number; endMinute: number }[];
  /** No new call starts in the last minutes of a window, this many. */
  lastCallMarginMinutes: number;
};

/** The widest a campaign of this app can call: Monday to Friday, 10:00-13:00 and 14:00-20:00. */
export const CALLING_LIMITS: CallingLimits = {
  days: [1, 2, 3, 4, 5],
  windows: [
    { startMinute: 10 * 60, endMinute: 13 * 60 },
    { startMinute: 14 * 60, endMinute: 20 * 60 },
  ],
  lastCallMarginMinutes: 5,
};

/** What can become of a contact, in the app's order. The app also knows "callback", which nothing here produces. */
export const LEAD_OUTCOMES = ["pending", "calling", "reached", "qualified", "refused", "no_answer", "failed"] as const;

export type Options = {
  availableGoals: AgentGoal["kind"][];
  languages: Language[];
  maxTries: number;
  maxCaptureFields: number;
  maxImportRows: number;
  callingLimits: CallingLimits;
  outcomes: (typeof LEAD_OUTCOMES)[number][];
  /** What every call says first. One text per language, each with exactly one "{company}". */
  opening: Record<Language, string>;
};

export const OPTIONS: Options = {
  availableGoals: [...AVAILABLE_GOALS],
  languages: [...LANGUAGES],
  maxTries: MAX_TRIES,
  maxCaptureFields: EXTRACTION_SCHEMA_MAX_FIELDS,
  maxImportRows: MAX_CONTACTS_PER_IMPORT,
  callingLimits: CALLING_LIMITS,
  outcomes: [...LEAD_OUTCOMES],
  opening: OPENINGS,
};
