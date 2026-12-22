// VOX « Plus de réglages » + « Réglages développeur » (VP 18/12, Jonathan: vox shows them like reception; « only
// CSS may differ »). The SAME module sections, places and fields as reception; vox's own rule is who sees what:
//   every vox owner (they connect their own agent: they are the developer section's audience): developer ON;
//   role « lead »        → all: patience, barge-in, noise, language lock, key terms, pronunciations; the limits + the
//                          exact speed;
//   role « voice » (lend) → what still matters when Tamara only lends her voice: patience, barge-in, noise, language
//                          lock, key terms + the limits; pronunciations and the exact speed HIDDEN (they shape a voice
//                          the caller doesn't hear from us).
// The admin engine kit (model, voice overrides…) is NOT here (the next PR): adminEngine stays off.
//
// The values come from the vox voice view's `profile` (tamaraVlad's contract: the stored keys, tenant-safe only:
// patience 1..5 as stored, bargeIn, noiseReduction, languageLock, keyTerms, pronunciations, advanced { minInterruptionMs,
// idleHangupSec, maxDurationMin, speed }). Until the view carries them, `voxMoreFromProfile` returns null and the
// sections stay off: nothing half-works. A save sends ONLY the keys whose control was edited (v2's rule).
import { ADVANCED_LIMITS, patienceToScreen, screenToPatience, speedRangeFor } from "@/components/bricks/voice/voice-ui";
import type { DevLimitKey, VoicePronunciation, VoiceSpeedKind, VoiceModuleCapabilities, VoiceModuleDevData, VoiceModuleDraft, VoiceModuleEdit } from "@/components/voice-module/types";

import type { ConnectorMode } from "@/lib/connectors/types";

export type VoxMoreValues = {
  /** As STORED (1..5, the contract's turnSensitivity); the slider shows it flipped (patienceToScreen), as reception. */
  patience: number;
  bargeIn: boolean;
  noiseReduction: number;
  languageLock: boolean;
  keyTerms: string[];
  pronunciations: VoicePronunciation[];
  limits: Record<DevLimitKey, number>;
  /** The exact speed; null = follows the pace. */
  speed: number | null;
};

/** What vox's mic-test draft carries (micProfileFor: voice, language, engine option, the style's stops incl. speed).
 *  NOT the « Plus de réglages » / developer keys (the test's validator doesn't take them yet: tamaraVlad). */
export const VOX_TEST_CARRIES = ["voice", "language", "engine", "pace", "style"] as const;

/** The developer fields' validation data: the SAME ranges reception uses. */
export const voxDevFields = (kind: VoiceSpeedKind | undefined): VoiceModuleDevData => ({ limitRanges: ADVANCED_LIMITS, speedRange: speedRangeFor(kind) });

const LIMIT_KEYS: readonly DevLimitKey[] = ["minInterruptionMs", "idleHangupSec", "maxDurationMin"];
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const num = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

/** The view's stored values, or null when the view doesn't carry them (the back end not there yet): sections off. */
export function voxMoreFromProfile(profile: unknown): VoxMoreValues | null {
  if (!isObj(profile)) return null;
  const a = profile.advanced;
  if (!num(profile.patience) || typeof profile.bargeIn !== "boolean" || !num(profile.noiseReduction) || typeof profile.languageLock !== "boolean") return null;
  if (!Array.isArray(profile.keyTerms) || !Array.isArray(profile.pronunciations) || !isObj(a)) return null;
  const limits = {} as Record<DevLimitKey, number>;
  for (const k of LIMIT_KEYS) {
    if (!num(a[k])) return null;
    limits[k] = a[k] as number;
  }
  const speed = a.speed === null || num(a.speed) ? (a.speed as number | null) : null;
  return {
    patience: profile.patience,
    bargeIn: profile.bargeIn,
    noiseReduction: profile.noiseReduction,
    languageLock: profile.languageLock,
    keyTerms: profile.keyTerms.filter((t): t is string => typeof t === "string"),
    pronunciations: profile.pronunciations.filter(
      (p): p is VoicePronunciation => isObj(p) && typeof p.term === "string" && typeof p.sayAs === "string",
    ),
    limits,
    speed,
  };
}

export const lendsVoice = (role: ConnectorMode | null | undefined): boolean => role === "voice";

/** The capabilities this adds to vox's (none at all when the view carries no values). */
export function voxMoreCapabilities(more: VoxMoreValues | null, role: ConnectorMode): Partial<VoiceModuleCapabilities> {
  if (!more) return {};
  const lend = lendsVoice(role);
  return {
    moreSettings: true,
    developer: true,
    patience: true,
    bargeIn: true,
    languageLock: true,
    noise: true,
    keyTerms: true,
    pronunciations: !lend,
    devLimits: true,
    devSpeed: !lend,
  };
}

/** The module's draft fields for these values (the slider shows patience flipped, as reception). */
export function voxMoreDraft(more: VoxMoreValues | null): Partial<VoiceModuleDraft> {
  if (!more) return {};
  return {
    patience: patienceToScreen(more.patience),
    bargeIn: more.bargeIn,
    languageLock: more.languageLock,
    noiseReduction: more.noiseReduction,
    keyTerms: [...more.keyTerms],
    pronunciations: more.pronunciations.map((p) => ({ ...p })),
    dev: { limits: { ...more.limits }, speed: more.speed },
  };
}

/** The edit kinds these sections produce. */
export const VOX_MORE_EDITS = new Set<VoiceModuleEdit["kind"]>(["patience", "bargeIn", "languageLock", "noise", "keyTerms", "pronunciations", "devLimit", "devSpeed"]);

/** Lend-voice refuses the hidden controls' edits (pronunciations, the exact speed). */
export function voxMoreAccepts(role: ConnectorMode, edit: VoiceModuleEdit): boolean {
  if (!VOX_MORE_EDITS.has(edit.kind)) return false;
  return !lendsVoice(role) || (edit.kind !== "pronunciations" && edit.kind !== "devSpeed");
}

/** One edit → the next values (the module's draft holds the new value; unknown / invalid → unchanged). */
export function voxMoreApply(more: VoxMoreValues, next: VoiceModuleDraft, edit: VoiceModuleEdit): VoxMoreValues {
  switch (edit.kind) {
    case "patience":
      return num(next.patience) ? { ...more, patience: screenToPatience(next.patience) } : more;
    case "bargeIn":
      return typeof next.bargeIn === "boolean" ? { ...more, bargeIn: next.bargeIn } : more;
    case "languageLock":
      return typeof next.languageLock === "boolean" ? { ...more, languageLock: next.languageLock } : more;
    case "noise":
      return num(next.noiseReduction) ? { ...more, noiseReduction: next.noiseReduction } : more;
    case "keyTerms":
      return Array.isArray(next.keyTerms) ? { ...more, keyTerms: [...next.keyTerms] } : more;
    case "pronunciations":
      return Array.isArray(next.pronunciations) ? { ...more, pronunciations: next.pronunciations.map((p) => ({ ...p })) } : more;
    case "devLimit": {
      const n = next.dev?.limits?.[edit.key];
      return num(n) ? { ...more, limits: { ...more.limits, [edit.key]: n } } : more;
    }
    case "devSpeed": {
      const s = next.dev?.speed;
      return s === null || num(s) ? { ...more, speed: s } : more;
    }
    default:
      return more;
  }
}

export type VoxMoreProfile = {
  patience?: number;
  bargeIn?: boolean;
  noiseReduction?: number;
  languageLock?: boolean;
  keyTerms?: string[];
  pronunciations?: VoicePronunciation[];
  advanced?: Partial<Record<DevLimitKey, number>> & { speed?: number | null };
};

/** The profile keys to send: ONLY those whose control was edited since the last save, within the role's rule. */
export function voxMoreProfile(more: VoxMoreValues | null, edits: readonly VoiceModuleEdit[], role: ConnectorMode): VoxMoreProfile {
  if (!more) return {};
  const ok = edits.filter((e) => voxMoreAccepts(role, e));
  const kinds = new Set(ok.map((e) => e.kind));
  const out: VoxMoreProfile = {};
  if (kinds.has("patience")) out.patience = more.patience;
  if (kinds.has("bargeIn")) out.bargeIn = more.bargeIn;
  if (kinds.has("noise")) out.noiseReduction = more.noiseReduction;
  if (kinds.has("languageLock")) out.languageLock = more.languageLock;
  if (kinds.has("keyTerms")) out.keyTerms = [...more.keyTerms];
  if (kinds.has("pronunciations")) out.pronunciations = more.pronunciations.map((p) => ({ ...p }));
  const advanced: NonNullable<VoxMoreProfile["advanced"]> = {};
  for (const e of ok) if (e.kind === "devLimit") advanced[e.key] = more.limits[e.key];
  if (kinds.has("devSpeed")) advanced.speed = more.speed;
  if (Object.keys(advanced).length) out.advanced = advanced;
  return out;
}

/** The values differ from the saved ones (the editor's unsaved marker, the leave warning). */
export function voxMoreDirty(more: VoxMoreValues | null, saved: VoxMoreValues | null): boolean {
  if (!more || !saved) return false;
  return JSON.stringify(more) !== JSON.stringify(saved);
}
