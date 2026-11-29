// SITE1: the host map (lib/sites.ts) and the inertness guard on users.site.
// The real-DB side (migration 0066, the unique index) is in
// scripts/tests/users-site-db.test.ts, run by scripts/users-site-db.sh.
// Run with:  npx tsx scripts/tests/sites.test.ts

import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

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
// The global e-mail unique stays until SITE9.
assert.equal(users.email.isUnique, true);

// ── Inert: nothing reads users.site or SITE_HOSTS yet ─────────────────────
// SITE1 only adds the column and the pure helpers. The first reader lands in
// a later SITE step, which removes the matching line of this guard.
// lib/sites is imported ONLY by the importers listed here (T1: the front-end
// site helper, and the root shell for the `Site` type), exactly these.
const SITES_IMPORTERS = ["app/_root/root-html.tsx", "lib/site-from-headers.ts"];
const sitesImporters: string[] = [];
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
    const importsSites = /lib\/sites["']/.test(src) || (rel.startsWith("lib/") && /from\s*["']\.\/sites["']/.test(src));
    if (importsSites) {
      sitesImporters.push(rel);
      if (!SITES_IMPORTERS.includes(rel)) offenders.push(`${rel}: imports lib/sites`);
    }
    if (/users\.site\b/.test(src)) offenders.push(`${rel}: reads users.site`);
    if (/SITE_HOSTS/.test(src)) offenders.push(`${rel}: reads SITE_HOSTS`);
  }
}
assert.deepEqual(offenders, [], "SITE1 is inert");
assert.deepEqual(sitesImporters.sort(), [...SITES_IMPORTERS].sort(), "the lib/sites importers are exactly the allow-list");

console.log("sites: ok");
