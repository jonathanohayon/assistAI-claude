// /{fr,en,he}/admin[/**] → 307 /admin[/**] (query kept) on reception, in the
// REAL proxy.ts (it moved out of next.config, which ran before the proxy on
// every host). On the VOX site: /admin and /<locale>/admin[/**] answer ONE
// 404, never a redirect (the old pair looped: next.config /fr/admin → /admin,
// vox locale middleware /admin → /fr/admin). next.config has no redirect left.
// Mock hosts / paths only.
// Run with:  npx tsx scripts/tests/locale-admin-redirect.test.ts
import assert from "node:assert/strict";
import { AsyncLocalStorage } from "node:async_hooks";

(globalThis as { AsyncLocalStorage?: unknown }).AsyncLocalStorage ??= AsyncLocalStorage;

const HOSTS = "reception=aitamara.example.com,www.aitamara.example.com;leads=leads.aitamara.example.com;vox=vox.aitamara.example.com";
const SECRET = "admin-mock-proxy-secret";
const RELAY = { "x-tamara-site-host": "vox.aitamara.example.com", "x-tamara-site-proxy-secret": SECRET };

let passed = 0;
async function test(name: string, fn: () => void | Promise<void>) {
  await fn();
  passed++;
  console.log(`  ✓ ${name}`);
}

async function main() {
  const { NextRequest } = await import("next/server");
  const proxy = (await import("../../proxy")).default;
  const nextConfig = (await import("../../next.config")).default;
  const call = (path: string, host: string, extra: Record<string, string> = {}) =>
    proxy(new NextRequest(`http://localhost:8080${path}`, { headers: { host, "accept-language": "en", ...extra } }));
  const pathOf = (loc: string | null) => (loc ? (() => { const u = new URL(loc, "http://x"); return `${u.pathname}${u.search}`; })() : null);

  const REDIRECTED: Array<[string, string]> = [
    ["/fr/admin", "/admin"],
    ["/en/admin", "/admin"],
    ["/he/admin", "/admin"],
    ["/FR/Admin", "/admin"],
    ["/he/admin/users", "/admin/users"],
    ["/fr/admin/users/00000000-0000-4000-8000-000000000001", "/admin/users/00000000-0000-4000-8000-000000000001"],
    ["/en/admin/users/00000000-0000-4000-8000-000000000001/calendar", "/admin/users/00000000-0000-4000-8000-000000000001/calendar"],
    ["/fr/admin/finance", "/admin/finance"],
    ["/en/admin?x=1", "/admin?x=1"],
    ["/fr/admin/finance?tab=costs&range=30d", "/admin/finance?tab=costs&range=30d"],
  ];
  const NOT_REDIRECTED = [
    "/fr/administration", "/fr/admins", "/fr/admin-foo", "/fr/admin-something/x", "/he/adminx",
    "/fr/dashboard/admin", "/fr/dashboard/admin/users", "/fr/sales/admin", "/de/admin", "/admin", "/admin/users", "/fr", "/fr/dashboard",
  ];

  for (const hosts of [undefined, HOSTS]) {
    process.env.SITE_PROXY_SECRET = SECRET;
    if (hosts) process.env.SITE_HOSTS = hosts;
    else delete process.env.SITE_HOSTS;
    const label = hosts ? "SITE_HOSTS set, reception" : "SITE_HOSTS unset";
    for (const [from, to] of REDIRECTED) {
      await test(`${label}: ${from} → 307 ${to}`, async () => {
        const res = await call(from, "aitamara.example.com");
        assert.equal(res.status, 307);
        assert.equal(pathOf(res.headers.get("location")), to);
      });
    }
    // The EXACT Location: the PUBLIC origin, never the internal origin the
    // request carries behind Railway's edge (http://localhost:8080 here). On
    // main 3cebb44 it was "https://localhost/admin" (measured in prod by VP).
    // The edge sends x-forwarded-proto: https (and the Host / x-forwarded-host
    // of the public host).
    for (const host of ["aitamara.example.com", "www.aitamara.example.com"]) {
      for (const fwd of [{}, { "x-forwarded-host": host }] as Record<string, string>[]) {
        for (const [from, to] of REDIRECTED) {
          const expected = `https://${hosts ? "aitamara.example.com" : host}${to}`;
          await test(`${label}: ${host}${from}${"x-forwarded-host" in fwd ? " (x-forwarded-host)" : ""} → Location exactly ${expected}`, async () => {
            const res = await call(from, host, { "x-forwarded-proto": "https", ...fwd });
            assert.equal(res.status, 307);
            assert.equal(res.headers.get("location"), expected);
          });
        }
      }
    }
    for (const path of NOT_REDIRECTED) {
      await test(`${label}: ${path} → not sent to /admin`, async () => {
        const res = await call(path, "aitamara.example.com");
        const to = pathOf(res.headers.get("location"));
        assert.ok(!to || !to.startsWith("/admin"), `${path}: ${to}`);
      });
    }
  }

  // ── Vox: one 404, no redirect, no loop ─────────────────────────────────
  process.env.SITE_HOSTS = HOSTS;
  for (const path of ["/admin", "/admin/users", "/fr/admin", "/en/admin", "/he/admin", "/fr/admin/users?x=1", "/EN/ADMIN"]) {
    for (const [label, host, extra] of [["vox", "vox.aitamara.example.com", {}], ["relayed vox", "aitamara.example.com", RELAY]] as const) {
      await test(`${label}: ${path} → one 404, no Location`, async () => {
        const res = await call(path, host, extra);
        assert.equal(res.status, 404);
        assert.equal(res.headers.get("location"), null);
      });
    }
  }
  await test("vox: /fr/admin-foo is a vox page path (no admin 404 rule)", async () => {
    const res = await call("/fr/admin-foo", "vox.aitamara.example.com");
    assert.notEqual(res.headers.get("location"), "/admin");
  });

  await test("next.config has no redirect left (none can fire before the proxy on vox)", async () => {
    assert.equal(nextConfig.redirects, undefined);
  });

  console.log(`\n${passed} passed`);
}

main().then(() => process.exit(0), (e) => {
  console.error(e);
  process.exit(1);
});
