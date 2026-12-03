// SITE3 source guard: the relay headers, the relayed client IP and the
// downstream site header have ONE reader each, nothing logs them, the /api
// routes never read x-tamara-site, and SITE3 keeps the [locale] / root
// layouts static (no headers() there).
// Run with:  npx tsx scripts/tests/site-resolve-guard.test.ts

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";

const ROOT = path.resolve(__dirname, "..", "..");
const files = execFileSync("git", ["ls-files", "-co", "--exclude-standard"], { cwd: ROOT, encoding: "utf8" })
  .split("\n")
  .filter((f) => /\.(ts|tsx|js|mjs|cjs)$/.test(f))
  .filter((f) => !f.startsWith("scripts/tests/") && !f.startsWith("node_modules/") && !f.startsWith(".next/"));
const strip = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`])\/\/.*$/gm, "$1");
const src = new Map(files.map((f) => [f, strip(readFileSync(path.join(ROOT, f), "utf8"))]));

const offenders = (re: RegExp, allowed: string[]) =>
  [...src].filter(([f, s]) => !allowed.includes(f) && re.test(s)).map(([f]) => f);

// The relay pair and the relayed client IP: lib/site-resolve.ts only.
assert.deepEqual(offenders(/x-tamara-site-host|x-tamara-site-proxy-secret|x-tamara-client-ip/i, ["lib/site-resolve.ts"]), [],
  "only lib/site-resolve.ts reads the relay / client-ip headers");
// Any other spelling of the x-tamara-site* / client-ip family (built strings).
assert.deepEqual(offenders(/["'`]x-tamara-(site|client)[^"'`]*\$\{|["'`]x-tamara-["'`]\s*\+/i, []), [], "no built x-tamara-* header names");
// The downstream site header: named by lib/site-resolve.ts (SITE_REQUEST_HEADER,
// used by proxy.ts) and read by the page tree's helper lib/site-from-headers.ts (T1).
assert.deepEqual(offenders(/x-tamara-site(?![-\w])/i, ["lib/site-resolve.ts", "lib/site-from-headers.ts"]), [],
  "x-tamara-site is named in lib/site-resolve.ts and read by lib/site-from-headers.ts only");
assert.deepEqual(offenders(/SITE_REQUEST_HEADER/, ["lib/site-resolve.ts", "proxy.ts"]), [], "SITE_REQUEST_HEADER: the proxy only");
// The /api routes never read x-tamara-site (it is client-settable there: the
// proxy does not run on /api). They call resolveSite(headers).
assert.deepEqual(
  [...src].filter(([f, s]) => f.startsWith("app/api/") && /site-from-headers|SITE_REQUEST_HEADER|x-tamara-site/i.test(s)).map(([f]) => f),
  [],
  "no /api route reads x-tamara-site",
);
// The sealed internal-site stamp (server-action redirects' internal fetch):
// named, sealed and verified in lib/site-resolve.ts only.
assert.deepEqual(offenders(/x-tamara-internal-site|internal-site-key/i, ["lib/site-resolve.ts"]), [], "only lib/site-resolve.ts names the internal-site stamp");
// Nothing in lib/site-resolve.ts logs.
assert.doesNotMatch(src.get("lib/site-resolve.ts")!, /console\.|logEvent|logger/, "lib/site-resolve.ts never logs");
// resolveSite never reads X-Forwarded-Host.
assert.doesNotMatch(src.get("lib/site-resolve.ts")!, /x-forwarded-host/i, "resolveSite never reads X-Forwarded-Host");

// The [locale] and root layouts stay static: SITE3 adds no headers() there
// (each top-level segment's layout is a root layout; _root holds the shared one).
const layouts = files.filter((f) => /^app\/[^/]+\/layout\.tsx$/.test(f) || f === "app/_root/plain-root-layout.tsx");
assert.ok(layouts.includes("app/[locale]/layout.tsx") && layouts.includes("app/_root/plain-root-layout.tsx"), "the root layouts are checked");
for (const f of layouts) {
  assert.doesNotMatch(src.get(f)!, /next\/headers|currentSite|resolveSite/, `${f} stays static`);
}

console.log("site-resolve-guard: ok");
