// Vox's SITE ADAPTER for the ONE voice module (components/voice-module/types.ts). Pure and client-safe.
//
// The state is « Voix et style »'s own (moved here from the deleted components/vox/VoiceStyleBlock.tsx, unchanged):
// the SAVED view (lib/voice/connector-voice-view.ts toBrowserView), the draft over it (components/vox/
// voice-style-draft.ts) and, under M3 (VOX_ENGINE_CHOICE on + the view's engine choice), the engine option on
// screen (components/vox/engine-change.ts). Every rule stays in those files; this adapter only maps:
//   voxModuleProps: the state → the module's { voices, engines, languages, value, capabilities, previewRate }:
//     engineRow   = the state carries the engine choice (the page's engineChoiceOn: render.tsx, the ONE reader
//                   lib/voice/engine-choice-switch.ts + view.engineChoice + view.byOption);
//     languageRow = the view on screen offers call languages (display.languages);
//     fineScales  = the controls the SERVER shows for that engine / language (display / byLanguage controls, the
//                   hidden-control rule) ∩ { warmth, emotion }: a control hidden for an engine stays hidden;
//     pace        = that view shows `speed` (its stop 0..4 = the notch);
//     presets     = false (step 2 opens them, not now); moreSettings = fineScales.length > 0;
//     patience / bargeIn / languageLock / noise / keyTerms / pronunciations = false (reception's fields, never vox's);
//     developer = admin = the viewer is an admin; micTest = the page's mic rule (VOX_MIC_TEST on, the tenant's own
//                   session) AND a test transport (today's gating: never opened wider).
//   voxApply: one module edit → the next state through the SAME draft operations the block used.
//   voxSaveBody: the PATCH body (bodyFor: saveBody / engineSaveBody, editedProfile), kept to the v2 rule « a setting
//     changes only when its own control was edited »: every key whose control has no edit is dropped; nothing → null.
//
// THE AGENT'S ROLE (VP 16/12 stopgap, « Tamara prête sa voix »): in the role "voice" (lib/connectors/types.ts
// ConnectorMode; the agent editor's live draft.mode, components/vox/voice-dirty.ts VoiceAgentRole) the worker speaks
// every line with ONE fixed voice, so nothing of the voice is audible. In that role: voiceChoice / engineRow /
// presets / pace / fineScales / moreSettings / developer are off (the call language and the mic stay), the module
// shows its « lendVoice » line instead of the cards, only a LANGUAGE edit applies (the pick is kept as it was), and
// the save body never carries a voice key (voiceId, style, engineOption). The stored voice is never written by a
// role change; back in "lead" the controls show again with the draft as it was.
import type { ConnectorMode } from "@/lib/connectors/types";
import { fieldErrorPlacement, type FieldErrorScreen } from "@/components/voice-module/field-errors";
import type { EngineHiddenControl, FineScaleKey, ModuleOption, ToneId, VoiceEngineStatus, VoiceModuleCapabilities, VoiceModuleDraft, VoiceModuleEdit, VoiceOption, VoiceSpeedKind } from "@/components/voice-module/types";
import type { BrowserVoiceView } from "@/lib/voice/connector-voice-view";
import type { VoiceSampleUrls } from "@/lib/voice/connector-voice-samples";

import { changeEngine, engineChangeProfile, engineSaveBody, initialEngineState, viewForOption, type EngineSaveBody } from "@/components/vox/engine-change";
import { optionText, servedNow, type EngineName } from "@/components/vox/engine-choice";
import { controlsFor, engineTagFor } from "@/components/vox/voice-style-draft";
import { runVoiceSave, type VoiceSaveOutcome, type VoiceStyleIO, type VoiceStyleSentence } from "@/components/vox/voice-style-client";
import {
  changeLanguage,
  draftDirty,
  draftFromView,
  editDraftScale,
  editedProfile,
  effectiveLanguage,
  languageEntry,
  needsVoice,
  pickVoice,
  saveBody,
  type StyleStop,
  type VoiceEditProfile,
  type VoiceSaveBody,
  type VoiceStyleDraft,
} from "@/components/vox/voice-style-draft";
import { voxCurrentOutsideList, voxPickableVoices, type VoxVoiceChoice, type VoxVoiceOption } from "@/components/vox/voices";

import { neutralFieldIds } from "./field-ids";
import { offeredTones, storedTone, TONE_IN_TEST, tonePatch } from "./vox-tone";
import { VOX_MORE_EDITS, voxMoreAccepts, voxMoreApply, voxMoreCapabilities, voxMoreDirty, voxMoreDraft, voxMoreFromProfile, voxMoreProfile, type VoxMoreValues } from "./vox-more";

// ── The state (moved unchanged from VoiceStyleBlock.tsx) ─────────────────────

/** What « Tester au micro » sends: the save's edited keys, + (M3, switch on) the draft engineOption, exactly as the save sends it. */
export type MicProfile = VoiceEditProfile & { engineOption?: string };

/** `fields` (Q2): a refused save's NEUTRAL field ids (./field-ids.ts), shown on their controls by the module. */
export type VoiceStyleStatus = { kind: "saved" } | { kind: "error"; sentence: VoiceStyleSentence; fields?: string[] } | null;

/** The section's state: the SAVED view, the draft over it, the last answer's line; M3 (engine row on): the option on screen and the saved one. */
export type VoiceStyleState = {
  view: BrowserVoiceView;
  draft: VoiceStyleDraft;
  status: VoiceStyleStatus;
  engine?: { option: string; savedOption: string };
  /** « Plus de réglages » + « Réglages développeur » (vox-more.ts); null / absent = the view carries none (sections off). */
  more?: VoxMoreValues | null;
  /** « Ton » as chosen on screen (vox-tone.ts); absent = not touched since the saved view. */
  tone?: ToneId;
};

/** A fresh state for a view (render, a 200, a 409's view); M3 when `engineOn` and the view carries the choice (the legacy state included). */
export function stateForView(view: BrowserVoiceView, pick: string, engineOn: boolean, status: VoiceStyleStatus = null): VoiceStyleState {
  if (engineOn && view.engineChoice && view.byOption) {
    const e = initialEngineState(view, view.engineChoice, pick);
    return { view, draft: e.draft, status, engine: { option: e.option, savedOption: e.savedOption }, more: voxMoreFromProfile(view.profile) };
  }
  return { view, draft: draftFromView(view, pick), status, more: voxMoreFromProfile(view.profile) };
}

/** The view the screen shows: the saved view, or (M3) the chosen option's. */
export function shownView(state: VoiceStyleState): BrowserVoiceView {
  const { view, engine } = state;
  if (!engine || !view.engineChoice || !view.byOption) return view;
  return viewForOption(view, view.engineChoice, view.byOption, engine.option, engine.savedOption);
}

/** Every key the draft would send: { profile, engineTag, ifMatch } (+ engineOption under M3, when changed); null = nothing. */
export function bodyFor(state: VoiceStyleState): VoiceSaveBody | EngineSaveBody | null {
  const { view, engine, draft } = state;
  if (engine && view.engineChoice && view.byOption) return engineSaveBody(view, view.engineChoice, view.byOption, { ...engine, draft });
  return saveBody(view, draft);
}

/** The tone chosen by hand and not saved yet, when the view offers it; else null. */
export function editedTone(state: Pick<VoiceStyleState, "view" | "tone">): ToneId | null {
  const { tone, view } = state;
  return tone && tone !== storedTone(view.profile) && offeredTones(view)?.includes(tone) ? tone : null;
}

/** The mic's profile: the edited keys of the view on screen; under M3 the DRAFT engineOption (only when it differs from the saved one). */
export function micProfileFor(state: VoiceStyleState): MicProfile {
  const tone = TONE_IN_TEST ? editedTone(state) : null;
  const e = state.engine;
  const edited = editedProfile(shownView(state), state.draft) ?? {};
  const profile = withTone(e ? engineChangeProfile(edited, { ...e, draft: state.draft }) : edited, tone);
  return e && e.option !== e.savedOption ? { ...profile, engineOption: e.option } : profile;
}

/** The profile + the chosen tone (both scales emptied with it; the speed as it was). */
function withTone(profile: VoiceEditProfile, tone: ToneId | null): VoiceEditProfile {
  if (!tone) return profile;
  const patch = tonePatch(tone);
  // The wire takes an emptied scale; the browser view's own type only knows a stop.
  return { ...profile, ...patch, style: { ...profile.style, ...patch.style } } as unknown as VoiceEditProfile;
}

/** Unsaved changes on screen (the editor's marker, the leave warning). */
export function stateDirty(state: VoiceStyleState): boolean {
  if (voxMoreDirty(state.more ?? null, voxMoreFromProfile(state.view.profile))) return true;
  if (editedTone(state)) return true;
  if (!state.engine) return draftDirty(state.view, state.draft);
  return bodyFor(state) !== null || state.engine.option !== state.engine.savedOption || draftDirty(shownView(state), state.draft);
}

/** M3: the engine select changes (decisions 6-7, the block's own voice rule). */
export function withEngine(state: VoiceStyleState, key: string): VoiceStyleState {
  const { view, engine } = state;
  if (!engine || !view.engineChoice || !view.byOption) return state;
  const next = changeEngine(view, view.engineChoice, view.byOption, { ...engine, draft: state.draft }, key);
  return { ...state, draft: next.draft, engine: { option: next.option, savedOption: next.savedOption }, status: null };
}

/**
 * The state after a save's answer. 200: the answer's view, the draft rebuilt from it (never the old draft), the
 * saved line. A refusal with a view (409): that SAVED view in place, the draft reset to it, its sentence. Any other
 * refusal: the draft is kept, its sentence.
 */
export function stateAfterSave(prev: VoiceStyleState, out: VoiceSaveOutcome): VoiceStyleState {
  const engineOn = !!prev.engine;
  if (out.kind === "saved") return stateForView(out.view, prev.draft.pick, engineOn, { kind: "saved" });
  if (out.view) return stateForView(out.view, prev.draft.savedPick, engineOn, { kind: "error", sentence: out.sentence });
  const fields = out.fields?.length ? neutralFieldIds(out.fields) : [];
  return { ...prev, status: { kind: "error", sentence: out.sentence, ...(fields.length ? { fields } : {}) } };
}

/**
 * Q2 (VP): the status line shows its sentence, except a refused save whose EVERY field is on its control (the module
 * shows each sentence there). An unknown id or one whose control is not on screen → the generic « invalid » line,
 * where it is today (a mixed list → both).
 */
export function voxStatusLine(status: VoiceStyleStatus, screen: FieldErrorScreen): "saved" | "error" | null {
  if (!status) return null;
  if (status.kind === "saved") return "saved";
  return status.fields?.length && fieldErrorPlacement(status.fields, screen).unplaced.length === 0 ? null : "error";
}

/** The picker's value for a view: the server's current voice when the picker lists it, else "" (none). */
export function initialPick(choice: VoxVoiceChoice | null): string {
  const listed = voxPickableVoices(choice);
  return choice?.current && listed.some((v) => v.slug === choice.current) ? choice.current : "";
}

/** The URL « Écouter » plays for a voice: its sample in the selected call language, else none. */
export function listenUrl(samples: VoiceSampleUrls, slug: string, language: string | null): string | null {
  return language ? (samples[slug]?.[language] ?? null) : null;
}

/**
 * The voices listed for the DRAFT language (#598): that language's served engine's (view.byLanguage), the saved
 * voice as « current » only on the saved language; without an entry, the server's voiceChoice.
 */
export function voiceChoiceFor(view: BrowserVoiceView, draft: VoiceStyleDraft, voiceChoice: VoxVoiceChoice | null): VoxVoiceChoice | null {
  const entry = languageEntry(view, draft.language);
  if (!entry) return voiceChoice;
  const onSaved = draft.language === effectiveLanguage(view);
  return { current: onSaved ? (voiceChoice?.current ?? null) : null, options: entry.voices.map((v) => ({ ...v })) };
}

// ── Module props ────────────────────────────────────────────────────────────

/** Who looks, and what the page allows (computed on the server: render.tsx). */
export interface VoxViewer {
  /** An admin viewing the account (the admin twin route). */
  admin: boolean;
  /** The page's mic rule (VOX_MIC_TEST on, the tenant's own session that may write) AND a test transport exists. */
  micTest: boolean;
  /** The words the module shows that are vox's own copy: « Comme le compte (recommandé) », a call language's name. */
  labels: { autoEngine: string; language: (code: string) => string };
}

export interface VoxModuleProps {
  voices: VoiceOption[];
  engines?: ModuleOption[];
  languages?: ModuleOption[];
  value: VoiceModuleDraft;
  capabilities: VoiceModuleCapabilities;
  // The module's own lines, as DATA (VoiceModuleProps; the module words them, fr / en / he).
  engineStatus?: VoiceEngineStatus;
  /** With the engine row: the option on screen may misreport the agent's answer / hardly follows the pace (engineNotes). */
  engineInTest?: boolean;
  paceBarely?: boolean;
  /** The mic test runs on another engine than the selected option (the server's engineChoice.storedMismatch). */
  testEngine?: { name: string | null };
  languageNote?: "chooseLanguage";
  voiceNote?: "closestLanguage" | "closestEngine" | "chooseVoice" | "chooseVoiceEngine";
  currentVoiceOutsideList?: { name: string; gender: "female" | "male"; sampleUrl?: string };
  listenHint?: boolean;
  testingScales?: FineScaleKey[];
  /** The lend-voice role: the module's line in place of the cards. */
  voiceChoiceNote?: "lendVoice";
  /** Q3 (VP item 5c): the draft as last saved (voxSavedDraft): « Modifié » + the fine scales' « Réinitialiser ». */
  saved?: VoiceModuleDraft;
  /** How the engine the calls run on takes the speed (the server's word); absent = unknown (no language yet). */
  speedKind?: VoiceSpeedKind;
  /** Q3 (VP items 5d/e): with the engine row, the style controls another engine sets and this one does not ([] = none, the slots still held). */
  engineHidden?: EngineHiddenControl[];
}

const FINE: readonly FineScaleKey[] = ["warmth", "emotion"];

/** The fine scales the SERVER shows on screen for that engine and language, in its order (the hidden-control rule). */
export function voxFineScales(state: VoiceStyleState): FineScaleKey[] {
  return state.draft.scales.map((s) => s.key).filter((k): k is FineScaleKey => (FINE as readonly string[]).includes(k));
}

/** The view on screen shows the speed scale (« Rythme de parole »). */
export function voxPaceShown(state: VoiceStyleState): boolean {
  return state.draft.scales.some((s) => s.key === "speed");
}

/** The role in which Tamara only lends her voice: nothing of the voice section is audible (the header's stopgap). */
export const lendsVoice = (role: ConnectorMode | null | undefined): boolean => role === "voice";

/**
 * Lend-voice ignores an unsaved engine choice (the engine row is hidden and no engineOption is sent): the state over
 * the STORED engine option, so the language row, a language edit and the save's engineTag are the stored engine's
 * (an unsaved option's tag would be refused by the route as 409 engine_changed). No engine state → unchanged.
 */
export function lendState<S extends Omit<VoiceStyleState, "draft" | "status">>(state: S): S {
  const e = state.engine;
  return e && e.option !== e.savedOption ? { ...state, engine: { ...e, option: e.savedOption } } : state;
}

/** The controls the lend-voice role turns off (the call language, the mic test and the admin flag stay). */
const LEND_VOICE_OFF = { voiceChoice: false, engineRow: false, presets: false, pace: false, moreSettings: false, developer: false } as const;

export function voxCapabilities(state: VoiceStyleState, viewer: Pick<VoxViewer, "admin" | "micTest">, role: ConnectorMode = "lead"): VoiceModuleCapabilities {
  if (!lendsVoice(role)) return voxLeadCapabilities(state, viewer);
  const { tone, ...lead } = voxLeadCapabilities(lendState(state), viewer);
  return { ...lead, ...LEND_VOICE_OFF, fineScales: [], ...voxMoreCapabilities(state.more ?? null, role), ...(tone ? { tone: { closed: "role" as const } } : {}) };
}

function voxLeadCapabilities(state: VoiceStyleState, viewer: Pick<VoxViewer, "admin" | "micTest">): VoiceModuleCapabilities {
  // The tone open: it takes the place of the two scales, for everyone on this page.
  const tones = offeredTones(state.view);
  const fineScales = tones ? [] : voxFineScales(state);
  return {
    engineRow: !!(state.engine && state.view.engineChoice && state.view.byOption),
    languageRow: shownView(state).display.languages.length > 0,
    presets: false,
    pace: voxPaceShown(state),
    fineScales,
    moreSettings: fineScales.length > 0,
    developer: viewer.admin,
    admin: viewer.admin,
    micTest: viewer.micTest,
    // Reception's « Plus de réglages » fields: never on vox (no new control for a vox owner, no contract change).
    patience: false,
    bargeIn: false,
    languageLock: false,
    noise: false,
    keyTerms: false,
    pronunciations: false,
    // Reception's « Réglages développeur » fields: none on vox (no new control for owners, no contract change).
    devLimits: false,
    devSpeed: false,
    adminLanguageHint: false,
    adminFillers: false,
    adminSpeakingStyle: false,
    adminEngine: false,
    // VP 18/12: « Plus de réglages » + « Réglages développeur » for every vox owner when the view carries their values.
    ...voxMoreCapabilities(state.more ?? null, "lead"),
    ...(tones ? { tone: tones.length ? { offered: tones } : { closed: "engine" as const } } : {}),
  };
}

/** Q3 (VP item 5c): the module's draft of the SAVED view (the state a 200 / a fresh render would show). */
export function voxSavedDraft(state: VoiceStyleState): VoiceModuleDraft {
  return voxDraft(stateForView(state.view, state.draft.savedPick, !!state.engine));
}

const HIDEABLE: ReadonlyArray<[string, EngineHiddenControl]> = [
  ["speed", "pace"],
  ["warmth", "warmth"],
  ["emotion", "emotion"],
];

/**
 * Q3 (VP items 5d/e): under the engine row (M3), the style controls some engine option of this view sets (any option,
 * any language: the server's per-option entries) that the view ON SCREEN does not show: the module says « Ce moteur
 * ne règle pas … » in their place. No engine row, or a language still to choose (no scale shows yet) → none.
 */
export function voxEngineHidden(state: VoiceStyleState): EngineHiddenControl[] {
  const { view, engine, draft } = state;
  if (!engine || !view.engineChoice || !view.byOption) return [];
  if (!draft.language && draft.languageNote) return [];
  const offered = new Set<string>(view.display.controls.map((c) => c.key));
  const entries = [view.byLanguage, ...Object.values(view.byOption).map((o) => o.byLanguage)];
  for (const byLanguage of entries) for (const e of Object.values(byLanguage)) for (const c of e?.controls ?? []) offered.add(c.key);
  const shown = new Set<string>(draft.scales.map((sc) => sc.key));
  // The tone open: the two scales are not on this page any more, whatever the engine.
  const toned = offeredTones(state.view) !== null;
  return HIDEABLE.filter(([key]) => !(toned && key !== "speed") && offered.has(key) && !shown.has(key)).map(([, control]) => control);
}

/** The module's draft for a state: the engine option, the call language, the pick, the speed stop, the fine stops. */
export function voxDraft(state: VoiceStyleState): VoiceModuleDraft {
  const { draft } = state;
  const scales: VoiceModuleDraft["scales"] = {};
  let pace: number | null = null;
  for (const s of draft.scales) {
    if (s.key === "speed") pace = s.stop;
    else scales[s.key] = s.stop;
  }
  const tone = offeredTones(state.view) ? { tone: editedTone(state) ?? storedTone(state.view.profile) } : {};
  return { ...tone, engineId: state.engine ? state.engine.option : null, language: draft.language, voiceId: draft.pick, preset: null, pace, scales, ...voxMoreDraft(state.more ?? null) };
}

/** The state → the module's data (the cards, the engine and language rows, the draft, the capabilities). */
export function voxModuleProps(state: VoiceStyleState, voiceChoice: VoxVoiceChoice | null, samples: VoiceSampleUrls, viewer: VoxViewer, role: ConnectorMode = "lead"): VoxModuleProps {
  const view = shownView(lendsVoice(role) ? lendState(state) : state);
  const { draft } = state;
  const capabilities = voxCapabilities(state, viewer, role);
  if (lendsVoice(role)) {
    // No card, no engine, no voice / engine line: the call language (+ its « choose a language » line) and the mic.
    const lend: VoxModuleProps = { voices: [], value: voxDraft(state), capabilities, voiceChoiceNote: "lendVoice" };
    if (capabilities.languageRow) lend.languages = view.display.languages.map((l) => ({ id: l.code, label: viewer.labels.language(l.code) }));
    if (draft.languageNote === "choose") lend.languageNote = "chooseLanguage";
    return lend;
  }
  // VP (decision 6): the voices stay hidden until a language is picked (the legacy / engine-change state).
  const awaitingLanguage = view.display.languages.length > 0 && !draft.language && !!draft.languageNote;
  // The cards: the recommended voices of the DRAFT language's engine (voxPickableVoices), as the block did.
  const listed = awaitingLanguage ? [] : voxPickableVoices(voiceChoiceFor(view, draft, voiceChoice));
  const voices: VoiceOption[] = listed.map((v) => {
    const url = listenUrl(samples, v.slug, draft.language);
    return { id: v.slug, name: v.label || v.slug, gender: v.gender === "m" ? "male" : "female", ...(url ? { sampleUrl: url } : {}), featured: true };
  });
  const out: VoxModuleProps = { voices, value: voxDraft(state), capabilities, saved: voxSavedDraft(state) };
  if (capabilities.engineRow) out.engineHidden = voxEngineHidden(state);
  const speedKind = awaitingLanguage ? undefined : controlsFor(view, draft.language).find((c) => c.key === "speed")?.speedKind;
  if (speedKind) out.speedKind = speedKind;
  const choice = state.view.engineChoice;
  if (capabilities.engineRow && choice) {
    // EngineSelect's options: « Comme le compte » first, then every option the server listed (adminOnly flagged).
    out.engines = [{ id: "auto", label: viewer.labels.autoEngine }, ...choice.options.map((o) => ({ id: o.key, label: optionText(o), ...(o.adminOnly ? { adminOnly: true } : {}) }))];
  }
  if (capabilities.languageRow) out.languages = view.display.languages.map((l) => ({ id: l.code, label: viewer.labels.language(l.code) }));
  // Today's lines (the block's and EngineSelect's), as data.
  const x = voxExtras(state, voiceChoice, samples, viewer.micTest);
  // The saved language is not spoken by the selected engine (Hebrew on an fr / en engine): the test, like the calls,
  // runs on the engine the server serves instead.
  if (viewer.micTest && x.engine?.mismatch) out.testEngine = { name: optionText(x.engine.mismatch.served) };
  if (x.engine && (x.engine.autoMeans || x.engine.mismatch || x.engine.adminPin)) {
    out.engineStatus = {
      ...(x.engine.autoMeans ? { autoMeans: optionText(x.engine.autoMeans) } : {}),
      ...(x.engine.mismatch ? { storedMismatch: { language: viewer.labels.language(x.engine.mismatch.language), engine: optionText(x.engine.mismatch.served) } } : {}),
      ...(x.engine.adminPin ? { adminPinned: true } : {}),
    };
  }
  if (capabilities.engineRow) Object.assign(out, engineNotes(state));
  if (draft.languageNote === "choose") out.languageNote = "chooseLanguage";
  if (draft.voiceNote) out.voiceNote = draft.voiceNote === "choose" ? "chooseVoice" : draft.voiceNote === "chooseEngine" ? "chooseVoiceEngine" : draft.voiceNote === "closestEngine" ? "closestEngine" : "closestLanguage";
  if (x.outside) {
    const o = x.outside;
    out.currentVoiceOutsideList = { name: o.voice.label, gender: o.voice.gender === "m" ? "male" : "female", ...(o.sampleUrl ? { sampleUrl: o.sampleUrl } : {}) };
  }
  out.listenHint = true;
  if (x.inTest.length && !capabilities.tone) out.testingScales = x.inTest;
  return out;
}

/**
 * What the module says about the option ON SCREEN, before any save: the server's neutral words for the draft
 * language's entry (« Comme le compte » included: what it really gives). An explicit option whose language was cleared
 * still says it: every language of that option runs on the same engine.
 */
export function engineNotes(state: VoiceStyleState): { engineInTest: boolean; paceBarely: boolean } {
  const { engine, draft, view } = state;
  const entries = (engine && view.byOption?.[engine.option]?.byLanguage) || {};
  const entry = draft.language ? entries[draft.language] : engine?.option === "auto" ? undefined : Object.values(entries)[0];
  return { engineInTest: entry?.answerAtRisk === true, paceBarely: entry?.paceBarely === true };
}

/**
 * The lines the block showed under its rows, as Vox message keys (the module has no slot for them yet: the
 * integrator renders them, e.g. under the module, until the contract carries a note). null = no line.
 *   voice: the equivalent pre-selected after a language / engine change (« Écoutez-la » only with a sample of that
 *          voice in the DRAFT language), or « choose a voice »;
 *   language: « Choisissez une langue pour ce moteur. » while an engine change cleared the language.
 */
export function voxNoteKeys(state: VoiceStyleState, samples: VoiceSampleUrls): { voice: string | null; language: string | null } {
  const d = state.draft;
  let voice: string | null = null;
  if (d.voiceNote === "choose") voice = "account.voiceStyle.chooseVoice";
  else if (d.voiceNote === "chooseEngine") voice = "account.voiceStyle.chooseVoiceEngine";
  else if (d.voiceNote) voice = `account.voiceStyle.${d.voiceNote === "closestEngine" ? "closestEngineVoice" : "closestVoice"}${listenUrl(samples, d.pick, d.language) ? "" : "NoSample"}`;
  return { voice, language: d.languageNote === "choose" ? "account.engineSelect.chooseLanguage" : null };
}

/**
 * Everything else the deleted block and EngineSelect showed, as data for the module's slots (nothing a vox owner or
 * admin sees today is lost; VoxVoiceSection words it with today's keys):
 *   engine (slots.engineNote, only with the engine row): « Comme le compte » → the model a call in the DRAFT
 *     language uses (autoMeans); the legacy stored-language line while no language is picked (storedMismatch);
 *     the selected option is an admin's pin (adminPin);
 *   voice (slots.voiceNote): the current voice outside the list (+ its sample in the draft language); the
 *     « Écouter » hint when any shown voice has a sample (its mic form with the mic);
 *   « en test » (scaleTags + the hint in « Plus de réglages »): the scales the SERVER marked inTest (an admin's view only).
 */
export interface VoxExtras {
  engine: null | { autoMeans: EngineName | null; mismatch: { language: string; served: EngineName } | null; adminPin: boolean };
  outside: null | { voice: VoxVoiceOption; sampleUrl: string | null };
  voiceHintKey: string | null;
  inTest: FineScaleKey[];
}

export function voxExtras(state: VoiceStyleState, voiceChoice: VoxVoiceChoice | null, samples: VoiceSampleUrls, micTest: boolean): VoxExtras {
  const view = shownView(state);
  const { draft } = state;
  const saved = state.view;
  let engine: VoxExtras["engine"] = null;
  if (state.engine && saved.engineChoice && saved.byOption) {
    const choice = saved.engineChoice;
    const served = state.engine.option === "auto" ? servedNow(saved.byOption, draft.language) : null;
    const mismatch = choice.storedMismatch && draft.languageNote === "mismatch" ? { language: choice.storedMismatch.language, served: choice.storedMismatch.served } : null;
    engine = { autoMeans: served, mismatch, adminPin: !!choice.options.find((o) => o.key === state.engine!.option)?.adminOnly };
  }
  const awaitingLanguage = view.display.languages.length > 0 && !draft.language && !!draft.languageNote;
  const listChoice = voiceChoiceFor(view, draft, voiceChoice);
  const out = awaitingLanguage ? null : voxCurrentOutsideList(listChoice);
  const listed = awaitingLanguage ? [] : voxPickableVoices(listChoice);
  const anySample = listed.some((v) => listenUrl(samples, v.slug, draft.language)) || (out ? listenUrl(samples, out.slug, draft.language) !== null : false);
  return {
    engine,
    outside: out ? { voice: out, sampleUrl: listenUrl(samples, out.slug, draft.language) } : null,
    voiceHintKey: anySample ? (micTest ? "account.voiceStyle.voiceHintMic" : "account.voiceStyle.voiceHint") : null,
    inTest: draft.scales.filter((sc) => sc.inTest).map((sc) => sc.key).filter((k): k is FineScaleKey => (FINE as readonly string[]).includes(k)),
  };
}

// ── Edits ───────────────────────────────────────────────────────────────────

const isStop = (n: unknown): n is StyleStop => typeof n === "number" && Number.isInteger(n) && n >= 0 && n <= 4;

/**
 * One module edit → the next state, through the block's own draft operations (pickVoice, changeLanguage,
 * editDraftScale, withEngine). Only the EDITED control is read from `next`; an edit with no vox control (a preset,
 * step 2) or an out-of-range value returns the state unchanged.
 */
export function voxApply(state: VoiceStyleState, next: VoiceModuleDraft, edit: VoiceModuleEdit, role: ConnectorMode = "lead"): VoiceStyleState {
  const view = shownView(state);
  const { draft } = state;
  const withDraft = (d: VoiceStyleDraft): VoiceStyleState => (d === draft ? state : { ...state, draft: d, status: null });
  // « Plus de réglages » / « Réglages développeur »: their own values (vox-more.ts), within the role's rule.
  if (VOX_MORE_EDITS.has(edit.kind)) {
    if (!state.more || !voxMoreAccepts(role, edit)) return state;
    const more = voxMoreApply(state.more, next, edit);
    return more === state.more ? state : { ...state, more, status: null };
  }
  if (lendsVoice(role)) {
    // Lend-voice: the language only, and the pick stays as it was (no equivalent pre-selected: no voice change).
    if (!voxAcceptsEdit(role, edit) || !next.language) return state;
    const moved = changeLanguage(shownView(lendState(state)), draft, next.language as NonNullable<VoiceStyleDraft["language"]>);
    return moved === draft ? state : withDraft({ ...moved, pick: draft.pick, pickAuto: draft.pickAuto, voiceNote: draft.voiceNote });
  }
  switch (edit.kind) {
    case "tone": {
      const { tone: _was, ...rest } = state;
      void _was;
      // Back to the saved one (« Réinitialiser », "custom" included) = nothing chosen.
      const picked = next.tone && next.tone !== "custom" && next.tone !== storedTone(state.view.profile) ? next.tone : null;
      return { ...rest, ...(picked ? { tone: picked } : {}), status: null };
    }
    case "engine":
      return next.engineId ? withEngine(state, next.engineId) : state;
    case "language":
      return next.language ? withDraft(changeLanguage(view, draft, next.language as NonNullable<VoiceStyleDraft["language"]>)) : state;
    case "voice":
      return next.voiceId && next.voiceId !== draft.pick ? withDraft(pickVoice(draft, next.voiceId)) : state;
    case "pace":
      return isStop(next.pace) ? withDraft(editDraftScale(view, draft, "speed", next.pace)) : state;
    case "paceReset":
      // « Réinitialiser »: back to the middle notch (normal).
      return withDraft(editDraftScale(view, draft, "speed", 2));
    case "scale": {
      const stop = next.scales[edit.key];
      return isStop(stop) ? withDraft(editDraftScale(view, draft, edit.key, stop)) : state;
    }
    default:
      return state;
  }
}

/** An edit the role lets through (lend-voice: the language only; the section records no other). */
export function voxAcceptsEdit(role: ConnectorMode, edit: VoiceModuleEdit): boolean {
  if (VOX_MORE_EDITS.has(edit.kind)) return voxMoreAccepts(role, edit);
  return !lendsVoice(role) || edit.kind === "language";
}

/** The edited-control set: which body keys the edits since the last save allow. */
function allowedKeys(edits: readonly VoiceModuleEdit[]) {
  const kinds = new Set(edits.map((e) => e.kind));
  const scales = new Set(edits.flatMap((e) => (e.kind === "scale" ? [e.key] : [])));
  // A language or an engine change may pre-select the equivalent voice (decision 7): that voiceId belongs to it.
  const voice = kinds.has("voice") || kinds.has("language") || kinds.has("engine");
  // An engine change may clear the language (decision 6); a new language is then a language edit.
  const language = kinds.has("language");
  const speed = kinds.has("pace") || kinds.has("paceReset");
  return { voice, language, speed, scales, engine: kinds.has("engine") };
}

/**
 * The PATCH body the editor's bar sends: bodyFor (saveBody / engineSaveBody over editedProfile), then ONLY the keys
 * whose own control was edited (v2: « a setting changes only when its own control was edited »). null = nothing to
 * send (no edit, or nothing savable: a language without a voice, a cleared language).
 */
export function voxSaveBody(seed: Omit<VoiceStyleState, "draft" | "status">, draft: VoiceStyleDraft, edits: readonly VoiceModuleEdit[], role: ConnectorMode = "lead"): VoiceSaveBody | EngineSaveBody | null {
  if (!edits.length) return null;
  // « Plus de réglages » / « Réglages développeur »: ONLY the edited keys, within the role's rule (vox-more.ts).
  const more = voxMoreProfile(seed.more ?? null, edits, role);
  // Lend-voice: the body over the STORED engine option (its engineTag, no engineOption) and the saved voice (no
  // voice key travels, so a pick cleared before the flip never blocks a language save).
  const body = lendsVoice(role)
    ? bodyFor({ ...lendState(seed), draft: { ...draft, pick: draft.savedPick, pickAuto: false }, status: null })
    : bodyFor({ ...seed, draft, status: null });
  const tone = !lendsVoice(role) && edits.some((e) => e.kind === "tone") ? editedTone(seed) : null;
  if (!body) {
    // An unsavable draft (a language or a voice still to choose) never sends a tone on its own.
    const waiting = needsVoice(draft) || draft.languageNote === "choose";
    // Nothing of the voice itself to send: the extra keys alone, over the stored engine tag (no engineOption).
    const extra = withTone(more, waiting ? null : tone);
    if (!Object.keys(extra).length) return null;
    const view = shownView(lendsVoice(role) ? lendState(seed as VoiceStyleState) : (seed as VoiceStyleState));
    const engineTag = engineTagFor(view, draft.language) ?? view.engineTag;
    return engineTag ? ({ profile: extra, engineTag, ifMatch: view.ifMatch } as VoiceSaveBody) : null;
  }
  // Lend-voice: never a voice key (voiceId, style, engineOption), whatever was edited before the role changed.
  const ok = lendsVoice(role) ? { voice: false, language: edits.some((e) => e.kind === "language"), speed: false, scales: new Set<FineScaleKey>(), engine: false } : allowedKeys(edits);
  const p = body.profile;
  const profile: VoiceEditProfile = {};
  if (p.voiceId !== undefined && ok.voice) profile.voiceId = p.voiceId;
  if (p.style) {
    const style: NonNullable<VoiceEditProfile["style"]> = {};
    for (const [k, v] of Object.entries(p.style) as [keyof typeof p.style, StyleStop][]) {
      if (k === "speed" ? ok.speed : ok.scales.has(k as FineScaleKey)) style[k] = v;
    }
    if (Object.keys(style).length) profile.style = style;
  }
  if (p.language && ok.language) profile.language = p.language;
  Object.assign(profile, more);
  const engineOption = "engineOption" in body && body.engineOption !== undefined && ok.engine ? body.engineOption : undefined;
  const sent = withTone(profile, tone);
  if (!Object.keys(sent).length && engineOption === undefined) return null;
  return { profile: sent, engineTag: body.engineTag, ifMatch: body.ifMatch, ...(engineOption !== undefined ? { engineOption } : {}) };
}

/**
 * One save from the editor's bar: playback stops FIRST, then the PATCH (voice-style-client runVoiceSave: ifMatch and
 * the 409 handling unchanged), then the state from the answer. null = nothing to send.
 */
export async function saveVoxVoice(
  state: VoiceStyleState,
  edits: readonly VoiceModuleEdit[],
  deps: { io: VoiceStyleIO; connectorId: string; stopPlayback?: () => void; role?: ConnectorMode },
): Promise<VoiceStyleState | null> {
  deps.stopPlayback?.();
  const role = deps.role ?? "lead";
  const body = voxSaveBody(state, state.draft, edits, role);
  if (!body) return null;
  // Lend-voice sent no voice: the answer's state picks the SAVED voice (never a pick made before the role flip).
  const prev = lendsVoice(role) ? { ...state, draft: { ...state.draft, pick: state.draft.savedPick } } : state;
  const out = stateAfterSave(prev, await runVoiceSave(deps.io, deps.connectorId, body));
  // « style » is said on the tone cards: only when this save carried a tone; else the general sentence.
  const refused = out.status?.kind === "error" ? out.status.fields : undefined;
  if (out.status?.kind === "error" && refused?.includes("style") && !("tone" in body.profile)) {
    return { ...out, status: { ...out.status, fields: refused.map((f) => (f === "style" ? "style.other" : f)) } };
  }
  return out;
}
