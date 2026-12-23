// The voice hears « la Moka » as « la mocha » (22/12). When the SAMPLE agent
// answers a call, the names of its machines join the call's key terms, which
// the worker gives to every engine. Added while the call's settings are built
// and never stored: a customer who then types their own address keeps nothing
// of ours. A published demo text (lib/demo-agent) brings its own names instead
// of the machines'. Pure.

import { isSampleAgentUrl, sampleMachineNames } from "@/lib/sample-agent";
import { KEY_TERMS_MAX } from "@/lib/voice-profile";

/**
 * `{ voiceProfile }` with the sample's machine names after the customer's own
 * key terms (no duplicate, KEY_TERMS_MAX in all), ONLY when `url` is the
 * sample's exact address; any other address: no field at all. `published` =
 * the names of the published demo text; null = the coffee shop's machines.
 */
export function sampleKeyTermsField<P extends { keyTerms: string[] }>(profile: P, url: string | null | undefined, language: unknown, published: readonly string[] | null = null): { voiceProfile?: P } {
  if (!isSampleAgentUrl(url)) return {};
  const own = profile.keyTerms;
  const key = (t: string) => t.trim().toLowerCase();
  const seen = new Set(own.map(key));
  const added = (published ?? sampleMachineNames(language)).filter((t) => !seen.has(key(t)));
  const room = Math.max(0, KEY_TERMS_MAX - own.length);
  return { voiceProfile: { ...profile, keyTerms: [...own, ...added.slice(0, room)] } };
}
