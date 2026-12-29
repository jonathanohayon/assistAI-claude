// The one site the internal call-centres API serves. It is a constant: the
// request (host, headers, body) never chooses it.

import type { Site } from "@/lib/sites";

export const CALL_CENTRES_SITE = "leads" satisfies Site;
/** The time zone of every account of this site, whatever its row stores. */
export const CALL_CENTRES_TIME_ZONE = "Europe/Paris";

/**
 * A handler's production dependencies with `site` replaced by the constant.
 * Every dependency object used by this API goes through here: one used as is
 * would ask the request for its site, and get reception.
 */
export function onCallCentresSite<D extends { site: () => Promise<Site> }>(deps: D): D {
  return { ...deps, site: async () => CALL_CENTRES_SITE };
}
