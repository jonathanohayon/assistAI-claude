// What a campaign PATCH may change, depending on the campaign's status. Pure
// (no I/O) so it is unit-tested (scripts/tests/campaign-patch-plan.test.ts).
//
// The workspace sends the WHOLE draft on every save, so a field only counts
// as "changed" when its normalized value differs from the stored one —
// otherwise every save of a running campaign would be refused.
//
// Rules (PM, 2026-11-10):
//   - draft / paused: every field is editable.
//   - running: the call window (hours, days, timezone, respectDnc) is
//     editable — the dispatcher re-reads it on every tick, so it applies on
//     the next tick; narrowing it only stops future dials. Any OTHER changed
//     structural field → 409 pause_to_edit, and nothing is applied.
//   - other statuses (completed…): no structural change → 409
//     campaign_not_editable.
//   - name is always editable.

import {
  checkCallWindowTimezone,
  normalizeCallWindow,
  normalizeConcurrency,
  normalizeExtractionSchema,
  normalizeGoalPreset,
  normalizeRetryRules,
  trimSentTimezone,
  type CallWindowRefusal,
} from "@/lib/campaigns/validate";
import type { CallWindow } from "@/lib/campaigns/constants";
import { checkExtractionSchemaCount, type ExtractionSchemaCapRefusal } from "@/lib/campaigns/extraction-cap";

export const STRUCTURAL_FIELDS = [
  "goalPreset",
  "objective",
  "successCriteria",
  "agentId",
  "extractionSchema",
  "concurrency",
  "retryRules",
  "callWindow",
  "fromNumber",
] as const;
export type StructuralField = (typeof STRUCTURAL_FIELDS)[number];

/** Fields that may change while a campaign is running. */
export const LIVE_EDITABLE_FIELDS: readonly StructuralField[] = ["callWindow"];

const NORMALIZE: Record<StructuralField, (v: unknown) => unknown> = {
  goalPreset: normalizeGoalPreset,
  objective: (v) => (typeof v === "string" ? v.slice(0, 4000) : ""),
  successCriteria: (v) => (typeof v === "string" ? v.slice(0, 4000) : ""),
  agentId: (v) => (typeof v === "string" && v ? v : null),
  extractionSchema: normalizeExtractionSchema,
  concurrency: normalizeConcurrency,
  retryRules: normalizeRetryRules,
  callWindow: normalizeCallWindow,
  fromNumber: (v) => (typeof v === "string" ? v.trim() : ""),
};

/** A field present in the body that the route would ignore when absent/invalid. */
function present(field: StructuralField, body: Record<string, unknown>): boolean {
  const v = body[field];
  if (v === undefined) return false;
  // Same acceptance as before for the string fields: non-strings are ignored.
  if ((field === "objective" || field === "successCriteria" || field === "fromNumber") && typeof v !== "string")
    return false;
  if (field === "agentId" && v !== null && typeof v !== "string") return false;
  return true;
}

/** Order-insensitive for object keys, order-sensitive for arrays except days. */
function canon(field: StructuralField, v: unknown): string {
  if (field === "callWindow" && v && typeof v === "object") {
    const w = v as { days?: number[] };
    v = { ...w, days: [...(w.days ?? [])].sort((a, b) => a - b) };
  }
  if (field === "retryRules" && v && typeof v === "object") {
    const r = v as { retryOn?: string[] };
    v = { ...r, retryOn: [...(r.retryOn ?? [])].sort() };
  }
  return JSON.stringify(v, (_k, x) =>
    x && typeof x === "object" && !Array.isArray(x)
      ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => a.localeCompare(b)))
      : x,
  );
}

export type PatchPlan =
  | { ok: true; changes: Partial<Record<StructuralField, unknown>> }
  | { ok: false; error: "pause_to_edit" | "campaign_not_editable"; fields: StructuralField[] };

export function planCampaignPatch(
  campaign: { status: string } & Partial<Record<StructuralField, unknown>>,
  body: Record<string, unknown>,
): PatchPlan {
  const changes: Partial<Record<StructuralField, unknown>> = {};
  for (const f of STRUCTURAL_FIELDS) {
    if (!present(f, body)) continue;
    const next = NORMALIZE[f](body[f]);
    const current = NORMALIZE[f](campaign[f]);
    if (canon(f, next) !== canon(f, current)) changes[f] = next;
  }
  const changed = Object.keys(changes) as StructuralField[];

  if (campaign.status === "draft" || campaign.status === "paused") return { ok: true, changes };

  if (campaign.status === "running") {
    const blocked = changed.filter((f) => !LIVE_EDITABLE_FIELDS.includes(f));
    if (blocked.length) return { ok: false, error: "pause_to_edit", fields: blocked };
    return { ok: true, changes };
  }

  if (changed.length) return { ok: false, error: "campaign_not_editable", fields: changed };
  return { ok: true, changes };
}

/**
 * The PATCH route's plan: planCampaignPatch, then two checks on CHANGED
 * values only (a refused change applies nothing):
 *   - the extraction schema cap (lib/campaigns/extraction-cap.ts). An
 *     unchanged re-send is never in `changes`, so a list stored above the cap
 *     passes and stays as stored; a changed list may not grow past the cap;
 *   - the call window's timezone must be an IANA zone (isCampaignTimezone).
 *     A bad zone stored from before this check and re-sent unchanged does
 *     not block the other fields (the claim skips such a campaign); any
 *     change to the window must carry a real zone.
 */
export function planCappedCampaignPatch(
  campaign: { status: string } & Partial<Record<StructuralField, unknown>>,
  body: Record<string, unknown>,
): PatchPlan | { ok: false; status: 400; body: ExtractionSchemaCapRefusal } | CallWindowRefusal {
  // Not on a finished campaign: nothing there is editable, so a zone stored
  // with spaces must stay "unchanged" or a mere rename would be refused.
  const editable = ["draft", "paused", "running"].includes(campaign.status);
  const sent =
    editable && body.callWindow !== undefined ? { ...body, callWindow: trimSentTimezone(body.callWindow) } : body;
  const plan = planCampaignPatch(campaign, sent);
  if (!plan.ok) return plan;
  if ("extractionSchema" in plan.changes) {
    const next = (plan.changes.extractionSchema as unknown[]).length;
    const stored = normalizeExtractionSchema(campaign.extractionSchema).length;
    const check = checkExtractionSchemaCount(next, stored);
    if (!check.ok) return check;
  }
  if ("callWindow" in plan.changes) {
    const check = checkCallWindowTimezone(plan.changes.callWindow as CallWindow);
    if (!check.ok) return check;
  }
  return plan;
}
