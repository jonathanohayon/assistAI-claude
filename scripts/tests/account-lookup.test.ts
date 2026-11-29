// SITE2: the (site, email) account lookup (lib/auth/account-lookup.ts), the
// per-site address limiter key, the jwt callback's site check, and the source
// guard that keeps every e-mail → account lookup in account-lookup.ts.
// The real-DB side is scripts/tests/site-email-lookups-db.test.ts, run by
// scripts/site-email-lookups-db.sh.
// Run with:  npx tsx scripts/tests/account-lookup.test.ts

import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import { PgDialect } from "drizzle-orm/pg-core";

import { currentSite, internalSiteParam, siteEmailMatch } from "../../lib/auth/account-lookup";
import { jwtCallback, tokenSite, type JwtCallbackDeps } from "../../lib/auth/jwt-callback";
import { SITES } from "../../lib/sites";
import { addressLimiterKey, limiterKey } from "../../lib/verification-limits/policy";

async function main() {
  // ── currentSite: the SITE2 placeholder ────────────────────────────────────
  assert.equal(await currentSite(), "reception", "currentSite() is reception until SITE3");

  // ── siteEmailMatch: site + lower(email), the users_site_email_unique shape ─
  const q = new PgDialect().sqlToQuery(siteEmailMatch("vox", "Owner@Example.COM"));
  assert.equal(q.sql, `("users"."site" = $1 and lower("users"."email") = $2)`);
  assert.deepEqual(q.params, ["vox", "owner@example.com"], "the site, then the lowercased e-mail");
  for (const site of SITES) {
    assert.deepEqual(new PgDialect().sqlToQuery(siteEmailMatch(site, "a@example.com")).params, [site, "a@example.com"]);
  }

  // ── internalSiteParam: the ops routes' optional site ──────────────────────
  assert.equal(internalSiteParam(undefined), "reception", "absent = reception (what the routes always targeted)");
  assert.equal(internalSiteParam(null), "reception");
  assert.equal(internalSiteParam(""), "reception");
  assert.equal(internalSiteParam("vox"), "vox");
  assert.equal(internalSiteParam("leads"), "leads");
  assert.equal(internalSiteParam("Vox"), null, "case-sensitive: an unknown value is refused");
  assert.equal(internalSiteParam("prod"), null);
  assert.equal(internalSiteParam(1), null);

  // ── addressLimiterKey: reception is BYTE-IDENTICAL to the pre-SITE2 key ───
  // Pinned literal: sha256("owner@example.com"), the key every e-mail bucket
  // used before SITE2, so the deployed counters are kept as they are.
  const TODAY = "c8cd3c6427301eaf6665bccacd65ddb614527acc843a15463e3faba57124c351";
  assert.equal(limiterKey("owner@example.com"), TODAY, "precondition: today's key");
  assert.equal(addressLimiterKey("reception", "owner@example.com"), TODAY, "reception key unchanged");
  assert.equal(
    addressLimiterKey("vox", "owner@example.com"),
    "ea710c7367632ad70eed65d86adb3b14e1647295200b23414ade810eceabb5b2",
    "vox key = sha256(\"vox\\nowner@example.com\")",
  );
  const keys = SITES.map((s) => addressLimiterKey(s, "owner@example.com"));
  assert.equal(new Set(keys).size, SITES.length, "one key per site");
  assert.equal(addressLimiterKey("leads", "owner@example.com"), addressLimiterKey("leads", "owner@example.com"), "deterministic");
  // A reception address that spells another site's prefix cannot collide:
  // the separator is a newline, which no plausible address holds.
  assert.notEqual(addressLimiterKey("reception", "vox:owner@example.com"), addressLimiterKey("vox", "owner@example.com"));

  // ── jwtCallback: sign-in within the site, refuse another site's token ─────
  const accounts: Record<string, Record<string, string>> = {
    reception: { "owner@example.com": "id-reception" },
    vox: { "owner@example.com": "id-vox" },
  };
  const deps = (site: (typeof SITES)[number]): JwtCallbackDeps & { lookups: number } => {
    const d = {
      lookups: 0,
      site: async () => site,
      findUserIdBySiteEmail: async (s: string, email: string) => {
        d.lookups++;
        return accounts[s]?.[email] ?? null;
      },
    };
    return d;
  };
  const google = { provider: "google" };

  // Reception, Google: resolved by (reception, e-mail); the token keeps today's shape.
  {
    const d = deps("reception");
    const t = await jwtCallback({ token: { sub: "google-sub", email: "Owner@Example.com" }, account: google }, d);
    assert.deepEqual(t, { sub: "id-reception", email: "Owner@Example.com" }, "reception token: same fields as before SITE2");
  }
  // Vox, Google: the vox account, and the token is stamped "vox".
  {
    const t = await jwtCallback({ token: { sub: "google-sub", email: "owner@example.com" }, account: google }, deps("vox"));
    assert.deepEqual(t, { sub: "id-vox", email: "owner@example.com", site: "vox" });
  }
  // Credentials: the authorize() user id is taken as is.
  {
    const d = deps("reception");
    const t = await jwtCallback({ token: { sub: "x" }, user: { id: "u-cred" }, account: { provider: "credentials" } }, d);
    assert.deepEqual(t, { sub: "u-cred" });
    assert.equal(d.lookups, 0, "no e-mail lookup for a credentials sign-in");
  }
  // Later requests: no lookup at all, only the site check.
  {
    const d = deps("reception");
    assert.deepEqual(await jwtCallback({ token: { sub: "id-reception", email: "owner@example.com" } }, d), { sub: "id-reception", email: "owner@example.com" }, "a pre-SITE2 token (no site) passes on reception");
    assert.equal(d.lookups, 0, "the id in the token is used, never the e-mail");
    assert.equal(await jwtCallback({ token: { sub: "id-vox", site: "vox" } }, d), null, "a vox token is refused on reception");
    assert.equal(await jwtCallback({ token: { sub: "id-reception" } }, deps("vox")), null, "a reception token is refused on vox");
    assert.equal(await jwtCallback({ token: { sub: "id", site: "nope" } }, d), null, "an unknown site is refused");
    assert.deepEqual(await jwtCallback({ token: { sub: "id-vox", site: "vox" } }, deps("vox")), { sub: "id-vox", site: "vox" });
  }
  // Google e-mail unknown on this site: sub left as is (as before), still the site's token.
  {
    const t = await jwtCallback({ token: { sub: "google-sub", email: "ghost@example.com" }, account: google }, deps("reception"));
    assert.deepEqual(t, { sub: "google-sub", email: "ghost@example.com" });
  }
  assert.equal(tokenSite({}), "reception");
  assert.equal(tokenSite({ site: "leads" }), "leads");
  assert.equal(tokenSite({ site: 3 }), null);

  // ── Source guard: every e-mail → account lookup goes through account-lookup.ts ─
  // No admin e-mail search exists today (no ilike/like on users.email), so
  // the allow-list is account-lookup.ts alone.
  const ROOT = path.resolve(__dirname, "..", "..");
  const ALLOWED = new Set(["lib/auth/account-lookup.ts"]);
  const strip = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");
  const PATTERNS: [RegExp, string][] = [
    [/\b(eq|ne|ilike|like|inArray)\(\s*users\.email\b/, "drizzle e-mail match on users.email"],
    [/\$\{\s*users\.email\s*\}\s*\)?\s*(=|ilike|like)/i, "raw SQL e-mail match on users.email"],
    [/\bfrom\s+users\b[^`]*\bwhere\s+(\w+\.)?email\s*(=|ilike|like)/i, "raw SQL `from users … where email =`"],
  ];
  const offenders: string[] = [];
  const scan = (rel: string) => {
    if (ALLOWED.has(rel)) return;
    const src = strip(readFileSync(path.join(ROOT, rel), "utf8"));
    for (const [re, why] of PATTERNS) if (re.test(src)) offenders.push(`${rel}: ${why}`);
  };
  for (const dir of ["app", "lib", "components", "i18n"]) {
    for (const e of readdirSync(path.join(ROOT, dir), { recursive: true, withFileTypes: true })) {
      if (!e.isFile() || !/\.(ts|tsx|mjs|js)$/.test(e.name)) continue;
      scan(path.relative(ROOT, path.join(e.parentPath ?? e.path, e.name)).split(path.sep).join("/"));
    }
  }
  for (const f of ["auth.ts", "auth-handlers.ts", "proxy.ts", "scripts/migrate.mjs"]) scan(f);
  assert.deepEqual(offenders, [], "every e-mail → account lookup is (site, email), in lib/auth/account-lookup.ts");
  // The guard bites: the pre-SITE2 shapes are caught.
  const probe = (s: string) => PATTERNS.some(([re]) => re.test(s));
  assert.ok(probe(".where(eq(users.email, email))"));
  assert.ok(probe("ilike(users.email, q)"));
  assert.ok(probe("sql`lower(${users.email}) = ${e}`"));
  assert.ok(probe("select id from users where email = ${email} limit 1"));
  assert.ok(!probe("select id from users where site = 'reception' and lower(email) = ${email}"), "migrate.mjs's (site, email) shape passes");

  console.log("account-lookup: ok");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
