// Q3 (VP item 5c): what differs from the SAVED value (VoiceModuleProps.saved), per control and per section, and
// « Réinitialiser » per control: back to the SAVED value (never a factory default). Pure, hook-free.
//   - The pace keeps TODAY's meaning (recorded in scripts/tests/voice-module-reception-states.test.ts): its own
//     « Réinitialiser » goes back to « Normal » (./style-edits.ts resetPace), shown off Normal; it gets no second
//     reset here.
//   - Compared the way each control SHOWS its value: an unset scale shows its default stop, an unset « Plus de
//     réglages » field its fallback (./more-fields/limits.ts FIELD_FALLBACK), an unset pace « Normal ».
//   - Sections: style (preset, pace), more (the fine scales, the « Plus de réglages » fields), developer (our limits,
//     the exact speed, the admin voice-profile fields). Only a control ON SCREEN counts (its capability on). The
//     described admin fields are the site's (their values are not in the draft): not compared.
import { FIELD_FALLBACK } from "./more-fields/limits";
import { editScale, editTone, paceIndex, SCALE_DEFAULT, type StyleEditResult } from "./style-edits";
import { DEV_LIMIT_KEYS, type FineScaleKey, type VoiceModuleCapabilities, type VoiceModuleDraft } from "./types";

/** The controls with their own « Réinitialiser » (to the saved value). */
export const RESETTABLE = ["preset", "tone", "scale.warmth", "scale.emotion", "patience", "bargeIn", "languageLock", "noise", "keyTerms", "pronunciations"] as const;
export type ResettableKey = (typeof RESETTABLE)[number];

export type VmSection = "style" | "more" | "developer";

const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

const shown = {
  scale: (d: VoiceModuleDraft, k: FineScaleKey) => d.scales[k] ?? SCALE_DEFAULT,
  patience: (d: VoiceModuleDraft) => d.patience ?? FIELD_FALLBACK.patience,
  bargeIn: (d: VoiceModuleDraft) => d.bargeIn ?? FIELD_FALLBACK.bargeIn,
  languageLock: (d: VoiceModuleDraft) => d.languageLock ?? FIELD_FALLBACK.languageLock,
  noise: (d: VoiceModuleDraft) => d.noiseReduction ?? FIELD_FALLBACK.noiseReduction,
  keyTerms: (d: VoiceModuleDraft) => d.keyTerms ?? [],
  pronunciations: (d: VoiceModuleDraft) => d.pronunciations ?? [],
};

/**
 * The controls ON SCREEN whose value differs from the saved one, by key: the resettable keys above, plus "pace"
 * and the developer keys ("dev.<limit>", "dev.speed", "admin.languageHint" / "admin.fillers" / "admin.speakingStyle").
 * No saved value → none.
 */
export function changedControls(value: VoiceModuleDraft, saved: VoiceModuleDraft | undefined, cap: VoiceModuleCapabilities): Set<string> {
  const out = new Set<string>();
  if (!saved) return out;
  const add = (k: string, differs: boolean) => differs && out.add(k);
  if (cap.presets) add("preset", value.preset !== saved.preset);
  if (cap.tone && "offered" in cap.tone) add("tone", value.tone !== saved.tone);
  if (cap.pace) add("pace", paceIndex(value.pace) !== paceIndex(saved.pace));
  for (const k of cap.fineScales) add(`scale.${k}`, shown.scale(value, k) !== shown.scale(saved, k));
  if (cap.patience) add("patience", shown.patience(value) !== shown.patience(saved));
  if (cap.bargeIn) add("bargeIn", shown.bargeIn(value) !== shown.bargeIn(saved));
  if (cap.languageLock) add("languageLock", shown.languageLock(value) !== shown.languageLock(saved));
  if (cap.noise) add("noise", shown.noise(value) !== shown.noise(saved));
  if (cap.keyTerms) add("keyTerms", !same(shown.keyTerms(value), shown.keyTerms(saved)));
  if (cap.pronunciations) add("pronunciations", !same(shown.pronunciations(value), shown.pronunciations(saved)));
  if (cap.developer) {
    const a = value.dev ?? {};
    const b = saved.dev ?? {};
    if (cap.devLimits && a.limits) for (const k of DEV_LIMIT_KEYS) add(`dev.${k}`, a.limits[k] !== b.limits?.[k]);
    if (cap.devSpeed && a.speed !== undefined) add("dev.speed", (a.speed ?? null) !== (b.speed ?? null));
    if (cap.adminLanguageHint && a.languageHint !== undefined) add("admin.languageHint", a.languageHint !== b.languageHint);
    if (cap.adminFillers && a.fillers !== undefined) add("admin.fillers", a.fillers !== b.fillers);
    if (cap.adminSpeakingStyle && a.speakingStyle !== undefined) add("admin.speakingStyle", (a.speakingStyle ?? "") !== (b.speakingStyle ?? ""));
  }
  return out;
}

/** The section a changed control belongs to. */
export function sectionOf(key: string): VmSection {
  if (key === "preset" || key === "pace") return "style";
  if (/^(dev|admin)\./.test(key)) return "developer";
  return "more";
}

/** The sections whose controls changed (StyleSection draws the « Modifié » mark on the two disclosures only). */
export function modifiedSections(changed: ReadonlySet<string>): Set<VmSection> {
  return new Set([...changed].map(sectionOf));
}

/**
 * « Réinitialiser » on one control: the draft with that control back to its SAVED value, and the edit kind the
 * control's own edits use (the site's adapter applies it like any edit of that control). null = nothing to reset.
 */
export function resetToSaved(value: VoiceModuleDraft, saved: VoiceModuleDraft | undefined, key: ResettableKey): StyleEditResult | null {
  if (!saved) return null;
  switch (key) {
    case "preset":
      return value.preset === saved.preset || saved.preset === null ? null : [{ ...value, preset: saved.preset }, { kind: "preset" }];
    case "tone":
      return saved.tone === undefined || value.tone === saved.tone ? null : editTone(value, saved.tone);
    case "scale.warmth":
    case "scale.emotion": {
      const k = key === "scale.warmth" ? "warmth" : "emotion";
      return shown.scale(value, k) === shown.scale(saved, k) ? null : editScale(value, k, shown.scale(saved, k));
    }
    case "patience":
      return [{ ...value, patience: shown.patience(saved) }, { kind: "patience" }];
    case "bargeIn":
      return [{ ...value, bargeIn: shown.bargeIn(saved) }, { kind: "bargeIn" }];
    case "languageLock":
      return [{ ...value, languageLock: shown.languageLock(saved) }, { kind: "languageLock" }];
    case "noise":
      return [{ ...value, noiseReduction: shown.noise(saved) }, { kind: "noise" }];
    case "keyTerms":
      return [{ ...value, keyTerms: [...shown.keyTerms(saved)] }, { kind: "keyTerms" }];
    case "pronunciations":
      return [{ ...value, pronunciations: shown.pronunciations(saved).map((p) => ({ ...p })) }, { kind: "pronunciations" }];
  }
}
