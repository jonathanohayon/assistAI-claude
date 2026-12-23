// A refused voice save, ON its controls (VP, Q2 item 1). The site maps the 400's `fields` to neutral ids (its own
// fieldIdOf) and hands them to the module as DATA (VoiceModuleProps.fieldErrors). Here, pure:
//   - which control each id names, and whether that control is ON SCREEN for these props (its capability on, its
//     data present): placed → the module shows the sentence (./field-sentences.ts) on it, aria-invalid + described
//     by it, focus on the FIRST one, announced once in a polite live region;
//   - unplaced = an unknown id, an id with no control, or a control that is not on screen → the SITE shows its own
//     generic sentence where it shows it today (fieldErrorPlacement tells it);
//   - an edit of a control clears that control's ids (remainingFieldErrors), keeping the others.
// The control keys are internal; nothing here names a supplier.
import { TONE_MESSAGES } from "./tone-messages";
import { fieldSentence } from "./field-sentences";
import type { AdminField, AdminFieldSet, ModuleOption, VoiceModuleCapabilities, VoiceModuleEdit, VoiceModuleLocale, VoiceModuleProps } from "./types";

/**
 * The engine options this viewer may see: admin-only ones only for an admin, except the one already selected
 * (a select must show its value; the site decides what is stored, the module never hides it).
 */
export function visibleEngines(
  engines: readonly ModuleOption[] | undefined,
  capabilities: Pick<VoiceModuleCapabilities, "admin">,
  selected: string | null,
): ModuleOption[] {
  return (engines ?? []).filter((o) => !o.adminOnly || capabilities.admin || o.id === selected);
}

/** Neutral id → the module control that edits it (ids a described admin field may carry are below). */
const CONTROL_OF_ID: Record<string, string> = {
  voiceId: "voice",
  style: "preset",
  pace: "pace",
  "style.speed": "pace",
  "style.warmth": "scale.warmth",
  "style.emotion": "scale.emotion",
  patience: "patience",
  bargeIn: "bargeIn",
  languageLock: "languageLock",
  noiseReduction: "noise",
  keyTerms: "keyTerms",
  pronunciations: "pronunciations",
  language: "language",
  "language.preferred": "language",
  engine: "engine",
  "advanced.speed": "dev.speed",
  "advanced.minInterruptionMs": "dev.minInterruptionMs",
  "advanced.idleHangupSec": "dev.idleHangupSec",
  "advanced.maxDurationMin": "dev.maxDurationMin",
  "advanced.languageHint": "admin.languageHint",
  "advanced.fillers": "admin.fillers",
  "advanced.speakingStyle": "admin.speakingStyle",
};

/** The control key of a described admin field carrying `fieldId` (AdminField.fieldId, the site's neutral id). */
export const describedKey = (fieldId: string): string => `described.${fieldId}`;

/** The props the placement reads. */
export type FieldErrorScreen = Pick<VoiceModuleProps, "capabilities" | "value" | "voices" | "engines" | "languages" | "devFields" | "adminFields">;

const describedFieldIds = (set: AdminFieldSet | undefined): Set<string> => {
  const out = new Set<string>();
  for (const f of [...(set?.fields ?? []), ...(set?.tail ?? [])] as AdminField[]) {
    if ((f.type === "select" || f.type === "text" || f.type === "toggle") && typeof f.fieldId === "string") out.add(f.fieldId);
  }
  return out;
};

/** Whether the control `key` is in the module's DOM for these props (a closed disclosure counts: it is opened). */
export function controlOnScreen(key: string, p: FieldErrorScreen): boolean {
  const cap = p.capabilities;
  const dev = p.value.dev;
  const devPanel = cap.developer === true;
  switch (key) {
    case "engine":
      return cap.engineRow && visibleEngines(p.engines, cap, p.value.engineId).length > 0;
    case "language":
      return cap.languageRow && (p.languages ?? []).length >= 2;
    case "voice":
      return cap.voiceChoice !== false && p.voices.length > 0;
    case "preset":
      return cap.presets;
    case "tone":
      return cap.tone !== undefined && "offered" in cap.tone;
    case "pace":
      return cap.pace;
    case "scale.warmth":
    case "scale.emotion":
      return cap.moreSettings && cap.fineScales.includes(key.slice("scale.".length) as "warmth" | "emotion");
    case "patience":
    case "bargeIn":
    case "languageLock":
    case "noise":
    case "keyTerms":
    case "pronunciations":
      return cap[key] === true;
    case "dev.minInterruptionMs":
    case "dev.idleHangupSec":
    case "dev.maxDurationMin":
      return devPanel && cap.devLimits === true && dev?.limits !== undefined && p.devFields !== undefined;
    case "dev.speed":
      return devPanel && cap.devSpeed === true && dev?.speed !== undefined && p.devFields !== undefined;
    case "admin.languageHint":
      return devPanel && cap.adminLanguageHint === true && dev?.languageHint !== undefined;
    case "admin.fillers":
      return devPanel && cap.adminFillers === true && dev?.fillers !== undefined;
    case "admin.speakingStyle":
      return devPanel && cap.adminSpeakingStyle === true && dev?.speakingStyle !== undefined;
    default:
      if (key.startsWith("described.")) return devPanel && cap.adminEngine === true && describedFieldIds(p.adminFields).has(key.slice("described.".length));
      return false;
  }
}

/** The control an id lands on for these props, or null (unknown id, no control, control not on screen). */
export function controlFor(id: string, p: FieldErrorScreen): string | null {
  if (fieldSentence("fr", id) === null) return null;
  const own = CONTROL_OF_ID[id];
  if (own && controlOnScreen(own, p)) return own;
  // The same id names the tone, where the site shows « Ton » and not the preset chips.
  if (id === "style" && controlOnScreen("tone", p)) return "tone";
  // An admin's described field (reception's engine block) that says it edits this id.
  return controlOnScreen(describedKey(id), p) ? describedKey(id) : null;
}

const unique = (ids: readonly string[]): string[] => [...new Set(ids.filter((x) => typeof x === "string" && x !== ""))];

/** Placed (shown on a control) vs unplaced (the site's generic sentence). Order kept, duplicates dropped. */
export function fieldErrorPlacement(ids: readonly string[] | undefined, p: FieldErrorScreen): { placed: string[]; unplaced: string[] } {
  const placed: string[] = [];
  const unplaced: string[] = [];
  for (const id of unique(ids ?? [])) (controlFor(id, p) ? placed : unplaced).push(id);
  return { placed, unplaced };
}

/** One placed error, as a control draws it: the sentence and its element id (aria-describedby). */
export interface FieldErrorInfo {
  fieldId: string;
  text: string;
  domId: string;
}

/** Control key → its error (the first id that lands on it wins). */
export type FieldErrorMap = Readonly<Record<string, FieldErrorInfo>>;

export const NO_FIELD_ERRORS: FieldErrorMap = Object.freeze({});

/** The errors to draw, per control. `prefix`: a unique id prefix (the module root's useId). */
export function planFieldErrors(ids: readonly string[] | undefined, p: FieldErrorScreen, locale: VoiceModuleLocale, prefix: string): FieldErrorMap {
  const out: Record<string, FieldErrorInfo> = {};
  for (const id of unique(ids ?? [])) {
    const key = controlFor(id, p);
    if (!key || out[key]) continue;
    out[key] = { fieldId: id, text: key === "tone" ? TONE_MESSAGES[locale].refused : fieldSentence(locale, id)!, domId: `${prefix}-field-error-${key.replace(/[^A-Za-z0-9_-]/g, "-")}` };
  }
  return out;
}

/** The ids each edit kind clears (its own control's). */
function idsOfEdit(edit: VoiceModuleEdit, adminFields: AdminFieldSet | undefined): string[] {
  switch (edit.kind) {
    case "engine":
      return ["engine"];
    case "language":
      return ["language", "language.preferred"];
    case "voice":
      return ["voiceId"];
    case "preset":
      return ["style"];
    case "tone":
      return ["style"];
    case "pace":
    case "paceReset":
      return edit.clearsExactSpeed ? ["pace", "style.speed", "advanced.speed"] : ["pace", "style.speed"];
    case "scale":
      return [`style.${edit.key}`];
    case "noise":
      return ["noiseReduction"];
    case "patience":
    case "bargeIn":
    case "languageLock":
    case "keyTerms":
    case "pronunciations":
      return [edit.kind];
    case "devLimit":
      return [`advanced.${edit.key}`];
    case "devSpeed":
      return ["advanced.speed"];
    case "adminLanguageHint":
      return ["advanced.languageHint"];
    case "adminFillers":
      return ["advanced.fillers"];
    case "adminSpeakingStyle":
      return ["advanced.speakingStyle"];
    case "adminField": {
      const f = [...(adminFields?.fields ?? []), ...(adminFields?.tail ?? [])].find((x) => x.id === edit.id);
      return f && "fieldId" in f && typeof f.fieldId === "string" ? [f.fieldId] : [];
    }
    default:
      return [];
  }
}

/**
 * The ids still standing after an edit: the edited control's are cleared, the others kept. Nothing cleared → the
 * SAME array (a site keeps it as is: the module neither re-focuses nor re-announces).
 */
export function remainingFieldErrors(ids: readonly string[], edit: VoiceModuleEdit, adminFields?: AdminFieldSet): readonly string[] {
  const gone = new Set(idsOfEdit(edit, adminFields));
  return ids.some((id) => gone.has(id)) ? ids.filter((id) => !gone.has(id)) : ids;
}

/**
 * A NEW refusal (focus + announce) vs a list that only shrank because the owner fixed a control (neither): a
 * non-empty list that is not a strict subset of the previous one. A site passes a new array on every refusal.
 */
export function isNewRefusal(prev: readonly string[] | undefined, next: readonly string[] | undefined): boolean {
  const n = unique(next ?? []);
  if (n.length === 0) return false;
  const p = new Set(unique(prev ?? []));
  return !(n.length < p.size && n.every((id) => p.has(id)));
}

/** The attribute that draws THE focus ring without :focus-visible (voice-module.css). */
export const FORCE_RING_ATTR = "data-vm-force-ring";
const FORCE_RING_CLEARS = ["input", "change", "click", "blur"] as const;

/**
 * VP 17/12: the refusal's programmatic focus move must SHOW where it took the person, on every browser (the focus()
 * option `focusVisible` is recent and a focus after a mouse click shows no ring otherwise). Sets FORCE_RING_ATTR on
 * the control, removed on its next input / change / click / blur (once; the listeners go with it). Returns the clear.
 */
export function forceFocusRing(el: Pick<HTMLElement, "setAttribute" | "removeAttribute" | "addEventListener" | "removeEventListener">): () => void {
  el.setAttribute(FORCE_RING_ATTR, "");
  const clear = () => {
    el.removeAttribute(FORCE_RING_ATTR);
    for (const t of FORCE_RING_CLEARS) el.removeEventListener(t, clear);
  };
  for (const t of FORCE_RING_CLEARS) el.addEventListener(t, clear);
  return clear;
}
