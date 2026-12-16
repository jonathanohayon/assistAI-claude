// Reception's SITE ADAPTER for the ONE voice module (components/voice-module/types.ts). Pure and client-safe.
//
//   receptionModuleProps: what config-form.tsx passes VoiceBrick today (value, choice, isAdmin, developer mode,
//     showPace, availableVoices, primaryLanguage…) → the module's { voices, value, capabilities, previewRate }.
//     The capabilities reproduce TODAY's VoiceBrick gating exactly, nothing newly opened to an owner:
//       presets   = isAdmin || STYLE_SELECTOR_TENANT_VISIBLE (lib/voice/public.ts, false today); presetsAdminOnly =
//                   isAdmin && !STYLE_SELECTOR_TENANT_VISIBLE (VoiceBrick's AdminBadge on the chips);
//       pace      = showPace (the receptionist's call honours pace, V9);
//       engineRow = false (reception's engine stays inside the admin developer fields, VoiceAdminFields);
//       languageRow = false; fineScales = []; moreSettings = true (patience, barge-in… go in its slot);
//       developer = showLevel3({ isAdmin, developerMode }); admin = isAdmin; micTest = true;
//       « Plus de réglages » fields: patience, bargeIn, languageLock, noise, keyTerms, pronunciations = true (VoiceBrick's
//       level 2 renders all six for every viewer, unconditionally).
//       devLimits = devSpeed = showLevel3 (our limits + the exact speed); adminLanguageHint / adminFillers /
//       adminSpeakingStyle = isAdmin (VoiceAdminFields' supplier-free fields); adminEngine = isAdmin (the described
//       admin fields: edits adminField / adminAction are mapped by ReceptionVoiceModule through the lazy kit).
//   LOAD, receptionDraft: ClientVoice (v1) → the module's draft, which IS the v2 profile (VP 16/12): the v1 keys
//     keep their v2 names (patience, bargeIn, languageLock, noiseReduction, keyTerms, pronunciations, advanced.*);
//     style → sampleStyle; pace → style.speed (the notch = the v2 stop, VOICE_PACES order = PACE_TO_SPEED_STOP).
//   SAVE, receptionApply: the edited key, v2 → v1 (the route takes ONLY the v1 voiceConfig patch:
//     lib/voice/reception-v2-write.ts « the panel stays v1 »), through the SAME merge VoiceBrick uses (apply() →
//     mergeClientVoice, voice-client.ts), so the form's voicePatch (voice-ui.ts) and the PUT body stay
//     byte-identical. Only three keys convert: the voice (the choice's served form), sampleStyle → style, the speed
//     stop → its pace; every other edit names its v2 key, which IS the v1 key.
import type { VoiceV2 } from "tamara-voice";

import type { StylePresetId, VoiceModuleAdvancedDraft, VoiceModuleCapabilities, VoiceModuleDevData, VoiceModuleDraft, VoiceModuleEdit, VoiceOption } from "@/components/voice-module/types";
import { LANGUAGE_HINT_IDS, STYLE_PRESET_IDS } from "@/components/voice-module/types";
import { catalogueIdOfSlug, voiceName, voiceSlug } from "@/lib/voice/voice-label";

import { mergeClientVoice, STYLE_SELECTOR_TENANT_VISIBLE, VOICE_PACES, VOICE_SLUGS, VOICE_STYLES, type ClientVoice, type ClientVoiceParse } from "@/components/bricks/voice/voice-client";
import {
  ADVANCED_LIMITS,
  choiceVoices,
  genderOf,
  listenPlaybackRate,
  paceNotch,
  pickerVoices,
  RECOMMENDED_VOICES,
  selectedChoice,
  showLevel3,
  SPEED_LIMITS,
  type ServedVoiceChoice,
} from "@/components/bricks/voice/voice-ui";

/** What config-form.tsx hands VoiceBrick today (app/[locale]/dashboard/config-form.tsx), plus the viewer's developer mode. */
export interface ReceptionModuleInput {
  value: ClientVoice;
  isAdmin: boolean;
  /** The tenant's developer mode (VoiceBrick's useDeveloperMode(asUserId).on). */
  developerMode: boolean;
  /** Only where the call honours pace (the receptionist). Default false, as VoiceBrick. */
  showPace?: boolean;
  /** V8c: the server's voice choice for the account's engine (our ids). Absent: today's slug list. */
  choice?: ServedVoiceChoice | null;
  /** The slugs offered without a choice (default: all, as VoiceBrick). */
  availableVoices?: readonly string[];
  /** The listed sample (no choice): VoiceBrick's useVoiceSample(language) / its `sampleUrl` override. */
  sampleUrl?: (voiceId: string, style: ClientVoice["style"]) => string | null;
  /** The card name (the page passes useVoiceName()); default: the one name map. */
  nameOf?: (idOrSlug: string) => string;
}

export interface ReceptionModuleProps {
  voices: VoiceOption[];
  value: VoiceModuleDraft;
  capabilities: VoiceModuleCapabilities;
  /** « Écouter »'s rate for the pace on screen (listenPlaybackRate, server-computed; 1 without a choice). */
  previewRate: number;
  /** The developer fields' validation data: VoiceBrick's own ADVANCED_LIMITS / SPEED_LIMITS. */
  devFields: VoiceModuleDevData;
}

const isPreset = (s: string): s is StylePresetId => (STYLE_PRESET_IDS as readonly string[]).includes(s);

const defaultName = (idOrSlug: string): string => voiceName(idOrSlug) ?? voiceName(catalogueIdOfSlug(idOrSlug) ?? "") ?? idOrSlug;

/** TODAY's VoiceBrick gating, exactly. */
export function receptionCapabilities(input: Pick<ReceptionModuleInput, "isAdmin" | "developerMode" | "showPace">): VoiceModuleCapabilities {
  const level3 = showLevel3({ isAdmin: input.isAdmin, developerMode: input.developerMode });
  return {
    engineRow: false,
    languageRow: false,
    presets: input.isAdmin || STYLE_SELECTOR_TENANT_VISIBLE,
    // VoiceBrick's AdminBadge on the chips: shown while the selector is closed to tenants.
    presetsAdminOnly: input.isAdmin && !STYLE_SELECTOR_TENANT_VISIBLE,
    pace: input.showPace === true,
    fineScales: [],
    moreSettings: true,
    developer: level3,
    admin: input.isAdmin,
    micTest: true,
    // « Plus de réglages » (VoiceBrick level 2): every field, for every viewer, as today.
    patience: true,
    bargeIn: true,
    languageLock: true,
    noise: true,
    keyTerms: true,
    pronunciations: true,
    // « Réglages développeur » (VoiceBrick level 3): our limits + the exact speed for everyone who sees level 3;
    // the voice profile's fields for admins only (VoiceAdminFields).
    devLimits: level3,
    devSpeed: level3,
    adminLanguageHint: input.isAdmin,
    adminFillers: input.isAdmin,
    adminSpeakingStyle: input.isAdmin,
    // The described admin engine block (VoiceAdminFields' engine part + VoiceSamplesAdmin): admins only; its
    // descriptors come from the site's lazily loaded components/bricks/voice/reception-admin-fields.ts.
    adminEngine: input.isAdmin,
  };
}

/** The card id the module selects: choice mode = the slug of the selected option (VoiceBrick's selectedChoice); else the slug on screen. */
export function receptionVoiceId(value: ClientVoice, choice: ServedVoiceChoice | null | undefined): string {
  if (!choice) return value.voiceId;
  const sel = selectedChoice(choice, value.voiceId);
  return sel ? voiceSlug(sel) : value.voiceId;
}

/**
 * The draft IS the v2 profile: every key but vox's engineOption is a VoiceV2 key (advanced: a VoiceV2.advanced key).
 * A renamed / invented key fails tsc here.
 */
type OnlyKeysOf<T, U> = Exclude<keyof T, keyof U> extends never ? true : false;
type Assert<T extends true> = T;
export type DraftIsV2 = Assert<OnlyKeysOf<Omit<VoiceModuleDraft, "engineOption">, VoiceV2>>;
export type AdvancedIsV2 = Assert<OnlyKeysOf<VoiceModuleAdvancedDraft, VoiceV2["advanced"]>>;

const isLanguageHint = (s: unknown): s is NonNullable<VoiceModuleAdvancedDraft["languageHint"]> => (LANGUAGE_HINT_IDS as readonly unknown[]).includes(s);

/** LOAD: the module's draft (the v2 profile) for a ClientVoice. A kept custom speed sits on its nearest notch (paceNotch). */
export function receptionDraft(value: ClientVoice, choice?: ServedVoiceChoice | null): VoiceModuleDraft {
  const a = value.advanced;
  return {
    voiceId: receptionVoiceId(value, choice),
    ...(isPreset(value.style) ? { sampleStyle: value.style } : {}),
    style: { speed: paceNotch(value).index },
    patience: value.patience,
    bargeIn: value.bargeIn,
    languageLock: value.languageLock,
    noiseReduction: value.noiseReduction,
    keyTerms: value.keyTerms,
    pronunciations: value.pronunciations,
    // The limits + speed every viewer is served; the admin fields only when served (admin).
    advanced: {
      speed: a.speed,
      minInterruptionMs: a.minInterruptionMs,
      idleHangupSec: a.idleHangupSec,
      maxDurationMin: a.maxDurationMin,
      ...(isLanguageHint(a.languageHint) ? { languageHint: a.languageHint } : {}),
      ...(typeof a.fillers === "boolean" ? { fillers: a.fillers } : {}),
      ...(typeof a.speakingStyle === "string" ? { speakingStyle: a.speakingStyle } : {}),
    },
  };
}

export function receptionModuleProps(input: ReceptionModuleInput): ReceptionModuleProps {
  const { value, choice } = input;
  const nameOf = input.nameOf ?? defaultName;
  let voices: VoiceOption[];
  if (choice) {
    // VoiceBrick's ChoicePicker order: the recommended interleaved female | male, then the rest.
    voices = choiceVoices(choice, { gender: "all", showAll: true, selected: null }).map((o) => ({
      id: voiceSlug(o.id),
      name: nameOf(o.id),
      gender: o.gender === "m" ? "male" : "female",
      ...(o.sampleUrl ? { sampleUrl: o.sampleUrl } : {}),
      ...(o.recommended ? { featured: true } : {}),
    }));
  } else {
    const available = input.availableVoices ?? VOICE_SLUGS;
    voices = pickerVoices(available, { gender: "all", showAll: true, selected: value.voiceId }).map((slug) => {
      const url = input.sampleUrl?.(slug, value.style) ?? null;
      return {
        id: slug,
        name: nameOf(slug),
        gender: genderOf(slug) === "m" ? "male" : "female",
        ...(url ? { sampleUrl: url } : {}),
        ...(RECOMMENDED_VOICES.includes(slug) ? { featured: true } : {}),
      };
    });
  }
  return {
    voices,
    value: receptionDraft(value, choice),
    capabilities: receptionCapabilities(input),
    previewRate: listenPlaybackRate(choice, value),
    devFields: { limitRanges: ADVANCED_LIMITS, speedRange: SPEED_LIMITS },
  };
}

/** What receptionApply needs besides the edit: the served choice and the voice AS SERVED (VoiceBrick's servedName). */
export interface ReceptionApplyContext {
  choice?: ServedVoiceChoice | null;
  /** The voice as served (VoiceBrick's servedName ref): re-picking the voice the calls use sends it back unchanged. */
  servedVoiceId?: string;
}

/** The edits whose v2 key IS the v1 key (top level). */
const SAME_KEY = { patience: "patience", bargeIn: "bargeIn", languageLock: "languageLock", noise: "noiseReduction", keyTerms: "keyTerms", pronunciations: "pronunciations" } as const;
/** The edits of a VoiceV2.advanced key (= the v1 advanced key). */
const ADVANCED_KEY = { devSpeed: "speed", adminLanguageHint: "languageHint", adminFillers: "fillers", adminSpeakingStyle: "speakingStyle" } as const;

const own = <T extends object>(o: T, k: string): k is Extract<keyof T, string> => Object.prototype.hasOwnProperty.call(o, k);

/**
 * SAVE, one edit: the v1 patch VoiceBrick's own handler sends for it (null = the edit has no reception control, or
 * no value: nothing changes). The client merge and the server re-validate every value.
 */
export function receptionPatch(draft: VoiceModuleDraft, edit: VoiceModuleEdit, ctx: ReceptionApplyContext = {}): Record<string, unknown> | null {
  const k = edit.kind;
  if (own(SAME_KEY, k)) {
    const key = SAME_KEY[k];
    const v = draft[key];
    return v === undefined ? null : { [key]: Array.isArray(v) ? [...v] : v };
  }
  if (own(ADVANCED_KEY, k)) {
    const key = ADVANCED_KEY[k];
    const v = draft.advanced?.[key];
    return v === undefined || (key === "languageHint" && !isLanguageHint(v)) ? null : { advanced: { [key]: v } };
  }
  switch (edit.kind) {
    case "devLimit": {
      const n = draft.advanced?.[edit.key];
      return n === undefined ? null : { advanced: { [edit.key]: n } };
    }
    case "voice": {
      // ChoicePicker: onPick(id) → id === choice.current ? servedName : voiceSlug(id).
      const { choice } = ctx;
      if (!draft.voiceId) return null;
      if (!choice) return { voiceId: draft.voiceId };
      const picked = choice.options.find((o) => voiceSlug(o.id) === draft.voiceId);
      if (!picked) return null;
      return { voiceId: picked.id === choice.current ? (ctx.servedVoiceId ?? draft.voiceId) : voiceSlug(picked.id) };
    }
    case "preset":
      // sampleStyle → the v1 style (VOICE_STYLES). An unknown id never reaches the merge.
      return draft.sampleStyle && (VOICE_STYLES as readonly string[]).includes(draft.sampleStyle) ? { style: draft.sampleStyle } : null;
    case "pace": {
      // The speed stop → its v1 pace (PaceSlider: onPace(PACES[i])); the same notch also clears a custom speed.
      const i = draft.style.speed;
      return typeof i === "number" && Number.isInteger(i) && i >= 0 && i < VOICE_PACES.length ? { pace: VOICE_PACES[i] } : null;
    }
    case "paceReset":
      // « Réinitialiser »: onPace("normal").
      return { pace: "normal" };
    default:
      // engine / language / scale: reception has none of these controls (their capabilities are off).
      return null;
  }
}

/**
 * One module edit → reception's next ClientVoice, through VoiceBrick's apply() (mergeClientVoice). An edit with no
 * reception control returns `prev` itself (nothing changes, nothing dirty).
 */
export function receptionApply(prev: ClientVoice, draft: VoiceModuleDraft, edit: VoiceModuleEdit, ctx: ReceptionApplyContext = {}): ClientVoiceParse {
  const patch = receptionPatch(draft, edit, ctx);
  if (!patch) return { ok: true, value: prev };
  return mergeClientVoice(prev, patch);
}
