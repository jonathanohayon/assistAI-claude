// The settings of a campaign as the call-centres app sends them, and why they
// are refused. Pure. The codes and their order are the app's contract:
// nothing is ever cut to fit.

import { isObject, isText, isWhole, readQuestion, type AgentQuestion } from "./agent-input";
import type { CampaignInput, CampaignState } from "./campaign-row";
import type { CampaignHours } from "./campaign-window";
import { CALLING_LIMITS, MAX_TRIES, OPTIONS } from "./options";
import { CALL_CENTRES_TIME_ZONE } from "./site";

/** The largest request body read, in bytes: the longest valid campaign is far under it. */
export const MAX_CAMPAIGN_BODY_BYTES = 256 * 1024;
/** Of the name as it is sent, the spaces around it included. */
const NAME_MAX = 160;
const DAY = { min: 0, max: 6 };
const MINUTE = { min: 0, max: 24 * 60 };

export type CampaignRefusal = "invalid_campaign" | "invalid_time_zone" | "outside_legal_hours" | "too_many_fields";
export type CampaignCheck = { ok: true; value: CampaignInput } | { ok: false; code: CampaignRefusal };

/** The days as a set, the windows in order. */
export function sameHours(a: CampaignHours, b: CampaignHours): boolean {
  const spelled = ({ days, windows }: CampaignHours) => JSON.stringify([[...days].sort(), windows.map((w) => [w.startMinute, w.endMinute])]);
  return spelled(a) === spelled(b);
}

/** Days and windows, or null when they are not some: whether they may be chosen is another question. */
function readHours({ days, windows }: Record<string, unknown>): CampaignHours | null {
  if (!Array.isArray(days) || !days.every((d): d is number => isWhole(d, DAY)) || new Set(days).size !== days.length) return null;
  if (!Array.isArray(windows) || windows.length > 2) return null;
  const read: CampaignHours["windows"] = [];
  for (const w of windows as unknown[]) {
    if (!isObject(w)) return null;
    const { startMinute, endMinute } = w;
    if (!isWhole(startMinute, MINUTE) || !isWhole(endMinute, MINUTE) || startMinute >= endMinute) return null;
    if (read.length > 0 && startMinute < read[read.length - 1].endMinute) return null;
    read.push({ startMinute, endMinute });
  }
  return { days: [...days], windows: read };
}

function hoursRefusal({ days, windows }: CampaignHours): CampaignRefusal | null {
  if (days.length === 0 || windows.length === 0) return "invalid_campaign";
  const within = (limit: CampaignHours["windows"][number]) => windows.filter((w) => w.startMinute >= limit.startMinute && w.endMinute <= limit.endMinute).length;
  const placed = CALLING_LIMITS.windows.map(within);
  if (!days.every((d) => CALLING_LIMITS.days.includes(d)) || placed.reduce((a, b) => a + b) !== windows.length) return "outside_legal_hours";
  // One in each half of the day, never two in the same.
  return placed.some((n) => n > 1) ? "invalid_campaign" : null;
}

/** `finished`: the hours of a campaign that is over. Sent back as they were read, they are not checked again. */
export function checkCampaignInput(input: Record<string, unknown>, finished: CampaignHours | null = null): CampaignCheck {
  const refuse = (code: CampaignRefusal): CampaignCheck => ({ ok: false, code });
  const { name, callingHours, tries, captureFields } = input;
  if (!isText(name) || name.trim() === "" || name.length > NAME_MAX) return refuse("invalid_campaign");
  if (!isWhole(tries, { min: 1, max: MAX_TRIES }) || !isObject(callingHours) || !Array.isArray(captureFields)) return refuse("invalid_campaign");
  if (callingHours.timeZone !== CALL_CENTRES_TIME_ZONE) return refuse("invalid_time_zone");
  const hours = readHours(callingHours);
  if (!hours) return refuse("invalid_campaign");
  const wrongHours = finished && sameHours(hours, finished) ? null : hoursRefusal(hours);
  if (wrongHours) return refuse(wrongHours);
  if (captureFields.length > OPTIONS.maxCaptureFields) return refuse("too_many_fields");
  // The agent's own rules for a question: the app reads both the same way.
  const fields: AgentQuestion[] = [];
  const seen = new Set<string>();
  for (const sent of captureFields as unknown[]) {
    const field = readQuestion(sent, seen);
    if (field?.key === undefined) return refuse("invalid_campaign");
    seen.add(field.key);
    fields.push({ ...field, key: field.key });
  }
  return { ok: true, value: { name, callingHours: { timeZone: CALL_CENTRES_TIME_ZONE, ...hours }, tries, captureFields: fields } };
}

/** Compared field by field: a key's place in the object says nothing. */
const sameFields = (a: AgentQuestion[], b: AgentQuestion[]) => {
  const spelled = (list: AgentQuestion[]) => JSON.stringify(list.map((f) => [f.key, f.label, f.type, f.options, f.required]));
  return spelled(a) === spelled(b);
};

export function changedSettings(sent: CampaignInput, held: CampaignInput): Set<keyof CampaignInput> {
  const changed = new Set<keyof CampaignInput>();
  if (sent.name !== held.name) changed.add("name");
  if (!sameHours(sent.callingHours, held.callingHours)) changed.add("callingHours");
  if (sent.tries !== held.tries) changed.add("tries");
  if (!sameFields(sent.captureFields, held.captureFields)) changed.add("captureFields");
  return changed;
}

/** What may change once a campaign is launched. A setting sent with the value it has is not a change. */
const EDITABLE: Partial<Record<CampaignState, { fields: readonly (keyof CampaignInput)[]; refusal: "pause_to_edit" | "not_editable" }>> = {
  running: { fields: ["name", "callingHours"], refusal: "pause_to_edit" },
  finished: { fields: ["name"], refusal: "not_editable" },
};
export function editRefusal(state: CampaignState, changed: ReadonlySet<keyof CampaignInput>): "pause_to_edit" | "not_editable" | null {
  const rule = EDITABLE[state];
  return rule && [...changed].some((field) => !rule.fields.includes(field)) ? rule.refusal : null;
}
