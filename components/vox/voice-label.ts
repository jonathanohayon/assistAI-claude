// The words a vox page shows for one voice option (VP 14/12): its NAME from
// lib/voice/display-names.ts (« Liat, voix féminine »), keyed by the catalogue
// id the option carries; an id the map does not know keeps the old « Voix N,
// féminine » words. Display only: the radio's value and the stored choice
// are unchanged. Client-safe (the name map imports nothing).
import { voiceDisplayName } from "@/lib/voice/display-names";

import type { VoxVoiceOption } from "./voices";

type T = (key: string, values?: Record<string, string | number>) => string;
type Voice = Pick<VoxVoiceOption, "id" | "number" | "gender">;

/** « Liat, voix féminine » (or « Voix 3, féminine » for an id without a name). */
export function voxVoiceLabel(t: T, v: Voice): string {
  const name = voiceDisplayName(v.id);
  if (name) return t(`account.voiceName.${v.gender}`, { name });
  return t("account.wizard.details.voiceOption", { n: v.number, gender: t(`account.wizard.details.gender.${v.gender}`) });
}

/** « Voix actuelle : Liat » (or « Voix actuelle : Voix 9 »). */
export function voxVoiceCurrent(t: T, v: Voice): string {
  const name = voiceDisplayName(v.id);
  return name ? t("account.agent.voiceCurrentNamed", { name }) : t("account.agent.voiceCurrent", { n: v.number });
}

/** « Écouter » / « Arrêter »'s accessible name for that voice. */
export function voxListenLabel(t: T, v: Voice, playing = false): string {
  const name = voiceDisplayName(v.id);
  if (name) return t(playing ? "account.voiceName.listenStop" : "account.voiceName.listen", { name });
  return playing ? t("account.voiceStyle.listenStopLabel", { n: v.number }) : t("account.wizard.details.listenLabel", { n: v.number });
}
