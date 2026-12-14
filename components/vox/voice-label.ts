// The words a vox page shows for one voice option (VP 14/12): its NAME from
// the ONE helper (lib/voice/voice-label.ts voiceName, the ONE map
// lib/voice/display-names.ts), in the vox wording « Liat, voix féminine ».
// Never a number: an id the map cannot name (none today: every catalogue id
// has one) reads « Voix féminine ». Display only: the stored choice is the
// catalogue id. Client-safe.
import { voiceName, voiceSlug } from "@/lib/voice/voice-label";

import type { VoxVoiceOption } from "./voices";

type T = (key: string, values?: Record<string, string | number>) => string;
type Voice = Pick<VoxVoiceOption, "id" | "gender">;

/** « Liat, voix féminine » (or « Voix féminine » for an id without a name). */
export function voxVoiceLabel(t: T, v: Voice): string {
  const name = voiceName(v.id);
  return name ? t(`account.voiceName.${v.gender}`, { name }) : t(`account.voiceName.unnamed.${v.gender}`);
}

/** « Voix actuelle : Liat » (or « Voix actuelle : Voix féminine »). */
export function voxVoiceCurrent(t: T, v: Voice): string {
  return t("account.agent.voiceCurrentNamed", { name: voiceName(v.id) ?? t(`account.voiceName.unnamed.${v.gender}`) });
}

/** « Écouter » / « Arrêter »'s accessible name for that voice. */
export function voxListenLabel(t: T, v: Voice, playing = false): string {
  const name = voiceName(v.id) ?? t(`account.voiceName.unnamed.${v.gender}`);
  return t(playing ? "account.voiceName.listenStop" : "account.voiceName.listen", { name });
}

/** The voice's stable picker value (radio value, data-voice, data-listen): its name slug « liat », never our id. */
export function voxVoiceSlug(v: Pick<VoxVoiceOption, "id">): string {
  return voiceSlug(v.id);
}
