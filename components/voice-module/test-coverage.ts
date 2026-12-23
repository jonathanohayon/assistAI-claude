// The test card's honest line when the test runs the DRAFT (VP 18/12): « Vous testez vos réglages actuels » is only
// true when every EDITED control is one the test actually carries. Each adapter says what its test draft carries
// (VoiceModuleProps.testCarries: reception voice + pace; vox voice, language, engine, pace, style); the module
// compares it with what was edited (changedControls + the voice / language / engine against the saved draft):
//   "all"  → every edited control is carried: today's sentence;
//   "some" → some edited controls are NOT carried: « Le test utilise {what is carried} affichés. Enregistrez pour
//            tester vos autres changements. »;
//   "none" → ONLY non-carried controls were edited: « Enregistrez pour tester ces changements. »
import { changedControls } from "./saved-diff";
import type { VoiceModuleCapabilities, VoiceModuleDraft } from "./types";

export type TestCarry = "voice" | "language" | "engine" | "pace" | "style" | "tone";
export const TEST_CARRY_ORDER: readonly TestCarry[] = ["voice", "language", "engine", "pace", "style", "tone"];
export type TestCoverage = "all" | "some" | "none";

/** The carry category of an edited control key (saved-diff keys + voice / language / engine); null = never carried. */
function categoryOf(key: string): TestCarry | null {
  if (key === "voice" || key === "language" || key === "engine" || key === "pace" || key === "tone") return key;
  if (key === "preset" || key.startsWith("scale.")) return "style";
  return null;
}

/** The edited controls: the saved-diff's, plus the voice / language / engine choices. No saved draft → none. */
export function editedControls(value: VoiceModuleDraft, saved: VoiceModuleDraft | undefined, cap: VoiceModuleCapabilities): Set<string> {
  const out = changedControls(value, saved, cap);
  if (!saved) return out;
  if ((value.voiceId ?? null) !== (saved.voiceId ?? null)) out.add("voice");
  if ((value.language ?? null) !== (saved.language ?? null)) out.add("language");
  if ((value.engineId ?? null) !== (saved.engineId ?? null)) out.add("engine");
  return out;
}

export function testCoverage(edited: ReadonlySet<string>, carries: readonly TestCarry[] | undefined): TestCoverage {
  if (!carries) return "all";
  let carried = false;
  let notCarried = false;
  for (const k of edited) {
    const c = categoryOf(k);
    if (c && carries.includes(c)) carried = true;
    else notCarried = true;
  }
  if (!notCarried) return "all";
  return carried ? "some" : "none";
}

/** What the « some » sentence names: the carried categories this screen actually shows, in a fixed order. */
export function shownCarries(carries: readonly TestCarry[], cap: VoiceModuleCapabilities): TestCarry[] {
  const shown: Record<TestCarry, boolean> = {
    voice: cap.voiceChoice !== false,
    language: cap.languageRow,
    engine: cap.engineRow,
    pace: cap.pace,
    style: cap.presets || cap.fineScales.length > 0,
    tone: cap.tone !== undefined && "offered" in cap.tone,
  };
  return TEST_CARRY_ORDER.filter((c) => carries.includes(c) && shown[c]);
}
