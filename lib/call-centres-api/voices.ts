// The voices the call-centres app offers for its agent. Pure.

import { RECOMMENDED_VOICE_SLUGS, VOICE_SLUG_GENDER, VOICE_SLUGS } from "@/lib/voice/public";
import { catalogueIdOfSlug, voiceName } from "@/lib/voice/voice-label";

import { voiceOffered } from "./agent-input";

export type VoiceOption = {
  /** The voice's name slug, as an agent's voiceId. */
  id: string;
  name: string;
  gender: "female" | "male";
  /** Among the few shown first. */
  featured: boolean;
  /** An approved sample at a full public address. There is none today. */
  sampleUrl: string | null;
};

const featured: readonly string[] = RECOMMENDED_VOICE_SLUGS;

/** The featured ones first, in their order. The same list in every language of the app. */
export const VOICES: readonly VoiceOption[] = [...featured, ...VOICE_SLUGS.filter((slug) => !featured.includes(slug))]
  .filter(voiceOffered)
  .map((slug) => ({
    id: slug,
    name: voiceName(catalogueIdOfSlug(slug) ?? "") ?? slug,
    gender: VOICE_SLUG_GENDER[slug] === "m" ? "male" : "female",
    featured: featured.includes(slug),
    sampleUrl: null,
  }));
