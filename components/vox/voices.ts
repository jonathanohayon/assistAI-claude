// V6: the voices a vox customer may pick for ONE agent, ALWAYS the server's
// voiceChoice (#483: GET …/connectors/voice-choice for the wizard, the
// connector's own in GET …/connectors/[id]): our ids, "Voix N" numbers and
// genders, on the engine the calls really run on, never an engine or an
// engine voice name. Pure and client-safe (type import only).
//   - voxVoiceChoiceView: the explicit projection the server hands the page
//     (field by field: nothing else of the server's object travels);
//   - voxPickableVoices: the ONE decision of what the picker lists (the
//     recommended options only), by number ascending, each keeping its number;
//   - "Écouter" plays ONLY the option's own sampleUrl (a recording of that
//     engine's voice, same-origin): never another key, never another engine.
import type { TenantVoiceChoice } from "@/lib/voice/choice";

export type VoxVoiceOption = { id: string; number: number; gender: "f" | "m"; recommended: boolean; sampleUrl?: string };
export type VoxVoiceChoice = { current: string | null; options: VoxVoiceOption[] };

/** Server side: the voiceChoice as the page may receive it. null stays null (no picker). */
export function voxVoiceChoiceView(choice: TenantVoiceChoice | null | undefined): VoxVoiceChoice | null {
  if (!choice) return null;
  return {
    current: choice.current,
    options: choice.options.map((o) => ({
      id: o.id,
      number: o.number,
      gender: o.gender === "m" ? "m" : "f",
      recommended: o.recommended,
      // Only a same-origin path: the vox CSP allows nothing else.
      ...(typeof o.sampleUrl === "string" && o.sampleUrl.startsWith("/") && !o.sampleUrl.startsWith("//") ? { sampleUrl: o.sampleUrl } : {}),
    })),
  };
}

/**
 * The options the picker lists: ONLY the server's recommended ones (VP: the
 * six), sorted by their number, ascending (1, 2, 3, 4, 7, 11). No
 * recommendation signal is shown. A current voice that isn't recommended is
 * never listed (the agent page names it in one line instead: voxCurrentOutsideList).
 */
export function voxPickableVoices(choice: VoxVoiceChoice | null): readonly VoxVoiceOption[] {
  if (!choice) return [];
  return choice.options.filter((o) => o.recommended).sort((a, b) => a.number - b.number);
}

/** The agent's current voice when the picker doesn't list it (e.g. set by an admin), else null. */
export function voxCurrentOutsideList(choice: VoxVoiceChoice | null): VoxVoiceOption | null {
  if (!choice?.current) return null;
  if (voxPickableVoices(choice).some((o) => o.id === choice.current)) return null;
  return choice.options.find((o) => o.id === choice.current) ?? null;
}
