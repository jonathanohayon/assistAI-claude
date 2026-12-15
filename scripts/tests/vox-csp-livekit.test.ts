// The vox CSP's connect-src lets the LiveKit room join through (15/12: with
// connect-src 'self' only, the browser blocked the mic test's join and every
// test failed with « Le test n'a pas pu démarrer »). lib/vox-headers.ts
// livekitConnectSources / voxPageCsp, per VP's decision (B):
//   1. a LiveKit Cloud host → 'self' + its exact wss:// and https:// origin
//      + wss://*.livekit.cloud https://*.livekit.cloud (region failover);
//   2. a non-Cloud host → 'self' + that exact host only;
//   3. LIVEKIT_URL unset / unparsable / another scheme → 'self' only (fail-closed);
//   4. in every case an UNLISTED origin is refused (a CSP host-source matcher,
//      proven on the listed ones first);
//   5. the REAL proxy.ts serves it on vox pages from the server's LIVEKIT_URL.
// Mock hosts only (example.com / a made-up project name).
// Run with: npx tsx scripts/tests/vox-csp-livekit.test.ts

import assert from "node:assert/strict";
import { AsyncLocalStorage } from "node:async_hooks";

(globalThis as { AsyncLocalStorage?: unknown }).AsyncLocalStorage ??= AsyncLocalStorage;

/** connect-src's sources from a CSP string. */
function connectSrc(csp: string): string[] {
  const d = csp.split(";").map((s) => s.trim()).find((s) => s.startsWith("connect-src "));
  assert.ok(d, `the CSP has a connect-src: ${csp}`);
  return d.split(/\s+/).slice(1);
}

/**
 * Does a CSP source list allow a request to `url`? Host-source semantics for what we emit:
 * 'self' (the page origin), scheme://host[:port], scheme://*.domain (one or more leftmost labels).
 * A ws(s) URL matches an http(s) source of the same host per CSP3, but we list both forms anyway.
 */
function allows(sources: string[], url: string, self: string): boolean {
  const u = new URL(url);
  return sources.some((s) => {
    if (s === "'self'") return new URL(self).host === u.host && (u.protocol === new URL(self).protocol || u.protocol === "wss:" || u.protocol === "ws:");
    const m = /^(wss?|https?):\/\/(\*\.)?([^/:]+)(:\d+)?$/.exec(s);
    if (!m) return false;
    const [, scheme, wild, host, port] = m;
    if (u.protocol !== `${scheme}:`) return false;
    if ((port ?? "") !== (u.port ? `:${u.port}` : "")) return false;
    return wild ? u.hostname.endsWith(`.${host}`) : u.hostname === host;
  });
}

async function main() {
  const { livekitConnectSources, voxPageCsp, VOX_PAGE_CSP } = await import("../../lib/vox-headers");
  const SELF = "https://vox.aitamara.example.com";
  const CLOUD = "wss://tamara-mock-proj.livekit.cloud";
  const OWN = "wss://livekit.example.com:7880";

  // ── 1. Cloud host ───────────────────────────────────────────────────
  {
    const src = connectSrc(voxPageCsp(CLOUD));
    assert.deepEqual(src, ["'self'", "wss://tamara-mock-proj.livekit.cloud", "https://tamara-mock-proj.livekit.cloud", "wss://*.livekit.cloud", "https://*.livekit.cloud"], "Cloud: self + exact host (wss + https) + the Cloud failover pattern");
    // Presence of the matcher: every origin the client opens is ALLOWED.
    for (const ok of [
      "wss://tamara-mock-proj.livekit.cloud/rtc?access_token=x",
      "https://tamara-mock-proj.livekit.cloud/settings/regions",
      "https://tamara-mock-proj.livekit.cloud/rtc/validate",
      "wss://tamara-mock-proj.region-a.production.livekit.cloud/rtc",
      "https://tamara-mock-proj.region-a.production.livekit.cloud/",
      `${SELF}/api/vox/live-test`,
    ]) assert.ok(allows(src, ok, SELF), `Cloud: allowed ${ok}`);
    // Unlisted origins stay REFUSED.
    for (const no of ["wss://evil.example.com/rtc", "https://api.example.com/x", "wss://livekit.cloud.example.com/", "http://tamara-mock-proj.livekit.cloud/", "ws://tamara-mock-proj.livekit.cloud/", "wss://tamara-mock-proj.livekit.run/"]) {
      assert.ok(!allows(src, no, SELF), `Cloud: refused ${no}`);
    }
  }
  console.log("ok: Cloud host → self + exact wss/https + *.livekit.cloud (failover); unlisted origins refused");

  // ── 2. Non-Cloud host: exact host only (port kept) ──────────────────
  {
    const src = connectSrc(voxPageCsp(OWN));
    assert.deepEqual(src, ["'self'", "wss://livekit.example.com:7880", "https://livekit.example.com:7880"], "non-Cloud: self + the exact host only, port kept, no wildcard");
    assert.ok(allows(src, "wss://livekit.example.com:7880/rtc", SELF), "non-Cloud: its wss allowed");
    for (const no of ["wss://livekit.example.com/rtc", "wss://other.livekit.cloud/rtc", "wss://x.livekit.example.com:7880/"]) assert.ok(!allows(src, no, SELF), `non-Cloud: refused ${no}`);
    assert.ok(!src.some((s) => s.includes("*")), "non-Cloud: no wildcard at all");
    // A path / query / credentials never reach the header.
    assert.deepEqual(livekitConnectSources("wss://u:p@livekit.example.com/a/b?c=d"), ["wss://livekit.example.com", "https://livekit.example.com"], "only the origin, never path / query / credentials");
  }
  console.log("ok: non-Cloud host → its exact origin only (port kept, no path, no wildcard)");

  // ── 3. Fail-closed ──────────────────────────────────────────────────
  for (const bad of [undefined, "", "  ", "not a url", "ftp://livekit.example.com", "javascript:alert(1)"]) {
    assert.equal(voxPageCsp(bad), VOX_PAGE_CSP, `fail-closed: ${JSON.stringify(bad)} → the 'self'-only CSP`);
    assert.deepEqual(connectSrc(voxPageCsp(bad)), ["'self'"], `fail-closed: ${JSON.stringify(bad)} → connect-src 'self'`);
  }
  // The rest of the CSP is untouched by the voice host.
  const strip = (c: string) => c.split(";").map((s) => s.trim()).filter((s) => !s.startsWith("connect-src")).join("; ");
  assert.equal(strip(voxPageCsp(CLOUD)), strip(VOX_PAGE_CSP), "only connect-src changes");
  console.log("ok: unset / unparsable / other scheme → connect-src 'self' (fail-closed); only connect-src ever changes");

  // ── 4. Presence of the refusal sensor: a source list that DID list the origin allows it ──
  assert.ok(allows(["'self'", "wss://evil.example.com"], "wss://evil.example.com/rtc", SELF), "presence: the matcher allows a listed origin (so its refusals above mean something)");
  assert.ok(!allows(["'self'"], CLOUD, SELF), "presence: today's connect-src 'self' REFUSES the LiveKit join (the 15/12 bug)");
  console.log("ok: presence: the matcher allows a listed origin, and 'self' alone refuses the LiveKit join");

  // ── 5. The REAL proxy serves it from the server's LIVEKIT_URL ───────
  process.env.SITE_HOSTS = "reception=aitamara.example.com;vox=vox.aitamara.example.com";
  const { NextRequest } = await import("next/server");
  const proxy = (await import("../../proxy")).default;
  const call = async () => {
    const res = await proxy(new NextRequest("https://vox.aitamara.example.com/fr", { headers: { host: "vox.aitamara.example.com" } }));
    return res.headers.get("content-security-policy") ?? "";
  };
  const before = process.env.LIVEKIT_URL;
  try {
    process.env.LIVEKIT_URL = CLOUD;
    assert.equal(await call(), voxPageCsp(CLOUD), "proxy: vox /fr serves the Cloud CSP from LIVEKIT_URL");
    delete process.env.LIVEKIT_URL;
    assert.equal(await call(), VOX_PAGE_CSP, "proxy: LIVEKIT_URL unset → the 'self'-only CSP");
    const reception = await proxy(new NextRequest("https://aitamara.example.com/fr", { headers: { host: "aitamara.example.com" } }));
    assert.ok(!(reception.headers.get("content-security-policy") ?? "").includes("livekit"), "proxy: reception never gets the LiveKit origin");
  } finally {
    if (before === undefined) delete process.env.LIVEKIT_URL;
    else process.env.LIVEKIT_URL = before;
  }
  console.log("ok: the real proxy serves the vox CSP from LIVEKIT_URL (Cloud) and 'self' when unset; reception unchanged");
}

void main().then(
  () => console.log("vox-csp-livekit: ok"),
  (e) => {
    console.error(e);
    process.exit(1);
  },
);
