// SITE1: the host map (lib/sites.ts) and the inertness guard on users.site.
// The real-DB side (migration 0066, the unique index) is in
// scripts/tests/users-site-db.test.ts, run by scripts/users-site-db.sh.
// Run with:  npx tsx scripts/tests/sites.test.ts

import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import { getTableConfig } from "drizzle-orm/pg-core";

import { users } from "../../lib/db/schema";
import { isSite, parseSiteHosts, siteForHost, siteOrigin, SITES } from "../../lib/sites";

const errors: string[] = [];
const log = (m: string) => errors.push(m);
const parse = (raw: string | undefined | null) => {
  errors.length = 0;
  return parseSiteHosts(raw, log);
};

const FULL = "reception=aitamara.com,www.aitamara.com;leads=leads.aitamara.com;vox=vox.aitamara.com";

// ── Values ────────────────────────────────────────────────────────────────
assert.deepEqual([...SITES], ["reception", "leads", "vox"]);
assert.equal(isSite("vox"), true);
assert.equal(isSite("Vox"), false);
assert.equal(isSite("sales"), false);
assert.equal(isSite(undefined), false);

// ── Valid ─────────────────────────────────────────────────────────────────
{
  const m = parse(FULL);
  assert.ok(m);
  assert.deepEqual(errors, []);
  assert.deepEqual(m.hosts, {
    reception: ["aitamara.com", "www.aitamara.com"],
    leads: ["leads.aitamara.com"],
    vox: ["vox.aitamara.com"],
  });
  assert.equal(m.byHost.size, 4);
  assert.equal(siteForHost("aitamara.com", m), "reception");
  assert.equal(siteForHost("www.aitamara.com", m), "reception");
  assert.equal(siteForHost("leads.aitamara.com", m), "leads");
  assert.equal(siteForHost("vox.aitamara.com", m), "vox");
  // www is an alias: the origin is always the FIRST host.
  assert.equal(siteOrigin("reception", m), "https://aitamara.com");
  assert.equal(siteOrigin("leads", m), "https://leads.aitamara.com");
  assert.equal(siteOrigin("vox", m), "https://vox.aitamara.com");
}

// Whitespace, case and a trailing ";" are tolerated in the env value.
{
  const m = parse("  Reception = AITAMARA.com , www.aitamara.com ; VOX=vox.aitamara.com; ");
  assert.ok(m);
  assert.deepEqual(errors, []);
  assert.deepEqual(m.hosts.reception, ["aitamara.com", "www.aitamara.com"]);
  assert.equal(siteForHost("vox.aitamara.com", m), "vox");
  // A site absent from the map: no host, no origin.
  assert.equal(siteOrigin("leads", m), null);
  assert.equal(siteForHost("leads.aitamara.com", m), null);
}

// Request hosts: case, ports, a trailing dot, unknown hosts.
{
  const m = parse(FULL);
  assert.equal(siteForHost("VOX.AiTamara.com", m), "vox");
  assert.equal(siteForHost("vox.aitamara.com:8080", m), "vox");
  assert.equal(siteForHost("aitamara.com:443", m), "reception");
  assert.equal(siteForHost("WWW.aitamara.com:3000", m), "reception");
  assert.equal(siteForHost("vox.aitamara.com.", m), "vox");
  assert.equal(siteForHost("  leads.aitamara.com  ", m), "leads");
  assert.equal(siteForHost("evil.example.com", m), null);
  assert.equal(siteForHost("vox.aitamara.com.evil.example.com", m), null);
  assert.equal(siteForHost("aitamara.com.example.com", m), null);
  assert.equal(siteForHost("localhost:3000", m), null);
  assert.equal(siteForHost("[::1]:3000", m), null);
  assert.equal(siteForHost("", m), null);
  assert.equal(siteForHost(null, m), null);
  assert.equal(siteForHost(undefined, m), null);
}

// ── Unset: every function returns null, no error ──────────────────────────
for (const raw of [undefined, null, "", "   "]) {
  const m = parse(raw);
  assert.equal(m, null, `unset ${JSON.stringify(raw)}`);
  assert.deepEqual(errors, [], `unset ${JSON.stringify(raw)} logs nothing`);
  assert.equal(siteForHost("aitamara.com", m), null);
  for (const s of SITES) assert.equal(siteOrigin(s, m), null);
}

// ── Invalid: null (= unset) and exactly ONE console error ─────────────────
const INVALID: Array<[string, RegExp]> = [
  ["sales=leads.aitamara.com", /unknown site "sales"/],
  ["reception=aitamara.com;Reception=www.aitamara.com", /listed twice/],
  ["reception=aitamara.com;vox=aitamara.com", /host "aitamara.com" listed twice/],
  ["reception=aitamara.com,AITAMARA.com", /host "aitamara.com" listed twice/],
  ["vox=", /no host/],
  ["vox=vox.aitamara.com,", /bad host ""/],
  ["vox", /no "="/],
  ["reception=aitamara.com;;vox=vox.aitamara.com", /no "="/],
  ["vox=https://vox.aitamara.com", /bad host/],
  ["vox=vox.aitamara.com:8080", /bad host/],
  ["vox=vox.aitamara.com/path", /bad host/],
  ["vox=*.aitamara.com", /bad host/],
  ["vox=vox..aitamara.com", /bad host/],
  ["vox=-vox.aitamara.com", /bad host/],
];
for (const [raw, why] of INVALID) {
  const m = parse(raw);
  assert.equal(m, null, `invalid ${raw}`);
  assert.equal(errors.length, 1, `invalid ${raw}: one error`);
  assert.match(errors[0], why, `invalid ${raw}: reason`);
  assert.match(errors[0], /treated as unset/);
  assert.equal(siteForHost("vox.aitamara.com", m), null);
  assert.equal(siteOrigin("vox", m), null);
}

// The default logger is console.error, called once.
{
  const orig = console.error;
  const seen: unknown[][] = [];
  console.error = (...a: unknown[]) => void seen.push(a);
  try {
    assert.equal(parseSiteHosts("nope=x.example.com"), null);
  } finally {
    console.error = orig;
  }
  assert.equal(seen.length, 1);
}

// ── Schema: users.site, NOT NULL, default 'reception' ─────────────────────
assert.equal(users.site.name, "site");
assert.equal(users.site.notNull, true);
assert.equal(users.site.default, "reception");
// SITE9 dropped the global e-mail unique; uniqueness is per site
// (users_site_email_unique on (site, lower(email))).
assert.equal(users.email.isUnique, false, "no global unique on users.email (SITE9)");
const siteEmail = getTableConfig(users).indexes.find((i) => i.config.name === "users_site_email_unique");
assert.ok(siteEmail?.config.unique, "the per-site unique index users_site_email_unique stays");
assert.equal(getTableConfig(users).uniqueConstraints.length, 0, "no unique constraint on users");

// ── Inert: users.site has ONE reader, SITE_HOSTS none yet ─────────────────
// SITE1 added the column and the pure helpers. SITE2 lifted the "imports
// lib/sites" line (Site is used across the auth code) and allows users.site
// in lib/auth/account-lookup.ts only, the one (site, email) lookup. SITE3
// resolves the site from the host: SITE_HOSTS is read by lib/site-resolve.ts
// only (lib/auth/site-auth.ts goes through it). SITE4 reads users.site from
// the account rows whose e-mails / links / OAuth start depend on the
// account's site (lib/site-url.ts accountSite): the list below, no other.
// SITE6 adds the /onboarding page (a vox / leads account never sees the
// reception wizard; the provision route was already listed for SITE4).
// SITE7 adds GET /api/dashboard/me (the session's own account, read-only).
// SITE8 adds the admin console: the users list (its site column + filter),
// the per-account header, and the admin routes whose rules or payloads
// follow the account's site. The vox-connect-only PR adds the grant paths
// (one product family per site) and the early sender check's site read.
const SITE4_SITE_READERS = new Set([
  "app/[locale]/onboarding/page.tsx",
  "app/api/cron/trial-cleanup/route.ts",
  "app/api/dashboard/hyp/create-payment/route.ts",
  "app/api/dashboard/me/route.ts", // SITE7: the account's own site, shown in vox "Réglages"
  "app/api/dashboard/hyp/callback/route.ts",
  "app/api/onboarding/google/start/route.ts",
  "app/api/onboarding/provision/route.ts",
  "lib/connectors/numbers.ts", // B5: a claim records its claimer's site
  "lib/connectors/write.ts", // B5: a claimed number only attaches on its site
  "lib/contact-code-store.ts",
  "lib/email-test/deps.ts",
  "lib/order-activation.ts",
  "lib/order-create.ts",
  "lib/owner-digest-run.ts",
  "lib/renewal-reminder-deps.ts",
  "lib/usage-warnings-deps.ts",
  "app/admin/users/[userId]/layout.tsx", // SITE8: the site badge of every per-account page
  "app/api/admin/demo-user/route.ts", // SITE8: the home-page demo is a reception account
  "app/api/admin/internal-restore-admin-google/route.ts", // SITE8: a manual number is reception's; payload site
  "app/api/admin/internal-set-subscription/route.ts", // SITE8: payload site
  "app/api/admin/internal-tenants-status/route.ts", // SITE8: payload site
  "app/api/admin/numbers/route.ts", // SITE8: a manual number is reception's
  "app/api/admin/users/[userId]/route.ts", // SITE8: payload site
  "lib/admin/users-list.ts", // SITE8: the list's ?site= filter
  "lib/finance/cost.ts", // SITE8: the finance tenants carry their site
  // One product family per site (lib/site-offers.ts): the grant paths read
  // the account's site to refuse what it may not be given.
  "app/api/dashboard/subscription/schedule-change/route.ts", // a plan change is a reception plan
  "lib/product-trials-start.ts", // the trial POST's decision (wrong_site)
  "lib/products.ts", // the trial's `startable`, the same decision as the POST
  "lib/account-site-load.ts", // the site-aware early sender check of the send routes
  // SITE10: the leads site (sales only).
  "lib/campaigns/plan-gate.ts", // the call centre opens for a leads account holding sales
  "lib/campaigns/sales-trial-gate.ts", // a leads account on its sign-up trial is capped by its sales trial
  "lib/product-gates.ts", // the menu's sales gate follows the same leads rule
  "lib/leads-dashboard.ts", // the leads dashboard data (dispatchMode, the sales-only menu)
  "app/admin/users/[userId]/sales/page.tsx", // the admin sees the tenant's menu state, leads rule included
  "app/api/dashboard/billing-stats/route.ts", // the sign-up trial cap is shown only where the account trial applies
  // SITE11: reception stops offering Connect / sales once vox / leads is live.
  "lib/connectors/page.ts", // the legacy card and canAdd follow the account's site
  "app/api/dashboard/tools/route.ts", // the account-level agent is not offered on reception once vox is live
  "app/api/dashboard/tools/client-agent/test/route.ts", // likewise its test
  "lib/minutes-admin-alerts-deps.ts", // #534: the minutes admin alert covers vox accounts only (users.site = 'vox')
  "lib/connectors/agent-alert-deps.ts", // the « your agent stopped answering » e-mail: vox accounts only, its sender and link
  "lib/google.ts", // F4: the calendar caller reads the site with time_zone (a vox zone is display-only on the call path)
  "app/api/account/time-zone/route.ts", // the time zone is editable on a vox or reception account (leads: admin-only); upcomingBookings on reception only
  "lib/api/site-guard.ts", // the five reception-only routes refuse a vox / leads account (404)
  "lib/voice/connector-voice-deps.ts", // the « Voix et style » GET / save (/api/vox/connectors/[id]/voice) opens for a vox account only
  "lib/live-test/voice-test-deps.ts", // M4: the microphone test (POST /api/vox/mic-session) opens for a vox account only
  "lib/voice-try/account.ts", // #669: the vox try account's ensure writes and checks its own site ("vox")
  "lib/connectors/number-rule.ts", // the number rule's account columns, moved out of numbers.ts (leads: no number; free unlimited: vox only)
  "lib/expired-numbers-deps.ts", // the release 30 days after the paid period: vox accounts only, the other sites counted
  "lib/connectors/number-countries.ts", // numbers outside Israel: vox accounts only, any other site gets Israel alone
  "lib/connectors/number-cost.ts", // #723: the admin number-standing block (fresh trial = the account's site rule, SITE8)
  // The fixed opening of the call-centres app's calls, always on a row that was read already (lib/agent/outbound-disclosure-load.ts).
  "lib/tools/load.ts", // the outbound config routes
  "lib/agent/session-instructions-load.ts", // the outbound prompt preview
  "lib/expired-grace-gate.ts", // the browser test of an outbound agent
  "app/api/dashboard/campaigns/[id]/status/route.ts", // the start of a campaign
  "app/api/dashboard/campaigns/[id]/test-call/route.ts", // its test call
]);
// SITE_HOSTS: lib/site-resolve.ts; SITE11 (VP rule 9) adds the narrowing's
// single reader (a site live but absent from SITE_HOSTS is not live, in a
// pure module the client-safe grant rule imports, so not via site-resolve's
// node:crypto) and its daily alert (names the variable in the alert text).
const SITE_HOSTS_READERS = new Set(["lib/site-resolve.ts", "lib/sites-live.ts", "lib/sites-live-alert.ts"]);
const ROOT = path.resolve(__dirname, "..", "..");
const strip = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
const offenders: string[] = [];
for (const dir of ["app", "lib", "components", "i18n", "auth.ts", "auth-handlers.ts", "proxy.ts"]) {
  const abs = path.join(ROOT, dir);
  const files = dir.endsWith(".ts")
    ? [abs]
    : readdirSync(abs, { recursive: true, withFileTypes: true })
        .filter((e) => e.isFile() && /\.(ts|tsx)$/.test(e.name))
        .map((e) => path.join(e.parentPath ?? e.path, e.name));
  for (const f of files) {
    const rel = path.relative(ROOT, f).split(path.sep).join("/");
    if (rel === "lib/sites.ts" || rel === "lib/db/schema.ts") continue;
    const src = strip(readFileSync(f, "utf8"));
    if (rel !== "lib/auth/account-lookup.ts" && !SITE4_SITE_READERS.has(rel) && /users\.site\b/.test(src)) offenders.push(`${rel}: reads users.site`);
    if (!SITE_HOSTS_READERS.has(rel) && /SITE_HOSTS/.test(src)) offenders.push(`${rel}: reads SITE_HOSTS`);
  }
}
assert.deepEqual(offenders, [], "users.site is read by account-lookup.ts and the SITE4 readers only; SITE_HOSTS by site-resolve.ts only");

console.log("sites: ok");
