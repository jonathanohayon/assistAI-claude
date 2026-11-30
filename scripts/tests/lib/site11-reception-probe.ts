// SITE11: what aitamara.com (reception) answers and renders, for the
// byte-identical fixture (fixtures/site11-reception-main.json). Shared by
// scripts/tests/site11-reception-cleanup.test.ts (the branch) and the one-off
// recorder scripts/tests/lib/site11-reception-record.ts (run against an
// origin/main snapshot). The probe only takes FUNCTIONS (an adapter), so
// the same matrix runs over main's signatures and the branch's.
// Mock hosts only (example.com).
//
// Two parts:
//   1. the proxy: every reception / vox / relay / unknown-host request ×
//      path × env where SITES_LIVE names neither vox nor leads → status +
//      sha256 of every response header (sorted);
//   2. the server-rendered dashboard data of reception accounts: the left
//      menu (navBlocks over menuFor: tiles, hrefs, preview CTA, badges) for
//      tenant and admin view, the grant rule (siteAllows / siteAllowsProducts),
//      the trial start decision, the legacy connector card, canAddConnector.

import { createHash } from "node:crypto";

export const PROBE_HOSTS = "reception=aitamara.example.com,www.aitamara.example.com;leads=leads.aitamara.example.com;vox=vox.aitamara.example.com";
export const PROBE_SECRET = "site11-mock-proxy-secret";
const RELAY = { "x-tamara-site-host": "vox.aitamara.example.com", "x-tamara-site-proxy-secret": PROBE_SECRET };

const PATHS = [
  "/", "/fr", "/he", "/en/pricing?x=1", "/fr/signup", "/signup?door=connect", "/login", "/fr/login",
  "/dashboard", "/dashboard/agent", "/dashboard/sales", "/fr/dashboard/agent?tab=1", "/onboarding",
  "/fr/sales", "/sales", "/he/sales/demo?a=1", "/fr/connect", "/connect", "/en/connect/x?y=2", "/he/connect",
  "/admin/users/x/agent", "/fr/forgot-password", "/icon.svg", "/vox-site/fr",
];
const HOSTS: [string, Record<string, string>][] = [
  ["aitamara.example.com", {}],
  ["leads.aitamara.example.com", {}],
  ["www.aitamara.example.com", {}],
  ["vox.aitamara.example.com", {}],
  ["aitamara.example.com", RELAY],
  ["unknown.example.org", {}],
];
/** Every env with SITES_LIVE naming NEITHER vox nor leads. */
export const PROBE_ENVS: Record<string, string | undefined>[] = [
  { SITE_HOSTS: undefined, SITE_PROXY_SECRET: undefined, SITES_LIVE: undefined },
  { SITE_HOSTS: undefined, SITE_PROXY_SECRET: undefined, SITES_LIVE: "reception" },
  { SITE_HOSTS: PROBE_HOSTS, SITE_PROXY_SECRET: PROBE_SECRET, SITES_LIVE: undefined },
  { SITE_HOSTS: PROBE_HOSTS, SITE_PROXY_SECRET: PROBE_SECRET, SITES_LIVE: "" },
  { SITE_HOSTS: PROBE_HOSTS, SITE_PROXY_SECRET: PROBE_SECRET, SITES_LIVE: "reception" },
  { SITE_HOSTS: PROBE_HOSTS, SITE_PROXY_SECRET: PROBE_SECRET, SITES_LIVE: " bogus ,voxx,lead" },
];

export type Fingerprint = { key: string; status: number; headers: string };

type Proxy = (req: import("next/server").NextRequest) => Response | Promise<Response>;

function setEnv(env: Record<string, string | undefined>) {
  for (const [k, v] of Object.entries(env)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
}

/** Part 1. `override` rewrites every env (the test's "vox / leads live" passes); the key keeps the base env. */
export async function probeProxy(
  proxy: Proxy,
  override: (env: Record<string, string | undefined>) => Record<string, string | undefined> = (env) => env,
): Promise<Fingerprint[]> {
  const { NextRequest } = await import("next/server");
  const out: Fingerprint[] = [];
  for (const env of PROBE_ENVS) {
    setEnv(override(env));
    for (const [host, extra] of HOSTS) {
      for (const path of PATHS) {
        const res = await proxy(new NextRequest(`http://localhost:8080${path}`, { headers: { host, "accept-language": "en", ...extra } }));
        const headers = [...res.headers.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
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

// ── Part 2: the dashboard data ─────────────────────────────────────────

type Env = Record<string, string | undefined>;
type Entries = string[];
export type NavInput = {
  door: string;
  entries: Entries;
  role: string | null;
  features: Record<string, boolean>;
  env: Env;
  asUserId: string | null;
  trials: Record<string, unknown>;
  /** The account's users.site (main ignores it). */
  site: string | null;
};

/** The functions the probe calls: main's or the branch's, behind one shape. */
export type Adapter = {
  nav: (input: NavInput) => unknown;
  siteAllows: (site: string | null | undefined, offer: string, env: Env) => boolean;
  siteAllowsProducts: (site: string | null | undefined, products: string[], env: Env) => boolean;
  trialStart: (product: string, account: Record<string, unknown>, env: Env) => unknown;
  legacyCard: (input: { connectorRowCount: number; toolsConfig: unknown; mainNumber: { phoneNumber: string; label: string } | null }, account: { site: string | null; role: string | null }, env: Env) => unknown;
  canAdd: (account: { subscriptionStatus: string; role: string | null; site: string | null }, count: number, env: Env) => unknown;
};

/** The dashboard envs: SITES_LIVE naming neither vox nor leads, with every product switch. */
export const DATA_ENVS: Env[] = [];
for (const SITES_LIVE of [undefined, " reception,bogus "]) {
  for (const CLIENT_AGENT of [undefined, "admin", "all"]) {
    for (const CAMPAIGN_DISPATCH of [undefined, "dry", "on"]) {
      DATA_ENVS.push({ SITES_LIVE, CLIENT_AGENT, CAMPAIGN_DISPATCH, PRODUCT_ORDERS: "on", PRODUCT_TRIALS: "on" });
    }
  }
}

const ENTRIES: Entries[] = [["reception"], ["reception", "sales"], ["reception", "connect"], ["reception", "sales", "connect"], ["connect"], []];
const ROLES = [null, "admin"];
const FEATURES: Record<string, boolean>[] = [{}, { outbound_campaigns: true }];
const DOORS = ["reception", "sales", "connect"];
const SITES_RECEPTION: (string | null)[] = ["reception", null];
const TRIALS = [{}, { connect: { state: "available", startable: true }, sales: { state: "available", startable: true } }];

const PRODUCTS = ["reception", "reception_multi", "sales", "connect"];
const OFFERS = ["reception", "sales", "connect"];

/** A stored tools_config with the account-level agent at this switch (a valid v1 record). */
export function legacyTools(enabled: boolean) {
  return {
    version: 1,
    booking: { enabled: true, defaultDurationMinutes: null, minNoticeMinutes: null },
    contacts: { enabled: true },
    transfer: { enabled: false, when: "always" },
    orders: { enabled: false, ask: "" },
    clientAgent: { enabled, url: "https://agent.example.com/hook", mode: enabled ? "voice" : "lead", secret: null },
  };
}

export function probeData(a: Adapter): { key: string; value: string }[] {
  const out: { key: string; value: string }[] = [];
  const put = (key: string, value: unknown) => out.push({ key, value: JSON.stringify(value) });
  for (const env of DATA_ENVS) {
    const e = JSON.stringify(env);
    for (const site of SITES_RECEPTION) {
      for (const entries of ENTRIES) for (const role of ROLES) for (const features of FEATURES) for (const door of DOORS) {
        for (const asUserId of [null, "00000000-0000-4000-8000-0000000b1101"]) for (const trials of TRIALS) {
          put(`nav ${e} ${site} ${entries.join("+")} ${role} ${JSON.stringify(features)} ${door} ${asUserId} ${JSON.stringify(trials)}`, a.nav({ door, entries, role, features, env, asUserId, trials, site }));
        }
      }
      for (const o of OFFERS) put(`siteAllows ${e} ${site} ${o}`, a.siteAllows(site, o, env));
      for (const combo of [["reception", "sales"], ["reception", "connect"], ["reception_multi", "sales", "connect"], ["connect"], ["sales"]]) {
        put(`siteAllowsProducts ${e} ${site} ${combo.join("+")}`, a.siteAllowsProducts(site, combo, env));
      }
      for (const p of PRODUCTS) {
        for (const status of ["trialing", "active"]) {
          const account = { subscriptionPlan: "global", subscriptionStatus: status, products: { base: "reception", addons: [] }, trialledProducts: [], site };
          put(`trialStart ${e} ${site} ${p} ${status}`, a.trialStart(p, account, env));
        }
      }
      for (const role of ROLES) {
        for (const [label, toolsConfig] of [
          ["on", legacyTools(true)],
          ["off", legacyTools(false)],
          ["none", null],
        ] as const) {
          for (const rows of [0, 1]) {
            put(`legacy ${e} ${site} ${role} ${label} rows=${rows}`, a.legacyCard({ connectorRowCount: rows, toolsConfig, mainNumber: { phoneNumber: "+15550001101", label: "Main" } }, { site, role }, env));
          }
        }
        for (const status of ["trialing", "active"]) for (const count of [0, 1, 5]) {
          put(`canAdd ${e} ${site} ${role} ${status} ${count}`, a.canAdd({ subscriptionStatus: status, role, site }, count, env));
        }
      }
    }
  }
  return out;
}

/** The fixture form: the distinct values once, then each row's index (rows in probe order, keys hashed). */
export type PackedData = { rows: number; keysSha: string; values: string[]; order: number[] };

export function packData(rows: { key: string; value: string }[]): PackedData {
  const values: string[] = [];
  const at = new Map<string, number>();
  const order = rows.map((r) => {
    let i = at.get(r.value);
    if (i === undefined) {
      i = values.length;
      values.push(r.value);
      at.set(r.value, i);
    }
    return i;
  });
  return { rows: rows.length, keysSha: createHash("sha256").update(rows.map((r) => r.key).join("\n")).digest("hex"), values, order };
}
