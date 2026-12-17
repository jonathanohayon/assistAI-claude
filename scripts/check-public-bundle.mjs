// Public pages (no sign-in): the scan scripts/check-tenant-bundle.mjs runs on
// /dashboard*, run on the pages any visitor or signing-up tenant loads. They
// must carry no supplier name, model id, tool name or instruction text
// (scripts/tenant-bundle-match.mjs), e.g. the landing demo (VoiceAgent) gets
// its session fully set server-side (lib/demo-session.ts).
//
//   node scripts/check-public-bundle.mjs <baseUrl>
//
// Run against a production build (next build && next start). A page that
// isn't 200 (redirect, 404) is reported and skipped. Exit 1 on any match.
// Same pages as the gate-tools public-pages-check.mjs it was copied from.
// Each page's server payload is read too (issue #666): inline (hits() decodes
// the self.__next_f.push strings) and fetched once with `RSC: 1`, like a
// client navigation (check-tenant-bundle.mjs fetchRsc).
import { buildValueList, hits as rawHits, readBuildValues, rscHits as rawRscHits } from "./tenant-bundle-match.mjs";
// The values the build itself generated (its id, its static file paths), excluded by exact string.
const BV = readBuildValues();
const BUILD_VALUES = buildValueList(BV);
console.log(`build values excluded: BUILD_ID ${BV.buildId ?? "(none: nothing excluded)"} + ${BV.hashes.length} generated file-name hashes`);
const hits = (t) => rawHits(t, { buildValues: BUILD_VALUES });
const rscHits = (t) => rawRscHits(t, { buildValues: BUILD_VALUES });
import { createClient, fetchRsc, realCanaryLine, runRealRscCanary } from "./check-tenant-bundle.mjs";
import { PUBLIC_PATHS } from "./public-paths.mjs";

const [base] = process.argv.slice(2);
if (!base) {
  console.error("usage: node scripts/check-public-bundle.mjs <baseUrl>");
  process.exit(2);
}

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

const rscClient = createClient(base);
// The presence control on the real app first (check-tenant-bundle.mjs runRealRscCanary).
const rc = await runRealRscCanary(createClient(base));
console.log(realCanaryLine(rc));
if (!rc.seen) {
  console.log("FAIL: the RSC canary was not seen on the real app");
  process.exit(1);
}
let failed = false;
let scanned = 0;
let payloads = 0;
for (const page of PAGES) {
  const res = await get(page);
  if (res.status !== 200) {
    console.log(`${page}: HTTP ${res.status} (skipped)`);
    continue;
  }
  scanned++;
  const html = await res.text();
  const loaded = chunkPaths(html);
  const h = hits(html);
  show(`${page} HTML`, h);
  if (h.size) failed = true;
  const rsc = await fetchRsc(rscClient, page);
  if (rsc.status !== 200 || !rsc.type.includes("text/x-component")) {
    console.log(`  ✗ ${page} RSC: HTTP ${rsc.status} ${rsc.type || "(no type)"}${rsc.location ? ` → ${rsc.location}` : ""}, not an RSC payload`);
    failed = true;
  } else {
    payloads++;
    const hr = rscHits(rsc.text);
    show(`${page} RSC`, hr);
    if (hr.size) failed = true;
  }
  for (const p of loaded) {
    const hc = hits(await chunk(p));
    show(`${page} ${p}`, hc);
    if (hc.size) failed = true;
  }
}
console.log(`RSC payloads scanned: ${payloads} of ${scanned} pages`);
if (scanned === 0 || payloads === 0) {
  console.log(scanned === 0 ? "FAIL: no public page answered 200" : "FAIL: no RSC payload scanned");
  process.exit(1);
}
console.log(
  failed
    ? "FAIL: supplier, model, tool or instruction text reaches a public page (RSC canary SEEN)"
    : `PASS: 0 matches in ${scanned} public pages, ${payloads} RSC payloads and their loaded chunks (RSC canary SEEN)`,
);
process.exit(failed ? 1 : 0);
