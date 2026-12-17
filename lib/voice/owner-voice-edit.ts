// The OWNER keys of a connector's voice (the vox « Voix et style » more
// settings): the stored contract's own keys an account owner may edit on one
// of its agents, beyond the tenant keys of the shared edit (lib/voice/voice-edit.ts:
// voiceId, style, language). SERVER-ONLY (the limits come from
// lib/voice-profile.ts, whose module names suppliers).
//
//   patience, bargeIn, noiseReduction, languageLock, keyTerms, pronunciations,
//   advanced.{ minInterruptionMs, idleHangupSec, maxDurationMin, speed }
//
// Rules:
//   - each key ONLY when edited: a key absent from the body is unchanged
//     (mergeVoiceV2 keeps every key the write does not name; `advanced` merges
//     key by key);
//   - the limits are voiceProfileSchema's (lib/voice-profile.ts: patience =
//     its turnSensitivity), never re-typed here; noiseReduction and
//     advanced.speed are not in that schema: the stored contract's own
//     (lib/voice/contract.ts voiceSchema);
//   - every OTHER advanced key (the engine settings: model, voiceOverrides,
//     the engine-specific turn / reasoning / noise settings, languageHint,
//     fillers, speakingStyle) is ADMIN-only: refused, never written;
//   - the merge itself: lib/voice/voice-edit.ts applyOwnerVoiceKeys (the
//     module allowed to load tamara-voice);
//   - refusals name schema paths (« voice.advanced.idleHangupSec »); the
//     owner-facing builder (lib/api/refusal.ts ownerRefusal) neutralises them.

import { z } from "zod";

import { voiceSchema } from "@/lib/voice/contract";
import { voiceProfileSchema } from "@/lib/voice-profile";

/** The top-level owner keys (paths into the stored v2 voice). */
export const OWNER_VOICE_KEYS = ["patience", "bargeIn", "noiseReduction", "languageLock", "keyTerms", "pronunciations"] as const;
/** The owner keys under `advanced`. */
export const OWNER_ADVANCED_KEYS = ["minInterruptionMs", "idleHangupSec", "maxDurationMin", "speed"] as const;

const P = voiceProfileSchema.shape;
const V = voiceSchema.shape;

const ownerAdvancedSchema = z
  .object({
    minInterruptionMs: P.minInterruptionMs,
    idleHangupSec: P.idleHangupSec,
    maxDurationMin: P.maxDurationMin,
    speed: V.advanced.shape.speed,
  })
  .partial()
  .strict();

const ownerVoiceSchema = z
  .object({
    patience: P.turnSensitivity,
    bargeIn: P.bargeIn,
    noiseReduction: V.noiseReduction,
    languageLock: P.languageLock,
    keyTerms: P.keyTerms,
    pronunciations: P.pronunciations,
    advanced: ownerAdvancedSchema,
  })
  .partial()
  .strict();

export type OwnerVoicePatch = z.infer<typeof ownerVoiceSchema>;

export type OwnerSplit =
  | { ok: true; tenant: Record<string, unknown>; owner: OwnerVoicePatch | null }
  | { ok: false; fields: string[] };

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

/**
 * A save's `profile` → its tenant part (for the shared edit, as today) and its
 * validated owner part (null = none edited), or a refusal naming the refused
 * schema paths: an admin / unknown `advanced` key, a value outside its limit.
 */
export function splitOwnerKeys(profile: Record<string, unknown>): OwnerSplit {
  const tenant: Record<string, unknown> = {};
  const owner: Record<string, unknown> = {};
  const refused: string[] = [];
  for (const [k, v] of Object.entries(profile)) {
    if ((OWNER_VOICE_KEYS as readonly string[]).includes(k)) owner[k] = v;
    else if (k === "advanced") {
      if (!isObj(v)) {
        refused.push("voice.advanced");
        continue;
      }
      const adv: Record<string, unknown> = {};
      for (const [ak, av] of Object.entries(v)) {
        if ((OWNER_ADVANCED_KEYS as readonly string[]).includes(ak)) adv[ak] = av;
        else refused.push(`voice.advanced.${ak}`); // an admin (engine) key, or unknown: never written
      }
      owner.advanced = adv;
    } else tenant[k] = v;
  }
  if (refused.length) return { ok: false, fields: refused };
  if (Object.keys(owner).length === 0) return { ok: true, tenant, owner: null };
  const parsed = ownerVoiceSchema.safeParse(owner);
  if (!parsed.success) return { ok: false, fields: [...new Set(parsed.error.issues.map((i) => `voice.${i.path.join(".")}`))] };
  return { ok: true, tenant, owner: parsed.data };
}
