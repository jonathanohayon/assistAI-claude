// The words a vox page shows for one voice option (VP 14/12): its NAME, as the
// server sent it with the option (`label`, from the ONE map
// lib/voice/display-names.ts through lib/voice/voice-label.ts voiceName), in
// the vox wording « Liat, voix féminine ». Never a number: an option without a
// name (none today: every catalogue id has one) reads « Voix féminine ». The
// page names a voice by its slug only (issue #666): no id here. Client-safe.
import type { VoxVoiceOption } from "./voices";

type T = (key: string, values?: Record<string, string | number>) => string;
type Voice = Pick<VoxVoiceOption, "label" | "gender">;

/** « Liat, voix féminine » (or « Voix féminine » for a voice without a name). */
export function voxVoiceLabel(t: T, v: Voice): string {
  return v.label ? t(`account.voiceName.${v.gender}`, { name: v.label }) : t(`account.voiceName.unnamed.${v.gender}`);
}

/** « Voix actuelle : Liat » (or « Voix actuelle : Voix féminine »). */
export function voxVoiceCurrent(t: T, v: Voice): string {
  return t("account.agent.voiceCurrentNamed", { name: v.label || t(`account.voiceName.unnamed.${v.gender}`) });
}

/** « Écouter » / « Arrêter »'s accessible name for that voice. */
export function voxListenLabel(t: T, v: Voice, playing = false): string {
  const name = v.label || t(`account.voiceName.unnamed.${v.gender}`);
  return t(playing ? "account.voiceName.listenStop" : "account.voiceName.listen", { name });
}

/** The voice's stable picker value (radio value, data-voice, data-listen): its name slug « liat », as the server sent it. */
export function voxVoiceSlug(v: Pick<VoxVoiceOption, "slug">): string {
  return v.slug;
}
