// SITE4 source guard: every absolute link to the app is built by
// lib/site-url.ts from the ACCOUNT's site. Outside that file, no code (comments
// stripped) in app/, lib/, components/ or the root .ts files may hold an
// "aitamara.com" literal or read APP_URL directly, except the allow-list
// below, each entry with its reason. A stale entry (the file no longer
// matches) fails too, so the list never outgrows the code.
// Run with: npx tsx scripts/tests/site4-links-guard.test.ts

import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

const ROOT = new URL("../../", import.meta.url).pathname;

const DOMAIN = /aitamara\.com/;
const APP_URL_READ = /\benv\.APP_URL\b|\benv\[\s*["']APP_URL["']\s*\]/;

const DOMAIN_ALLOWED: Record<string, string> = {
  "lib/site-url.ts": "the helper itself: reception's public origin with SITE_HOSTS unset",
  "lib/website-scan/crawl.ts": "the crawler's User-Agent contact URL, sent to third-party sites, not a customer link",
  "lib/payment-base.ts": "an example value in the admin alert's text (\"Set APP_URL (e.g. https://aitamara.com)\"), not a link",
  "lib/sample-agent.ts": "the vox sample agent's fixed address (a client-safe constant the wizard fills in; lib/site-url.ts reaches node:crypto); scripts/tests/sample-agent.test.ts pins it to RECEPTION_PUBLIC_ORIGIN",
};

const APP_URL_ALLOWED: Record<string, string> = {
  "lib/site-url.ts": "the helper itself: today's base with SITE_HOSTS unset",
  "app/api/twilio/voice-bridge/route.ts": "the URL Twilio signed (signature check): the deployment's own address, not a customer link",
  "lib/app-origin.ts": "request-scoped origin (current Host first); env only outside a request, not an account link",
  "lib/google.ts": "the Calendar OAuth redirect_uri: reception-only (VP), must match the Google Console byte for byte",
  "lib/monitoring.ts": "the health check that the worker-facing deployment URL is configured",
};

/** Source without comments (block, line), keeping string contents such as "https://". */
function code(src: string): string {
  return src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`\\])\/\/[^\n]*/g, "$1");
}

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    if (name === "node_modules" || name.startsWith(".")) continue;
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (/\.(ts|tsx|mts)$/.test(name) && !name.endsWith(".d.ts")) out.push(relative(ROOT, p));
  }
  return out;
}

const files = [
  ...walk(join(ROOT, "app")),
  ...walk(join(ROOT, "lib")),
  ...walk(join(ROOT, "components")),
  ...readdirSync(ROOT).filter((n) => /\.(ts|tsx)$/.test(n) && !n.endsWith(".d.ts")),
];
assert.ok(files.length > 100, `scanned ${files.length} files`);

const domainHits = new Set<string>();
const appUrlHits = new Set<string>();
for (const f of files) {
  const c = code(readFileSync(join(ROOT, f), "utf8"));
  if (DOMAIN.test(c)) domainHits.add(f);
  if (APP_URL_READ.test(c)) appUrlHits.add(f);
}

for (const f of domainHits) assert.ok(f in DOMAIN_ALLOWED, `${f}: an "aitamara.com" literal outside lib/site-url.ts (use siteBaseUrl(site))`);
for (const f of appUrlHits) assert.ok(f in APP_URL_ALLOWED, `${f}: a direct APP_URL read outside lib/site-url.ts (use siteAppUrl(site))`);
for (const f of Object.keys(DOMAIN_ALLOWED)) assert.ok(domainHits.has(f), `stale allow-list entry (domain): ${f}`);
for (const f of Object.keys(APP_URL_ALLOWED)) assert.ok(appUrlHits.has(f), `stale allow-list entry (APP_URL): ${f}`);
console.log(`ok: ${files.length} files, domain literals only in ${[...domainHits].join(", ")}`);
console.log(`ok: direct APP_URL reads only in the ${appUrlHits.size} allow-listed files`);

// The account e-mail builders get the site from the caller: none of them
// resolves it from the request (crons and e-mails run outside a request).
for (const f of ["lib/email.ts", "lib/order-email.ts", "lib/usage-warnings.ts", "lib/renewal-reminder.ts", "lib/owner-digest-run.ts", "lib/site-url.ts", "lib/site-email.ts"]) {
  const c = code(readFileSync(join(ROOT, f), "utf8"));
  assert.doesNotMatch(c, /currentSite|resolveSite|next\/headers/, `${f}: the site comes from the account row, never the request`);
}
// The comment stripper keeps URLs inside strings.
assert.equal(code('const a = "https://x"; // gone'), 'const a = "https://x"; ');
console.log("ok: e-mail builders take the account's site, never the request host");
console.log("ALL SITE4 LINK GUARD TESTS PASSED");
