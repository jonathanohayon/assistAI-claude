// A vox server-action redirect: after the action, Next fetches the target
// page ITSELF at its private origin (http://localhost:<port>) with the
// action request's headers (createRedirectRenderResult). That internal fetch
// must resolve to VOX (the sealed stamp the proxy forwarded), never to
// reception because its Host is localhost: the REAL proxy.ts rewrites it to
// the vox tree, with no reception `Link` header. An outside request cannot
// claim a site by imitating the stamp. The stamp key is HKDF(AUTH_SECRET):
// a stamp sealed in one process validates in another with the same secret;
// another secret, or none, resolves exactly as without a stamp (relay pair,
// then Host). Mock hosts and secrets only.
// Run with: npx tsx scripts/tests/vox-action-redirect-site.test.ts
import assert from "node:assert/strict";
import { AsyncLocalStorage } from "node:async_hooks";
import { execFileSync } from "node:child_process";

(globalThis as { AsyncLocalStorage?: unknown }).AsyncLocalStorage ??= AsyncLocalStorage;

// reception=localhost: the crawl's per-host setup, where the private origin IS reception's host.
const HOSTS = "reception=localhost,aitamara.example.com;vox=vox.localhost,vox.aitamara.example.com";
const SECRET = "action-mock-proxy-secret";
const STAMP = "x-tamara-internal-site";
const AUTH_A = "stamp-mock-auth-secret-a";
const AUTH_B = "stamp-mock-auth-secret-b";
const RELAY = { "x-tamara-site-host": "vox.aitamara.example.com", "x-tamara-site-proxy-secret": SECRET };
const CHILD = new URL("./lib/stamp-resolve-child.ts", import.meta.url).pathname;

/** resolveSite in a FRESH process (its own module instance and key cache). */
function resolveInChild(headers: Record<string, string>, authSecret: string | undefined): string {
  const env: Record<string, string> = { PATH: process.env.PATH ?? "", HOME: process.env.HOME ?? "", SITE_HOSTS: HOSTS, SITE_PROXY_SECRET: SECRET };
  if (authSecret) env.AUTH_SECRET = authSecret;
  return execFileSync("npx", ["tsx", CHILD, JSON.stringify(headers)], { env: env as NodeJS.ProcessEnv, encoding: "utf8" }).trim();
}

async function main() {
  process.env.SITE_HOSTS = HOSTS;
  process.env.SITE_PROXY_SECRET = SECRET;
  process.env.SITES_LIVE = "vox";
  process.env.AUTH_SECRET = AUTH_A;
  const { NextRequest } = await import("next/server");
  const { getRewrittenUrl, isRewrite } = await import("next/experimental/testing/server");
  const proxy = (await import("../../proxy")).default;
  const { resolveSite, stampInternalSite } = await import("../../lib/site-resolve");

  const call = (path: string, headers: Record<string, string>, method = "GET") =>
    proxy(new NextRequest(`http://localhost:3970${path}`, { method, headers: { "accept-language": "en", ...headers } }));
  /** The request headers the proxy forwarded downstream (what the page / action sees). */
  const downstream = (res: Response): Record<string, string> => {
    const out: Record<string, string> = {};
    for (const name of (res.headers.get("x-middleware-override-headers") ?? "").split(",").filter(Boolean)) {
      const v = res.headers.get(`x-middleware-request-${name}`);
      if (v != null) out[name] = v;
    }
    return out;
  };
  const rewriteOf = (res: Response) => {
    const r = res as import("next/server").NextResponse;
    return isRewrite(r) ? new URL(getRewrittenUrl(r) as string).pathname : null;
  };

  for (const [label, first] of [
    ["vox host", { host: "vox.localhost:3970" }],
    ["vox relay", { host: "aitamara.example.com", "x-tamara-site-host": "vox.aitamara.example.com", "x-tamara-site-proxy-secret": SECRET }],
  ] as const) {
    // 1. The action POST on vox (the sign-in form on /fr/connexion).
    const action = await call("/fr/connexion", { ...first, "next-action": "abc" }, "POST");
    assert.equal(rewriteOf(action), "/vox-site/fr/connexion", `${label}: the action runs in the vox tree`);
    const fwd = downstream(action);
    assert.equal(fwd["x-tamara-site"], "vox");
    assert.ok(fwd[STAMP], `${label}: the site is stamped on the forwarded headers`);

    // 2. Next's internal fetch of the redirect target: Host = the private
    //    origin (localhost = reception here), the action's headers forwarded
    //    (getForwardedHeaders), minus next-action. No relay pair on a direct
    //    vox request; the relayed one keeps it.
    const internal: Record<string, string> = { ...fwd, host: "localhost:3970", rsc: "1" };
    delete internal["next-action"];
    const res = await call("/fr/compte/agents", internal);
    assert.equal(rewriteOf(res), "/vox-site/fr/compte/agents", `${label}: the internal fetch renders the VOX page`);
    assert.equal(downstream(res)["x-tamara-site"], "vox", `${label}: resolved as vox, not reception`);
    assert.equal(res.headers.get("link"), null, `${label}: no reception hreflang Link`);
    assert.equal(res.headers.get("location"), null, `${label}: no redirect`);
    console.log(`ok: ${label}: action → internal fetch → vox payload, no Link`);

    // The sign-out target (/fr/connexion) likewise.
    const out = await call("/fr/connexion", internal);
    assert.equal(rewriteOf(out), "/vox-site/fr/connexion");
    assert.equal(out.headers.get("link"), null);
  }

  // 3. No client-spoofable bypass.
  const voxStamp = downstream(await call("/fr", { host: "vox.localhost:3970" }))[STAMP];
  const [h, mac] = voxStamp.split("~");
  for (const forged of [
    `${h}~${"A".repeat(mac.length)}`, // a wrong seal
    `vox.aitamara.example.com~${mac}`, // the seal of another host
    `${h}`, // no seal
    `${h}~${mac}~x`, // malformed
    "",
  ]) {
    const res = await call("/fr/compte/agents", { host: "localhost:3970", [STAMP]: forged });
    assert.equal(downstream(res)["x-tamara-site"], "reception", `forged stamp ${JSON.stringify(forged)}: reception`);
    assert.notEqual(rewriteOf(res), "/vox-site/fr/compte/agents");
    assert.equal(resolveSite(new Headers({ host: "localhost", [STAMP]: forged })).site, "reception");
  }
  // A stamp is never trusted from a client: the proxy drops it and restamps the resolved host.
  const restamped = downstream(await call("/fr", { host: "localhost:3970", [STAMP]: "evil~x" }))[STAMP];
  assert.ok(restamped.startsWith("localhost~"), "the incoming stamp is replaced by the resolved host's");
  // A vox Link from next-intl's own redirect (/ → /fr) is dropped too.
  const root = await call("/", { host: "vox.localhost:3970" });
  assert.equal(root.headers.get("link"), null, "vox redirect: no Link");
  // Reception keeps its Link (hreflang) exactly as before.
  const rec = await call("/fr", { host: "localhost:3970" });
  assert.ok(rec.headers.get("link"), "reception keeps next-intl's Link");
  console.log("ok: forged / malformed stamps resolve as reception; vox never carries a Link; reception keeps it");

  // 4. The key is HKDF(AUTH_SECRET): it validates across processes.
  const envA = { SITE_HOSTS: HOSTS, SITE_PROXY_SECRET: SECRET, AUTH_SECRET: AUTH_A };
  const envB = { ...envA, AUTH_SECRET: AUTH_B };
  const envNone = { SITE_HOSTS: HOSTS, SITE_PROXY_SECRET: SECRET };
  const voxResolved = resolveSite(new Headers({ host: "vox.localhost" }), envA);
  const sealedA = new Headers();
  stampInternalSite(sealedA, voxResolved, envA);
  const stampA = sealedA.get(STAMP) as string;
  assert.ok(stampA.startsWith("vox.localhost~"), "stamped with AUTH_SECRET set");
  const internalA = { host: "localhost:3970", [STAMP]: stampA };
  assert.equal(resolveInChild(internalA, AUTH_A), "vox", "another process, same AUTH_SECRET: the stamp validates (vox)");
  assert.equal(resolveInChild(internalA, AUTH_B), "reception", "another process, another AUTH_SECRET: as without a stamp");
  assert.equal(resolveInChild(internalA, undefined), "reception", "another process, AUTH_SECRET unset: stamps ignored");
  assert.equal(resolveSite(new Headers(internalA), envB).site, "reception", "another AUTH_SECRET: as before");
  assert.equal(resolveSite(new Headers(internalA), envNone).site, "reception", "AUTH_SECRET unset: stamps ignored");
  const none = new Headers({ [STAMP]: "incoming~x" });
  stampInternalSite(none, voxResolved, envNone);
  assert.equal(none.get(STAMP), null, "AUTH_SECRET unset: no stamp, and the incoming one is dropped");
  console.log("ok: the stamp key is HKDF(AUTH_SECRET): cross-process valid; other / no secret → as before");

  // 5. A stamp sealed with ANOTHER key on a VOX request resolves exactly as
  //    with no stamp (the relay pair / the Host): still vox, never reception.
  const sealedB = new Headers();
  stampInternalSite(sealedB, resolveSite(new Headers({ host: "localhost" }), envB), envB);
  const foreign = [sealedB.get(STAMP) as string, `localhost~${stampA.split("~")[1]}`, `vox.localhost~${"A".repeat(43)}`];
  for (const forged of foreign) {
    for (const [label, base] of [
      ["vox Host", { host: "vox.localhost" }],
      ["valid relay pair", { host: "aitamara.example.com", ...RELAY }],
    ] as const) {
      const h = { ...base, [STAMP]: forged };
      assert.equal(resolveSite(new Headers(h), envA).site, "vox", `${label} + foreign stamp: vox (as without it)`);
      assert.deepEqual(resolveSite(new Headers(h), envA), resolveSite(new Headers(base), envA), `${label}: identical to no stamp`);
      const res = await call("/fr/compte/agents", h);
      assert.equal(rewriteOf(res), "/vox-site/fr/compte/agents", `${label} + foreign stamp: the vox page`);
      assert.equal(downstream(res)["x-tamara-site"], "vox");
      assert.equal(res.headers.get("link"), null, `${label} + foreign stamp: no reception Link`);
    }
  }
  console.log("ok: a foreign-key stamp on a vox request (Host or relay) resolves as vox, never reception");
  console.log("ALL VOX ACTION REDIRECT SITE TESTS PASSED");
}

main().then(() => process.exit(0), (e) => {
  console.error(e);
  process.exit(1);
});
