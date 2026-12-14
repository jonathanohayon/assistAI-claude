// SITE8: the admin console shows each account's site and acts on it with
// that site's rules. Pure parts and source guards (the DB parts are in
// scripts/tests/site8-admin-db.test.ts):
//   1. the users list's filters (?site=, ?q=) and their SQL;
//   2. the site labels (fr / en / he; "Tamara" stays Latin in Hebrew);
//   3. the SiteBadge render;
//   4. the account-site rules of the admin actions;
//   5. source guards: the badge in the header shared by every
//      /admin/users/[userId]/* page, the list's column, the site on the
//      admin payloads, no session minted by the admin code.
// Mock data only.

import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import { PgDialect } from "drizzle-orm/pg-core";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { SiteBadge } from "../../components/admin/SiteBadge";
import { adminDemoAccountRefused, adminNumberAssignRefused, WRONG_SITE } from "../../lib/admin/account-site-rules";
import { adminUsersFiltered, adminUsersWhere, parseAdminUsersQuery } from "../../lib/admin/users-list";
import { siteLabel, siteLabels } from "../../lib/site-labels";
import { SITES } from "../../lib/sites";

const ROOT = path.resolve(__dirname, "..", "..");
const read = (rel: string) => readFileSync(path.join(ROOT, rel), "utf8");
// Line comments only (a block-comment strip would eat "/admin/users/[userId]/*" paths in comments).
const strip = (s: string) => s.replace(/^\s*(\/\/|\*|\/\*).*$/gm, "");
const dialect = new PgDialect();

// ── 1. The list's filters ────────────────────────────────────────────────
{
  assert.deepEqual(parseAdminUsersQuery({}), { site: null, q: "" });
  assert.deepEqual(parseAdminUsersQuery({ site: "vox" }), { site: "vox", q: "" });
  assert.deepEqual(parseAdminUsersQuery({ site: " LEADS " }), { site: "leads", q: "" });
  assert.deepEqual(parseAdminUsersQuery({ site: "reception", q: "  owner@example.com " }), { site: "reception", q: "owner@example.com" });
  // An unknown site reads as "every site", never as an error.
  assert.deepEqual(parseAdminUsersQuery({ site: "evil" }), { site: null, q: "" });
  assert.deepEqual(parseAdminUsersQuery({ site: ["vox", "leads"], q: ["a", "b"] }), { site: "vox", q: "a" });
  assert.equal(parseAdminUsersQuery({ q: "x".repeat(500) }).q.length, 200, "the search is capped");
  assert.equal(adminUsersFiltered({ site: null, q: "" }), false);
  assert.equal(adminUsersFiltered({ site: "vox", q: "" }), true);
  assert.equal(adminUsersFiltered({ site: null, q: "a" }), true);

  assert.equal(adminUsersWhere({ site: null, q: "" }), undefined, "no filter = every account");
  const bySite = dialect.sqlToQuery(adminUsersWhere({ site: "vox", q: "" })!);
  assert.match(bySite.sql, /"users"\."site" = \$1/);
  assert.deepEqual(bySite.params, ["vox"]);
  // The search is NOT scoped to a site: the same e-mail on two sites returns both.
  const bySearch = dialect.sqlToQuery(adminUsersWhere({ site: null, q: "Owner@Example.com" })!);
  assert.doesNotMatch(bySearch.sql, /"site"/);
  assert.match(bySearch.sql, /"users"\."email" ilike \$1 or "users"\."display_name" ilike \$2/);
  assert.deepEqual(bySearch.params, ["%Owner@Example.com%", "%Owner@Example.com%"]);
  // Both combine (AND).
  const both = dialect.sqlToQuery(adminUsersWhere({ site: "leads", q: "owner" })!);
  assert.match(both.sql, /"users"\."site" = \$1 and \("users"\."email" ilike \$2/);
  assert.deepEqual(both.params, ["leads", "%owner%", "%owner%"]);
  // LIKE wildcards typed by the admin are literal.
  assert.deepEqual(dialect.sqlToQuery(adminUsersWhere({ site: null, q: "a%b_c\\" })!).params[0], "%a\\%b\\_c\\\\%");
}

// ── 2. Labels ────────────────────────────────────────────────────────────
{
  assert.deepEqual(siteLabels("fr"), { reception: "Réception", leads: "Leads", vox: "Vox Tamara" });
  assert.deepEqual(siteLabels("en"), { reception: "Reception", leads: "Leads", vox: "Vox Tamara" });
  const he = siteLabels("he");
  assert.equal(he.vox, "Vox Tamara", "the brand stays Latin in Hebrew");
  for (const s of SITES) {
    assert.doesNotMatch(he[s], /תמרה|טמרה|תמארה/, `HE ${s}: never a Hebrew transliteration of the brand`);
    for (const l of ["fr", "en", "he"] as const) assert.ok(siteLabel(s, l).trim(), `${l}.${s} is set`);
  }
  assert.equal(siteLabel("vox"), "Vox Tamara", "the admin console's default is French");
  // The three message files hold exactly the three keys.
  for (const l of ["fr", "en", "he"]) {
    assert.deepEqual(Object.keys(JSON.parse(read(`messages/${l}.json`)).SiteLabels).sort(), [...SITES].sort(), l);
  }
}

// ── 3. The badge ─────────────────────────────────────────────────────────
{
  const html = renderToStaticMarkup(createElement(SiteBadge, { site: "vox", label: "Vox Tamara" }));
  assert.match(html, /data-site="vox"/);
  assert.match(html, />Vox Tamara<\/span>$/);
  for (const s of SITES) {
    assert.match(renderToStaticMarkup(createElement(SiteBadge, { site: s, label: siteLabel(s) })), new RegExp(`data-site="${s}"`));
  }
}

// ── 4. The account-site rules of the admin actions ───────────────────────
{
  assert.deepEqual(WRONG_SITE, { error: "wrong_site" });
  assert.equal(adminNumberAssignRefused("reception"), false);
  assert.equal(adminNumberAssignRefused(null), false, "unknown = reception (the column default)");
  assert.equal(adminNumberAssignRefused("vox"), true);
  assert.equal(adminNumberAssignRefused("leads"), true);
  assert.equal(adminDemoAccountRefused("reception"), false);
  assert.equal(adminDemoAccountRefused(undefined), false);
  assert.equal(adminDemoAccountRefused("vox"), true);
  assert.equal(adminDemoAccountRefused("leads"), true);
}

// ── 5. Source guards ─────────────────────────────────────────────────────
{
  // The header shared by EVERY /admin/users/[userId]/* page: one layout, the
  // only one under [userId], reads users.site and renders the badge.
  const layoutRel = "app/admin/users/[userId]/layout.tsx";
  const layout = strip(read(layoutRel));
  assert.match(layout, /site: users\.site/, "the layout reads the account's site");
  assert.match(layout, /const site = accountSite\(target\.site\)/);
  assert.equal((layout.match(/<SiteBadge site=\{site\} label=\{siteName\} \/>/g) ?? []).length, 2, "badge in the header and in the admin banner");
  const userDir = path.join(ROOT, "app/admin/users/[userId]");
  const files = readdirSync(userDir, { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile())
    .map((e) => path.relative(userDir, path.join(e.parentPath ?? e.path, e.name)).split(path.sep).join("/"));
  assert.deepEqual(files.filter((f) => /(^|\/)layout\.tsx$/.test(f)), ["layout.tsx"], "no nested layout replaces the shared header");
  const pages = files.filter((f) => /(^|\/)page\.tsx$/.test(f));
  assert.ok(pages.length >= 10, `every per-account page sits under the shared layout (${pages.length})`);

  // The users list: the site column, the filter, the rows carry the site.
  const table = strip(read("app/admin/admin-table.tsx"));
  assert.match(table, /<th className="px-6 py-3 font-medium">Site<\/th>/);
  assert.match(table, /<SiteBadge site=\{r\.site\} label=\{siteLabels\[r\.site\]\} \/>/);
  assert.match(table, /<form method="get" action="\/admin"/);
  assert.match(table, /name="site"/);
  assert.match(table, /name="q"/);
  const page = strip(read("app/admin/page.tsx"));
  assert.match(page, /site: accountSite\(u\.site\)/);
  // #669: the filter is AND-ed with the vox try account's exclusion (notTryAccount).
  assert.match(page, /\.where\(and\(adminUsersWhere\(listQuery\), notTryAccount\(users\.id\)\)\)/, "filtered on the server");

  // Admin payloads that describe an account carry its site.
  assert.match(strip(read("app/api/admin/users/[userId]/route.ts")), /user: \{ \.\.\.updated, site: accountSite\(target\.site\) \}/);
  assert.match(strip(read("app/api/admin/users/[userId]/route.ts")), /deleted: \{ id: userId, email, site: accountSite\(before\?\.site\) \}/);
  assert.match(strip(read("app/api/admin/internal-set-subscription/route.ts")), /site: users\.site,/);
  assert.match(strip(read("app/api/admin/internal-tenants-status/route.ts")), /site: u\.site,/);
  assert.match(strip(read("lib/finance/cost.ts")), /site: accountSite\(user\.site\),/);

  // The admin code never mints a session for an account (no reception
  // session for a vox account): no signIn, no session token, no cookie write.
  const offenders: string[] = [];
  for (const dir of ["app/admin", "app/api/admin", "lib/admin"]) {
    for (const e of readdirSync(path.join(ROOT, dir), { recursive: true, withFileTypes: true })) {
      if (!e.isFile() || !/\.(ts|tsx)$/.test(e.name)) continue;
      const rel = path.relative(ROOT, path.join(e.parentPath ?? e.path, e.name)).split(path.sep).join("/");
      if (rel === "app/api/admin/auth/[...nextauth]/route.ts") continue; // the admin's OWN sign-in handlers
      const src = strip(read(rel));
      if (/\bsignIn\s*\(|\bencode\s*\(|session-token|cookies\(\)\s*\)?\.set|\.cookies\.set\(/.test(src)) offenders.push(rel);
    }
  }
  assert.deepEqual(offenders, [], "no admin file creates a session");
  assert.equal(read("app/api/admin/auth/[...nextauth]/route.ts").trim(), 'export { GET, POST } from "@/auth-handlers";');
}

console.log("site8-admin: ok");
