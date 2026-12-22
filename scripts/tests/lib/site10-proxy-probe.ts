// SITE10: the reception / vox requests whose proxy responses must stay
// BYTE-IDENTICAL while leads is absent from SITES_LIVE. Shared by
// scripts/tests/site10-leads-inert.test.ts (the branch) and the one-off
// recorder of fixtures/site10-proxy-main.json (origin/main's proxy.ts, before
// SITE10). Mock hosts only (example.com).

import { createHash } from "node:crypto";

export const PROBE_HOSTS = "reception=aitamara.example.com,www.aitamara.example.com;leads=leads.aitamara.example.com;vox=vox.aitamara.example.com";
export const PROBE_SECRET = "site10-mock-proxy-secret";
const RELAY = { "x-tamara-site-host": "vox.aitamara.example.com", "x-tamara-site-proxy-secret": PROBE_SECRET };

const PATHS = ["/", "/fr", "/he", "/en/pricing?x=1", "/fr/signup", "/signup", "/login", "/fr/login", "/dashboard", "/dashboard/sales", "/onboarding", "/fr/onboarding", "/fr/sales", "/sales", "/he/sales/demo", "/fr/connect", "/connect", "/fr/forgot-password", "/icon.svg", "/vox-site/fr"];
const HOSTS: [string, Record<string, string>][] = [
  ["aitamara.example.com", {}],
  ["www.aitamara.example.com", {}],
  ["vox.aitamara.example.com", {}],
  ["aitamara.example.com", RELAY],
  ["unknown.example.org", {}],
];
/** The env combinations with leads ABSENT from SITES_LIVE. */
export const PROBE_ENVS: Record<string, string | undefined>[] = [
  { SITE_HOSTS: undefined, SITE_PROXY_SECRET: undefined, SITES_LIVE: undefined },
  { SITE_HOSTS: undefined, SITE_PROXY_SECRET: undefined, SITES_LIVE: "vox" },
  { SITE_HOSTS: PROBE_HOSTS, SITE_PROXY_SECRET: PROBE_SECRET, SITES_LIVE: undefined },
  { SITE_HOSTS: PROBE_HOSTS, SITE_PROXY_SECRET: PROBE_SECRET, SITES_LIVE: "vox" },
  { SITE_HOSTS: PROBE_HOSTS, SITE_PROXY_SECRET: PROBE_SECRET, SITES_LIVE: " Vox ,bogus" },
];

/**
 * The headers without the sealed internal-site stamp (lib/site-resolve.ts
 * stampInternalSite: a timestamped HMAC, different on every request, added
 * after this fixture was recorded) and without its name in the override list,
 * so the rest of every response still compares byte for byte.
 */
export function withoutSiteStamp(entries: [string, string][]): [string, string][] {
  const STAMP = "x-tamara-internal-site";
  return entries
    .filter(([k]) => k !== `x-middleware-request-${STAMP}`)
    .map(([k, v]) => (k === "x-middleware-override-headers" ? [k, v.split(",").filter((n) => n !== STAMP).join(",")] : [k, v]));
}

/**
 * The one intended change of the proxy's own 404 since the fixtures: it says
 * `Cache-Control: no-store` (#893, a missing file must not stay « missing » in
 * a cache). Dropped only on a 404 and only with that exact value, so any other
 * header or value still differs. Its presence: vox-file-paths.test.ts.
 */
export function withoutNotFoundNoStore(status: number, entries: [string, string][]): [string, string][] {
  return status === 404 ? entries.filter(([k, v]) => !(k === "cache-control" && v === "no-store")) : entries;
}

/** One response: the request (env, host, relay, path), its status and the sha256 of its sorted headers. */
export type Fingerprint = { key: string; status: number; headers: string };

type Proxy = (req: import("next/server").NextRequest) => Response | Promise<Response>;

/** `override` (the SITE10 test's "leads live" pass) rewrites every env; the key keeps the base env. */
export async function probe(
  proxy: Proxy,
  override: (env: Record<string, string | undefined>) => Record<string, string | undefined> = (env) => env,
): Promise<Fingerprint[]> {
  const { NextRequest } = await import("next/server");
  const out: Fingerprint[] = [];
  for (const env of PROBE_ENVS) {
    for (const [k, v] of Object.entries(override(env))) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    for (const [host, extra] of HOSTS) {
      for (const path of PATHS) {
        const res = await proxy(new NextRequest(`http://localhost:8080${path}`, { headers: { host, "accept-language": "en", ...extra } }));
        const headers = withoutNotFoundNoStore(res.status, withoutSiteStamp([...res.headers.entries()])).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
        out.push({
          key: `${JSON.stringify(env)} ${host}${Object.keys(extra).length ? " (relay)" : ""} ${path}`,
          status: res.status,
          headers: createHash("sha256").update(JSON.stringify(headers)).digest("hex").slice(0, 16),
        });
      }
    }
  }
  return out;
}
