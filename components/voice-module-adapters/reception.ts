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
//   receptionApply: one module edit → the next ClientVoice through the SAME path VoiceBrick uses
//     (apply() → mergeClientVoice, voice-client.ts), so the form's voicePatch (voice-ui.ts) and the PUT body stay
//     byte-identical. Pace notch 0..4 ↔ VOICE_PACES; the module's preset ids ARE reception's style values
//     (VOICE_STYLES = warm / professional / dynamic / calm = STYLE_PRESET_IDS, pinned by the unit).
import type { StylePresetId, VoiceModuleCapabilities, VoiceModuleDevData, VoiceModuleDevDraft, VoiceModuleDraft, VoiceModuleEdit, VoiceOption, VoiceSampleLanguage } from "@/components/voice-module/types";
import { LANGUAGE_HINT_IDS, STYLE_PRESET_IDS } from "@/components/voice-module/types";
import { catalogueIdOfSlug, voiceName, voiceSlug } from "@/lib/voice/voice-label";
import { neutralFieldIds } from "./field-ids";

import { mergeClientVoice, STYLE_SELECTOR_TENANT_VISIBLE, VOICE_PACES, VOICE_SLUGS, VOICE_STYLES, type ClientVoice, type ClientVoiceParse } from "@/components/bricks/voice/voice-client";
import {
  ADVANCED_LIMITS,
  choiceVoices,
  genderOf,
  listenPlaybackRate,
  paceNotch,
  patienceToScreen,
  pickerVoices,
  RECOMMENDED_VOICES,
  screenToPatience,
  selectedChoice,
  showLevel3,
  SPEED_LIMITS,
  type ServedVoiceChoice,
} from "@/components/bricks/voice/voice-ui";

/**
 * What differs between the surfaces that mount reception's voice data (the SAME ClientVoice, the same save path):
 * reception's tile (here), the outbound agent editor (./outbound-agent.ts), the dashboard « wow » preview
 * (./wow-preview.ts). Each is the props VoiceBrick got on that surface, as data.
 */
export interface ReceptionSurface {
  /** VoiceBrick's showPace on that surface. */
  showPace: boolean;
  /** The mic test card (VoiceBrick's liveTestLink → the live-test panel it pointed to). */
  micTest: boolean;
  /** The live test's outbound agent (LiveTestPanelLK's agentId): the token request carries it, body unchanged. */
  agentId?: string;
  /**
   * The HOST names the voice right above the module (reception's open tile header: « Voix / Liat · féminine »): the
   * module's summary line then leaves the voice out (capability summaryVoice false), so it is named once (Q2, VP D).
   */
  hostNamesVoice?: boolean;
}

/** Reception's tile: config-form.tsx passed showPace and a liveTestLink to its page's live-test column; its header
 *  subtitle (receptionVoiceSummary) names the voice, collapsed and open. */
export const RECEPTION_SURFACE: ReceptionSurface = { showPace: true, micTest: true, hostNamesVoice: true };

/** What config-form.tsx hands VoiceBrick today (app/[locale]/dashboard/config-form.tsx), plus the viewer's developer mode. */
export interface ReceptionModuleInput {
  value: ClientVoice;
  isAdmin: boolean;
  /** The tenant's developer mode (VoiceBrick's useDeveloperMode(asUserId).on). */
  developerMode: boolean;
  /** Only where the call honours pace (the receptionist). Default false, as VoiceBrick. */
  showPace?: boolean;
  /**
   * The mic test card. Default true (reception: its live-test room). A surface with no live test today turns it
   * off: the outbound editor before its agent is saved, the dashboard « wow » preview (mock, no test at all).
   */
  micTest?: boolean;
  /** V8c: the server's voice choice for the account's engine (our ids). Absent: today's slug list. */
  choice?: ServedVoiceChoice | null;
  /** The slugs offered without a choice (default: all, as VoiceBrick). */
  availableVoices?: readonly string[];
  /** The listed sample (no choice): VoiceBrick's useVoiceSample(language) / its `sampleUrl` override. */
  sampleUrl?: (voiceId: string, style: ClientVoice["style"]) => string | null;
  /** The card name (the page passes useVoiceName()); default: the one name map. */
  nameOf?: (idOrSlug: string) => string;
  /** ReceptionSurface.hostNamesVoice: the summary line leaves the voice out (capability summaryVoice false). */
  hostNamesVoice?: boolean;
  /**
   * The ONE language every sample is in (useVoiceSample's language; the served choice's samples use the same rule,
   * lib/voice/choice-load.ts choiceSampleLanguage): the module says it under the cards (Q2, « Écouter » honesty).
   */
  sampleLanguage?: VoiceSampleLanguage;
}

export interface ReceptionModuleProps {
  voices: VoiceOption[];
  value: VoiceModuleDraft;
  capabilities: VoiceModuleCapabilities;
  /** « Écouter »'s rate for the pace on screen (listenPlaybackRate, server-computed; 1 without a choice). */
  previewRate: number;
  /** The developer fields' validation data: VoiceBrick's own ADVANCED_LIMITS / SPEED_LIMITS. */
  devFields: VoiceModuleDevData;
  /**
   * Q2 (VP, one sentence on both sites): the voice saved is not offered for the language the calls run in (the
   * served choice's engine × language guard), so the calls use its equivalent (`choice.current`, the selected
   * card): the module's « Voix équivalente pour cette langue… » line, as vox. Before: no line on reception.
   */
  voiceNote?: "closestLanguage";
  /** The samples' one language (data, VoiceModuleProps.sampleLanguage). */
  sampleLanguage?: VoiceSampleLanguage;
}

const isPreset = (s: string): s is StylePresetId => (STYLE_PRESET_IDS as readonly string[]).includes(s);

const defaultName = (idOrSlug: string): string => voiceName(idOrSlug) ?? voiceName(catalogueIdOfSlug(idOrSlug) ?? "") ?? idOrSlug;

/** TODAY's VoiceBrick gating, exactly. */
export function receptionCapabilities(input: Pick<ReceptionModuleInput, "isAdmin" | "developerMode" | "showPace" | "micTest" | "hostNamesVoice">): VoiceModuleCapabilities {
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
    micTest: input.micTest !== false,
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
    // Q2 (VP D): the voice named once, by the host's header, where the host shows it.
    ...(input.hostNamesVoice ? { summaryVoice: false } : {}),
  };
}

/** The card id the module selects: choice mode = the slug of the selected option (VoiceBrick's selectedChoice); else the slug on screen. */
export function receptionVoiceId(value: ClientVoice, choice: ServedVoiceChoice | null | undefined): string {
  if (!choice) return value.voiceId;
  const sel = selectedChoice(choice, value.voiceId);
  return sel ? voiceSlug(sel) : value.voiceId;
}

/** The module's draft for a ClientVoice. A kept custom speed sits on its nearest notch (paceNotch). */
export function receptionDraft(value: ClientVoice, choice?: ServedVoiceChoice | null): VoiceModuleDraft {
  return {
    engineId: null,
    language: null,
    voiceId: receptionVoiceId(value, choice),
    preset: isPreset(value.style) ? value.style : null,
    pace: paceNotch(value).index,
    scales: {},
    // « Plus de réglages »: the slider shows patience flipped (VoiceBrick: patienceToScreen).
    patience: patienceToScreen(value.patience),
    bargeIn: value.bargeIn,
    languageLock: value.languageLock,
    noiseReduction: value.noiseReduction,
    keyTerms: value.keyTerms,
    pronunciations: value.pronunciations,
    dev: receptionDevDraft(value),
  };
}

const isLanguageHint = (s: unknown): s is NonNullable<VoiceModuleDevDraft["languageHint"]> => (LANGUAGE_HINT_IDS as readonly unknown[]).includes(s);

/** The developer fields' values: the limits + speed every viewer is served; the admin fields only when served (admin). */
export function receptionDevDraft(value: ClientVoice): VoiceModuleDevDraft {
  const a = value.advanced;
  return {
    limits: { minInterruptionMs: a.minInterruptionMs, idleHangupSec: a.idleHangupSec, maxDurationMin: a.maxDurationMin },
    speed: a.speed,
    ...(isLanguageHint(a.languageHint) ? { languageHint: a.languageHint } : {}),
    ...(typeof a.fillers === "boolean" ? { fillers: a.fillers } : {}),
    ...(typeof a.speakingStyle === "string" ? { speakingStyle: a.speakingStyle } : {}),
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
    ...(receptionServesEquivalent(value, choice) ? { voiceNote: "closestLanguage" as const } : {}),
    ...(input.sampleLanguage ? { sampleLanguage: input.sampleLanguage } : {}),
  };
}

/** The saved voice is not among the served options and the calls use another one (`current`): its equivalent. */
export function receptionServesEquivalent(value: Pick<ClientVoice, "voiceId">, choice: ServedVoiceChoice | null | undefined): boolean {
  if (!choice || choice.current === null || !value.voiceId) return false;
  if (choice.options.some((o) => voiceSlug(o.id) === value.voiceId)) return false;
  return voiceSlug(choice.current) !== value.voiceId;
}

/**
 * Q2 (VP): a refused voice save's NEUTRAL field ids, for the module (VoiceModuleProps.fieldErrors). Only the save's
 * 400 invalid_voice_config names fields (« voice.<id> », lib/api/refusal.ts); each goes through fieldIdOf (unlisted
 * → UNKNOWN_FIELD, which the module never places: the generic sentence shows), duplicates dropped. null = not that refusal (the form's other sentences apply).
 */
export function receptionVoiceFieldErrors(status: number, body: unknown): string[] | null {
  const b = body && typeof body === "object" ? (body as { error?: unknown; fields?: unknown }) : null;
  if (status !== 400 || b?.error !== "invalid_voice_config") return null;
  return neutralFieldIds(b.fields);
}

/** What receptionApply needs besides the edit: the served choice and the voice AS SERVED (VoiceBrick's servedName). */
export interface ReceptionApplyContext {
  choice?: ServedVoiceChoice | null;
  /** The voice as served (VoiceBrick's servedName ref): re-picking the voice the calls use sends it back unchanged. */
  servedVoiceId?: string;
}

/** The patch VoiceBrick's own handler sends for that edit (null = the edit has no reception control: nothing changes). */
export function receptionPatch(draft: VoiceModuleDraft, edit: VoiceModuleEdit, ctx: ReceptionApplyContext = {}): Record<string, unknown> | null {
  switch (edit.kind) {
    case "voice": {
      const { choice } = ctx;
      if (!draft.voiceId) return null;
      if (!choice) return { voiceId: draft.voiceId };
      // ChoicePicker: onPick(id) → id === choice.current ? servedName : voiceSlug(id).
      const picked = choice.options.find((o) => voiceSlug(o.id) === draft.voiceId);
      if (!picked) return null;
      return { voiceId: picked.id === choice.current ? (ctx.servedVoiceId ?? draft.voiceId) : voiceSlug(picked.id) };
    }
    case "preset":
      // The style chips: { style } (VOICE_STYLES). An unknown id never reaches the merge.
      return draft.preset && (VOICE_STYLES as readonly string[]).includes(draft.preset) ? { style: draft.preset } : null;
    case "pace": {
      const i = draft.pace;
      // PaceSlider: onPace(PACES[i]); touching the slider on the same notch also clears a custom speed (merge rule).
      // `clearsExactSpeed` (the module's « Custom » touch) maps to the SAME { pace }: mergeClientVoice clears
      // advanced.speed whenever a pace is written without a speed, exactly as VoiceBrick's touch → apply({ pace }).
      return typeof i === "number" && Number.isInteger(i) && i >= 0 && i < VOICE_PACES.length ? { pace: VOICE_PACES[i] } : null;
    }
    case "paceReset":
      // « Réinitialiser »: onPace("normal") (clears a custom speed the same way, with or without clearsExactSpeed).
      return { pace: "normal" };
    // « Plus de réglages »: the value VoiceBrick's level-2 control hands apply().
    case "patience":
      // Slider: apply({ patience: screenToPatience(screen) }).
      return typeof draft.patience === "number" ? { patience: screenToPatience(draft.patience) } : null;
    case "bargeIn":
      return typeof draft.bargeIn === "boolean" ? { bargeIn: draft.bargeIn } : null;
    case "languageLock":
      return typeof draft.languageLock === "boolean" ? { languageLock: draft.languageLock } : null;
    case "noise":
      return typeof draft.noiseReduction === "number" ? { noiseReduction: draft.noiseReduction } : null;
    case "keyTerms":
      return Array.isArray(draft.keyTerms) ? { keyTerms: [...draft.keyTerms] } : null;
    case "pronunciations":
      return Array.isArray(draft.pronunciations) ? { pronunciations: [...draft.pronunciations] } : null;
    // « Réglages développeur »: the very patches VoiceBrick level 3 sends (applyAdvanced / VoiceAdminFields onPatch).
    case "devLimit": {
      // NumberField: applyAdvanced({ [k]: n }).
      const n = draft.dev?.limits?.[edit.key];
      return typeof n === "number" ? { advanced: { [edit.key]: n } } : null;
    }
    case "devSpeed": {
      // SpeedField: applyAdvanced({ speed }), null = follows the pace.
      const speed = draft.dev?.speed;
      return speed === null || typeof speed === "number" ? { advanced: { speed } } : null;
    }
    case "adminLanguageHint":
      // EnumSelect languageHint: adv({ languageHint: v }).
      return isLanguageHint(draft.dev?.languageHint) ? { advanced: { languageHint: draft.dev.languageHint } } : null;
    case "adminFillers":
      // The fillers select: adv({ fillers: v === "on" }).
      return typeof draft.dev?.fillers === "boolean" ? { advanced: { fillers: draft.dev.fillers } } : null;
    case "adminSpeakingStyle":
      // TextField speakingStyle: adv({ speakingStyle }).
      return typeof draft.dev?.speakingStyle === "string" ? { advanced: { speakingStyle: draft.dev.speakingStyle } } : null;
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
