// SITE11 (VP rule 9): a sister site named in SITES_LIVE but absent from
// SITE_HOSTS is treated as NOT live by the single reader (lib/sites-live.ts
// movingSites): reception is never narrowed without the 308. This reports
// that half-configured state: ONE admin alert per site per day (dedup key per
// site, lib/alerts.ts ledger). SERVER-ONLY. Never throws; called fire-and-forget
// from the dashboard menu (lib/product-gates.ts accountProductNav).

import { alertAdmins } from "@/lib/alerts";
import { halfConfiguredSites } from "@/lib/sites-live";

type Env = Record<string, string | undefined>;
type Alert = (args: { key: string; subject: string; body: string; dedupMs: number }) => Promise<boolean>;

export const HALF_CONFIGURED_DEDUP_MS = 24 * 60 * 60 * 1000;

export function halfConfiguredAlertKey(site: string): string {
  return `sites_live_without_host:${site}`;
}

/** Alerts once a day per half-configured site; returns the sites found. */
export async function reportHalfConfiguredSites(env: Env = process.env, alert: Alert = alertAdmins): Promise<string[]> {
  const sites = halfConfiguredSites(env);
  for (const site of sites) {
    try {
      await alert({
        key: halfConfiguredAlertKey(site),
        subject: `SITES_LIVE names "${site}" but SITE_HOSTS has no host for it`,
        body: `SITES_LIVE lists ${site} while SITE_HOSTS does not: ${site} is treated as NOT live (aitamara.com keeps offering it, no 308). Add its host to SITE_HOSTS, or remove it from SITES_LIVE.`,
        dedupMs: HALF_CONFIGURED_DEDUP_MS,
      });
    } catch {
      /* alerting never breaks the page */
    }
  }
  return sites;
}
