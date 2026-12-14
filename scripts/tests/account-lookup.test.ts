// SITE2: the (site, email) account lookup (lib/auth/account-lookup.ts), the
// per-site address limiter key, the jwt callback's site scoping (sessionJwt), and the source
// guard that keeps every e-mail → account lookup in account-lookup.ts.
// The real-DB side is scripts/tests/site-email-lookups-db.test.ts, run by
// scripts/site-email-lookups-db.sh.
// Run with:  npx tsx scripts/tests/account-lookup.test.ts

import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import { PgDialect } from "drizzle-orm/pg-core";

process.env.AUTH_SECRET = "unit-test-secret-not-a-real-one";

import { currentSite, internalSiteParam, siteEmailMatch, userIdOnSite } from "../../lib/auth/account-lookup";
import { TRY_ACCOUNT_ID } from "../../lib/voice-try/ids";
import { sessionJwt, type SessionJwtDeps } from "../../lib/auth/session-jwt";
import { SITES } from "../../lib/sites";
import { addressLimiterKey, limiterKey } from "../../lib/verification-limits/policy";

async function main() {
  // ── currentSite: the SITE2 placeholder ────────────────────────────────────
  assert.equal(await currentSite(), "reception", "currentSite() is reception until SITE3");

  // ── siteEmailMatch: site + lower(email), the users_site_email_unique shape ─
  const q = new PgDialect().sqlToQuery(siteEmailMatch("vox", "Owner@Example.COM"));
  // #669: the vox try account is never matched ("users"."id" IS DISTINCT FROM the fixed id).
  assert.equal(q.sql, `("users"."site" = $1 and lower("users"."email") = $2 and "users"."id" IS DISTINCT FROM $3::uuid)`);
  assert.deepEqual(q.params, ["vox", "owner@example.com", TRY_ACCOUNT_ID], "the site, then the lowercased e-mail, then the try account's id");
  for (const site of SITES) {
    assert.deepEqual(new PgDialect().sqlToQuery(siteEmailMatch(site, "a@example.com")).params, [site, "a@example.com", TRY_ACCOUNT_ID]);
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

  const idq = new PgDialect().sqlToQuery(userIdOnSite("leads", "u1"));
  assert.equal(idq.sql, `("users"."id" = $1 and "users"."site" = $2 and "users"."id" IS DISTINCT FROM $3::uuid)`);
  assert.deepEqual(idq.params, ["u1", "leads", TRY_ACCOUNT_ID]);

  // ── sessionJwt: every read is within the request's site ───────────────────
  // One "users table" holding the same e-mail on reception and vox.
  const H = "$2a$04$mockmockmockmockmockmuQ1y0oZJ8cE4kqV0Xx1xYwz9nB2c3d4e"; // bcrypt-shaped mock
  const table = [
    { id: "id-reception", site: "reception", email: "owner@example.com", passwordHash: H },
    { id: "id-vox", site: "vox", email: "owner@example.com", passwordHash: H },
  ];
  const deps = (site: (typeof SITES)[number]): SessionJwtDeps & { reads: string[] } => {
    const reads: string[] = [];
    return {
      reads,
      site: async () => site,
      findByEmail: async (email, s) => {
        reads.push(`email:${s}:${email}`);
        return table.find((r) => r.site === s && r.email === email);
      },
      findPasswordHash: async (id, s) => {
        reads.push(`id:${s}:${id}`);
        return table.find((r) => r.site === s && r.id === id)?.passwordHash;
      },
    };
  };
  const google = { provider: "google" };
  const rec = deps("reception");
  const recTok = await sessionJwt({ token: { sub: "google-sub", email: "Owner@Example.com" }, account: google, trigger: "signIn" }, rec);
  assert.equal(recTok?.sub, "id-reception", "reception: the reception account");
  assert.deepEqual(rec.reads, ["email:reception:owner@example.com"]);
  assert.equal(Object.keys(recTok!).sort().join(","), "email,pwfp,sub", "no site field added to the token");
  const vox = deps("vox");
  const voxTok = await sessionJwt({ token: { sub: "google-sub", email: "owner@example.com" }, account: google, trigger: "signIn" }, vox);
  assert.equal(voxTok?.sub, "id-vox", "vox: the vox account");
  // Later requests: the id is read within the site; another site's token ends.
  assert.ok(await sessionJwt({ token: { ...recTok! } }, deps("reception")), "reception token kept on reception");
  assert.equal(await sessionJwt({ token: { ...recTok! } }, deps("vox")), null, "reception token refused on vox");
  assert.equal(await sessionJwt({ token: { ...voxTok! } }, deps("reception")), null, "vox token refused on reception");
  assert.ok(await sessionJwt({ token: { ...voxTok! } }, deps("vox")));
  // Credentials: the authorize() id must be on the site too.
  assert.equal(await sessionJwt({ token: {}, user: { id: "id-vox" }, account: { provider: "credentials" }, trigger: "signIn" }, deps("reception")), null);
  assert.equal((await sessionJwt({ token: {}, user: { id: "id-reception" }, account: { provider: "credentials" }, trigger: "signIn" }, deps("reception")))?.sub, "id-reception");
  // Google e-mail held only on another site: no account on this site → no session.
  table.splice(0, 1);
  assert.equal(await sessionJwt({ token: { sub: "g", email: "owner@example.com" }, account: google, trigger: "signIn" }, deps("reception")), null);

  // ── Source guard: every e-mail → account lookup goes through account-lookup.ts ─
  // The admin console's search (SITE8, adminAccountSearch: every site's
  // matches, each labelled) lives in account-lookup.ts too, so the
  // allow-list is account-lookup.ts alone.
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
