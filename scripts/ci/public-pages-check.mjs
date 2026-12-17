// CI port of the gate's public-pages-check.mjs (the PM's tenant bundle
// check runs it from outside the repo; logic unchanged). Public pages (no
// sign-in): same scan as scripts/check-tenant-bundle.mjs, on the pages a
// visitor or a signing-up tenant sees.
//
//   node scripts/ci/public-pages-check.mjs <worktree> <baseUrl>
//
// Uses the worktree's own matcher (scripts/tenant-bundle-match.mjs `hits`).
// A page that isn't 200 (redirect, 404) is reported and skipped.
import { pathToFileURL } from "node:url";
import { join } from "node:path";

const [wt, base] = process.argv.slice(2);
if (!wt || !base) {
  console.error("usage: scripts/ci/public-pages-check.mjs <worktree> <baseUrl>");
  process.exit(2);
}
const matcher = await import(pathToFileURL(join(wt, "scripts/tenant-bundle-match.mjs")).href);
// The values that worktree's build generated (its id, its static file paths), excluded by exact string
// (an older matcher without readBuildValues: nothing excluded, the scan as strict as before).
const BV = matcher.readBuildValues ? matcher.readBuildValues(join(wt, ".next")) : null;
const BUILD_VALUES = BV ? matcher.buildValueList(BV) : [];
console.log(`build values excluded: BUILD_ID ${BV?.buildId ?? "(none: nothing excluded)"} + ${BV?.hashes?.length ?? 0} generated file-name hashes`);
const hits = (t) => matcher.hits(t, { buildValues: BUILD_VALUES });

import { existsSync } from "node:fs";
// The worktree's own list when it has one (scripts/public-paths.mjs), else the old fixed list.
const LIST = join(wt, "scripts/public-paths.mjs");
const PUBLIC_PATHS = existsSync(LIST)
  ? (await import(pathToFileURL(LIST).href)).PUBLIC_PATHS
  : ["", "/login", "/signup", "/verify-email", "/forgot-password", "/sales", "/connect"];
const PAGES = ["fr", "en", "he"].flatMap((l) => PUBLIC_PATHS.map((p) => `/${l}${p}`));

const chunkPaths = (text) => new Set([...text.matchAll(/\/_next\/static\/[A-Za-z0-9_\-./~]+?\.js/g)].map((m) => m[0]));
const cache = new Map();
const get = (p) => fetch(new URL(p, base), { redirect: "manual" });
async function chunk(p) {
  if (!cache.has(p)) cache.set(p, await (await get(p)).text());
  return cache.get(p);
}
const show = (label, h) => {
  for (const [word, ctx] of h) console.log(`  ✗ ${label}: "${word}" e.g. …${ctx[0]}…`);
};

let failed = false;
let scanned = 0;
let bytes = 0;
let canary = null; // presence control (09/12): the matcher must see a planted word in REAL fetched bytes
for (const page of PAGES) {
  const res = await get(page);
  if (res.status !== 200) {
    console.log(`${page}: HTTP ${res.status} (skipped)`);
    continue;
  }
  scanned++;
  const html = await res.text();
  bytes += html.length;
  if (canary === null) canary = hits(html + "<p>canary OpenAI gpt-realtime-2</p>").size > 0 ? page : false;
  const loaded = chunkPaths(html);
  const h = hits(html);
  show(`${page} HTML`, h);
  if (h.size) failed = true;
  for (const p of loaded) {
    const hc = hits(await chunk(p));
    show(`${page} ${p}`, hc);
    if (hc.size) failed = true;
  }
}
console.log(`canary public: ${canary ? `SEEN (planted word found in ${canary}, ${bytes} bytes of HTML scanned)` : "MISSED"}`);
if (!canary || scanned === 0 || bytes === 0) {
  console.log("FAIL: the public check scanned nothing or its matcher did not see a planted word");
  process.exit(1);
}
console.log(
  failed
    ? "FAIL: supplier or tool names reach a public page"
    : `PASS: 0 matches in ${scanned} public pages and their loaded chunks`,
);
process.exit(failed ? 1 : 0);
