// Which tones vox OPENS, and for which accounts. Env VOX_VOICE_TONES, read at
// REQUEST time (as VOX_ENGINE_CHOICE):
//   unset / anything else = OFF (the default): every view, save, microphone
//     test and call is byte-identical to before the tones;
//   "on" (any case) = every vox account;
//   a comma-separated list of account ids = those accounts only (to listen
//     before customers see it). The ids live in the server's env, never here.
// Decided by the ACCOUNT, so the page, the save, the microphone test and the
// call config give one answer. Closing it hides the choice and changes no
// stored voice.
import type { VoiceTone } from "@/lib/voice/tones";

/** The tones vox opens, in the order shown (values and texts: tamara-voice). */
export const VOX_OPENED_TONES: readonly VoiceTone[] = ["default", "professional", "dynamic", "calm"];

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export function voxOpenedTones(userId: string, env: Record<string, string | undefined> = process.env): readonly VoiceTone[] {
  const v = (env.VOX_VOICE_TONES ?? "").trim().toLowerCase();
  if (v === "on") return VOX_OPENED_TONES;
  const id = userId.toLowerCase();
  return UUID.test(id) && v.split(",").some((x) => x.trim() === id) ? VOX_OPENED_TONES : [];
}
