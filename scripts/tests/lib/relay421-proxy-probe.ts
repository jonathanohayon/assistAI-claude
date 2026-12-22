// The proxy responses that must stay BYTE-IDENTICAL to main's after the
// relay refusal (421): every request when SITE_PROXY_SECRET is UNSET (the
// relay pair ignored, whatever it carries), and every request with NO relay
// header when it is set. Shared by scripts/tests/relay-refusal.test.ts (the
// branch) and the one-off recorder of fixtures/relay421-proxy-main.json
// (origin/main's proxy.ts). Mock hosts and secrets only (example.com).

import { createHash } from "node:crypto";

import { withoutNotFoundNoStore } from "./site10-proxy-probe";

export const PROBE_HOSTS = "reception=aitamara.example.com,www.aitamara.example.com;leads=leads.aitamara.example.com;vox=vox.aitamara.example.com";
export const PROBE_SECRET = "relay421-mock-proxy-secret";
const VOX = "vox.aitamara.example.com";

const PATHS = ["/", "/fr", "/he", "/en/pricing?x=1", "/fr/signup", "/login", "/dashboard", "/onboarding", "/fr/connect", "/icon.svg", "/vox-site/fr"];

/** The relay header variants: none, and every claim shape (wrong, missing, lone, "correct"). */
const RELAY_VARIANTS: Record<string, Record<string, string>> = {
  none: {},
  pair: { "x-tamara-site-host": VOX, "x-tamara-site-proxy-secret": PROBE_SECRET },
  wrong: { "x-tamara-site-host": VOX, "x-tamara-site-proxy-secret": "wrong" },
  hostOnly: { "x-tamara-site-host": VOX },
  secretOnly: { "x-tamara-site-proxy-secret": PROBE_SECRET },
};
const HOSTS = ["aitamara.example.com", "www.aitamara.example.com", VOX, "unknown.example.org"];

/** [env, the relay variants probed under it]. */
export const PROBE_CASES: [Record<string, string | undefined>, string[]][] = [
  // SITE_PROXY_SECRET unset: the pair is ignored entirely, every variant as today.
  [{ SITE_HOSTS: undefined, SITE_PROXY_SECRET: undefined, SITES_LIVE: undefined }, Object.keys(RELAY_VARIANTS)],
  [{ SITE_HOSTS: PROBE_HOSTS, SITE_PROXY_SECRET: undefined, SITES_LIVE: undefined }, Object.keys(RELAY_VARIANTS)],
  [{ SITE_HOSTS: PROBE_HOSTS, SITE_PROXY_SECRET: undefined, SITES_LIVE: "vox" }, Object.keys(RELAY_VARIANTS)],
  // Set: a request with no relay header at all, as today (resolved by Host).
  [{ SITE_HOSTS: PROBE_HOSTS, SITE_PROXY_SECRET: PROBE_SECRET, SITES_LIVE: undefined }, ["none"]],
  [{ SITE_HOSTS: PROBE_HOSTS, SITE_PROXY_SECRET: PROBE_SECRET, SITES_LIVE: "vox" }, ["none", "pair"]],
];

export type Fingerprint = { key: string; status: number; headers: string };

type Proxy = (req: import("next/server").NextRequest) => Response | Promise<Response>;

export async function probe(proxy: Proxy): Promise<Fingerprint[]> {
  const { NextRequest } = await import("next/server");
  const out: Fingerprint[] = [];
  for (const [env, variants] of PROBE_CASES) {
    for (const [k, v] of Object.entries(env)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    for (const variant of variants) {
      for (const host of HOSTS) {
        for (const path of PATHS) {
          const res = await proxy(
            new NextRequest(`http://localhost:8080${path}`, { headers: { host, "accept-language": "en", ...RELAY_VARIANTS[variant] } }),
          );
          const headers = withoutNotFoundNoStore(res.status, [...res.headers.entries()]).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
          out.push({
            key: `${JSON.stringify(env)} ${variant} ${host} ${path}`,
            status: res.status,
            headers: createHash("sha256").update(JSON.stringify(headers)).digest("hex").slice(0, 16),
          });
        }
      }
    }
  }
  return out;
}
