// The voice hears « la Moka » as « la mocha » (22/12). When the SAMPLE agent
// answers a call, the names of its machines join the call's key terms, which
// the worker gives to every engine. Added while the call's settings are built
// and never stored: a customer who then types their own address keeps nothing
// of ours. Pure.

import { isSampleAgentUrl, sampleMachineNames } from "@/lib/sample-agent";
import { KEY_TERMS_MAX } from "@/lib/voice-profile";

/**
 * `engine` with the sample's machine names after the customer's own key terms
 * (no duplicate, KEY_TERMS_MAX in all), ONLY when `url` is the
 * sample's exact address; any other address: the same object, untouched.
 */
export function withSampleKeyTerms<E extends { voiceProfile: { keyTerms: string[] } }>(engine: E, url: string | null | undefined, language: unknown): E {
  if (!isSampleAgentUrl(url)) return engine;
  const own = engine.voiceProfile.keyTerms;
  const key = (t: string) => t.trim().toLowerCase();
  const seen = new Set(own.map(key));
  const added = sampleMachineNames(language).filter((t) => !seen.has(key(t)));
  const room = Math.max(0, KEY_TERMS_MAX - own.length);
  return { ...engine, voiceProfile: { ...engine.voiceProfile, keyTerms: [...own, ...added.slice(0, room)] } };
}
