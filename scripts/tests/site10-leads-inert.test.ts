// SITE10 lands INERT, through the REAL proxy.ts (next/experimental/testing/server):
//   1. with leads ABSENT from SITES_LIVE (unset, "vox", garbage), every
//      reception / vox response (500 requests: hosts, the relay, paths, env
//      combinations) is BYTE-IDENTICAL to origin/main's proxy before SITE10
//      (fixtures/site10-proxy-main.json: status + sha256 of every header,
//      recorded from main with scripts/tests/lib/site10-proxy-probe.ts);
//   2. no leads page is reachable: every path of the leads host answers 404
//      (landing, sign-up, sign-in, dashboard, onboarding, reset, files),
//      nothing forwarded downstream, whatever the SITES_LIVE value without
//      leads; reception's /sales stays on reception (no move to leads);
//   3. the other way: SITES_LIVE=leads opens it (the leads host is served
//      with x-tamara-site: leads; reception /sales moves to leads), and the
//      reception / vox responses outside /sales are still identical.
// Mock hosts only (example.com).
// Run with:  npx tsx scripts/tests/site10-leads-inert.test.ts

import assert from "node:assert/strict";
import { AsyncLocalStorage } from "node:async_hooks";
import { readFileSync } from "node:fs";

import type { Fingerprint } from "./lib/site10-proxy-probe";

(globalThis as { AsyncLocalStorage?: unknown }).AsyncLocalStorage ??= AsyncLocalStorage;

const FIXTURE = new URL("./fixtures/site10-proxy-main.json", import.meta.url);
const LEADS = "leads.aitamara.example.com";

async function main() {
  const { NextRequest } = await import("next/server");
  const { getRedirectUrl } = await import("next/experimental/testing/server");
  const { probe, PROBE_HOSTS, PROBE_SECRET } = await import("./lib/site10-proxy-probe");
  const proxy = (await import("../../proxy")).default;

  // ── 1. Reception + vox byte-identical to main ─────────────────────────
  const main: Fingerprint[] = JSON.parse(readFileSync(FIXTURE, "utf8"));
  const now = await probe(proxy);
  assert.equal(now.length, main.length, "the same requests");
  assert.ok(now.length >= 500, "the probe covers the whole matrix");
  // The one intended change since the fixture: Auth.js's /login on the VOX
  // site (vox Host or a vox relay) now sends to vox's /<locale>/connexion
  // (scripts/tests/vox-auth-pages.test.ts). Every other response is unchanged.
  const VOX_LOGIN = /(?:^|} )(?:vox\.aitamara\.example\.com|\S+ \(relay\)) (?:\/(?:fr|he|en))?\/login$/;
  let voxLogin = 0;
  for (let i = 0; i < now.length; i++) {
    if (VOX_LOGIN.test(main[i].key) && JSON.stringify(now[i]) !== JSON.stringify(main[i])) {
      voxLogin++;
      continue;
    }
    assert.deepEqual(now[i], main[i], `byte-identical to main: ${main[i].key}`);
  }
  assert.ok(voxLogin > 0, "the vox /login responses did change (the sign-in page redirect)");
  console.log(`ok: 1. ${now.length} reception / vox responses byte-identical to origin/main (leads absent from SITES_LIVE)`);

  // ── 2. No leads page while leads is not live ─────────────────────────
  const call = (path: string, host: string, extra: Record<string, string> = {}) =>
    proxy(new NextRequest(`http://localhost:8080${path}`, { headers: { host, "accept-language": "fr", ...extra } }));
  const set = (live: string | undefined) => {
    process.env.SITE_HOSTS = PROBE_HOSTS;
    process.env.SITE_PROXY_SECRET = PROBE_SECRET;
    if (live === undefined) delete process.env.SITES_LIVE;
    else process.env.SITES_LIVE = live;
  };
  const LEADS_PATHS = ["/", "/fr", "/he", "/en", "/fr/signup", "/signup", "/en/signup?door=sales", "/login", "/fr/login", "/dashboard", "/dashboard/sales", "/fr/dashboard/sales", "/onboarding", "/fr/onboarding", "/fr/pricing", "/fr/forgot-password", "/verify-email", "/icon.svg", "/robots.txt", "/admin"];
  for (const live of [undefined, "", "vox", "reception", "vox,reception", "bogus,leadsx", "lead"]) {
    set(live);
    for (const path of LEADS_PATHS) {
      for (const method of ["GET", "POST"]) {
        const res = await proxy(new NextRequest(`http://localhost:8080${path}`, { method, headers: { host: LEADS, "accept-language": "fr" } }));
        assert.equal(res.status, 404, `SITES_LIVE=${String(live)}: ${method} leads ${path} → 404`);
        assert.equal(res.headers.get("location"), null, `leads ${path}: no redirect`);
        assert.equal(res.headers.get("x-middleware-request-x-tamara-site"), null, `leads ${path}: nothing forwarded`);
        assert.equal(res.headers.get("x-middleware-rewrite"), null, `leads ${path}: no rewrite`);
      }
    }
    // The port / case of the Host do not matter.
    assert.equal((await call("/fr", "LEADS.aitamara.example.com:8080")).status, 404);
    // Reception's /sales is not moved to a closed leads site.
    for (const path of ["/fr/sales", "/sales", "/he/sales/demo"]) {
      const res = await call(path, "aitamara.example.com");
      assert.notEqual(res.status, 308, `SITES_LIVE=${String(live)}: reception ${path} stays`);
      assert.ok(!(res.headers.get("location") ?? "").includes(LEADS), `reception ${path}: never sent to leads`);
    }
  }
  console.log("ok: 2. leads not in SITES_LIVE: every leads page 404 (GET + POST), nothing forwarded; reception /sales stays");

  // ── 3. The other way: SITES_LIVE=leads opens it ──────────────────────
  for (const live of ["leads", " Leads ", "vox,leads"]) {
    set(live);
    const res = await call("/fr", LEADS);
    assert.notEqual(res.status, 404, `SITES_LIVE=${live}: the leads host is served`);
    assert.equal(res.headers.get("x-middleware-request-x-tamara-site"), "leads", "downstream site = leads");
    const moved = await call("/fr/sales", "aitamara.example.com");
    assert.equal(moved.status, 308);
    assert.equal(getRedirectUrl(moved), `https://${LEADS}/fr`, "reception /sales → leads once live");
  }
  // Outside /sales, reception and vox are the same with leads live: only
  // the /sales move differs from the main fixture.
  // Every env of the matrix with "leads" ADDED to its SITES_LIVE (vox stays as it was).
  const live = await probe(proxy, (env) => ({ ...env, SITES_LIVE: [env.SITES_LIVE, "leads"].filter(Boolean).join(",") }));
  const diff = live.filter((f, i) => JSON.stringify(f) !== JSON.stringify(main[i]) && !VOX_LOGIN.test(f.key)).map((f) => f.key);
  for (const k of diff) assert.match(k, / (?:\/(?:fr|he|en))?\/sales(?:\/|\?|$)/, `with leads live, only reception's /sales responses change: ${k}`);
  assert.ok(diff.length > 0, "the leads-live pass did move reception's /sales");
  console.log(`ok: 3. SITES_LIVE=leads serves the leads host and moves reception /sales; ${diff.length} /sales responses differ, nothing else`);

  console.log("ALL SITE10 INERT TESTS PASSED");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
