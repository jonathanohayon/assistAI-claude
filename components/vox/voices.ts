// V6: the voices a vox customer may pick for ONE agent, ALWAYS the server's
// voiceChoice (#483: GET …/connectors/voice-choice for the wizard, the
// connector's own in GET …/connectors/[id]), on the engine the calls really run on.
// The page receives each voice by its NAME SLUG (« liat ») and its name
// (« Liat »), never our catalogue id (voice-1xx/2xx/3xx: its block names the
// engine) nor an engine voice name (issue #666); a save sends the slug and the
// server maps it back (lib/voice/voice-slugs.ts). Pure and client-safe.
//   - voxVoiceChoiceView: the explicit projection the server hands the page
//     (field by field: nothing else of the server's object travels), the
//     options already in today's display order (voiceDisplayRank, by id, on
//     the server: the page has no id to sort by);
//   - voxPickableVoices: the ONE decision of what the picker lists (the
//     recommended options only), in the order received;
//   - "Écouter" plays ONLY the option's own sampleUrl (a recording of that
//     engine's voice, same-origin): never another key, never another engine.
import { pairVoices } from "@/components/voice-module/voice-order";
import type { TenantVoiceChoice } from "@/lib/voice/choice";
import { voiceDisplayRank, voiceName, voiceSlug } from "@/lib/voice/voice-label";

/** A voice as the page receives it: slug (« liat »), name (« Liat »; "" = none), gender, recommended, the « Recommandée » badge (only when true), its own sample. */
export type VoxVoiceOption = { slug: string; label: string; gender: "f" | "m"; recommended: boolean; best?: true; sampleUrl?: string };
/** `current`: the SLUG of the voice the calls use now (null = not in the catalogue). */
export type VoxVoiceChoice = { current: string | null; options: VoxVoiceOption[] };

/** Server side: the voiceChoice as the page may receive it (slugs, in display order). null stays null (no picker). */
export function voxVoiceChoiceView(choice: TenantVoiceChoice | null | undefined): VoxVoiceChoice | null {
  if (!choice) return null;
  const sorted = [...choice.options].sort((a, b) => voiceDisplayRank(a.id) - voiceDisplayRank(b.id));
  return {
    current: choice.current ? voiceSlug(choice.current) : null,
    options: sorted.map((o) => ({
      slug: voiceSlug(o.id),
      label: voiceName(o.id) ?? "",
      gender: o.gender === "m" ? "m" : "f",
      recommended: o.recommended,
      ...(o.best === true ? { best: true as const } : {}),
      // Only a same-origin path: the vox CSP allows nothing else.
      ...(typeof o.sampleUrl === "string" && o.sampleUrl.startsWith("/") && !o.sampleUrl.startsWith("//") ? { sampleUrl: o.sampleUrl } : {}),
    })),
  };
}

/**
 * The options the picker lists: ONLY the server's recommended ones (VP: the
 * six), in today's display order (lib/voice/public.ts voiceDisplayRank). No
 * recommendation signal is shown. A current voice that isn't recommended is
 * never listed (the agent page names it in one line instead: voxCurrentOutsideList).
 */
export function voxPickableVoices(choice: VoxVoiceChoice | null): readonly VoxVoiceOption[] {
  if (!choice) return [];
  return choice.options.filter((o) => o.recommended);
}

/**
 * The same voices as the picker DRAWS them: the agent page's order (its cards' own pairVoices), feminine then masculine.
 * For the screen only: with no current voice in the list the set-up picks the FIRST of voxPickableVoices, and that must
 * not change with the drawing.
 */
export function voxDrawnVoices(choice: VoxVoiceChoice | null): readonly VoxVoiceOption[] {
  return pairVoices(voxPickableVoices(choice), (o) => o.gender === "f");
}

/** The agent's current voice when the picker doesn't list it (e.g. set by an admin), else null. */
export function voxCurrentOutsideList(choice: VoxVoiceChoice | null): VoxVoiceOption | null {
  if (!choice?.current) return null;
  if (voxPickableVoices(choice).some((o) => o.slug === choice.current)) return null;
  return choice.options.find((o) => o.slug === choice.current) ?? null;
}
