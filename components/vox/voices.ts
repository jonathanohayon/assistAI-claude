// V6: the voices a vox customer may pick for ONE agent (the wizard's
// "Choisissez la voix"). Pure and client-safe: built only from the
// tenant-safe subset of the Voice brick (lib/voice/public.ts), never from
// lib/voice/catalogue.ts (server-side, it holds the engines' real names).
//   - the six recommended voices (RECOMMENDED_VOICE_IDS: 3 female + 3 male,
//     interleaved), the same ones the samples exist for (GET
//     /api/voice/samples, "warm" only for a customer);
//   - each shown as "Voix N" (VOICE_ORDER position, the receptionist
//     dashboard's numbering) + its gender: never a supplier voice name;
//   - the engine is the account's (never chosen per agent), and the style
//     stays "warm" (STYLE_SELECTOR_TENANT_VISIBLE is false): only voiceId is
//     sent, and B4's write keeps every admin-only voice field out of a
//     customer's reach (lib/voice/store.ts planVoiceWrite).
import { RECOMMENDED_VOICE_IDS, VOICE_GENDER, VOICE_ORDER, type VoiceGender } from "@/lib/voice/public";

export type VoxVoiceOption = { id: string; number: number; gender: VoiceGender };

export const VOX_VOICE_OPTIONS: readonly VoxVoiceOption[] = RECOMMENDED_VOICE_IDS.map((id) => ({
  id,
  number: (VOICE_ORDER as readonly string[]).indexOf(id) + 1,
  gender: VOICE_GENDER[id] ?? "f",
}));

export const VOX_VOICE_IDS: readonly string[] = VOX_VOICE_OPTIONS.map((v) => v.id);

/** The only style a customer hears and gets (samples are listed per style). */
export const VOX_VOICE_STYLE = "warm";
