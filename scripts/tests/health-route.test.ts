// GET /api/health: the Railway healthcheck route.
//
// Run with: npx tsx scripts/tests/health-route.test.ts
//
// Pins: 200 + { ok: true } + no-store, with no request context at all (no
// cookie, no session, no locale prefix); the route imports nothing but
// next/server (no DB, no auth, no secrets); the proxy never runs on it (so
// no locale redirect, no auth gate).

import { AsyncLocalStorage } from "node:async_hooks";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

(globalThis as { AsyncLocalStorage?: unknown }).AsyncLocalStorage ??= AsyncLocalStorage;

const ROOT = join(__dirname, "..", "..");
const SRC = readFileSync(join(ROOT, "app/api/health/route.ts"), "utf8");

async function main() {
  // 1. The handler answers 200 with no request (unauthenticated, no locale).
  const { GET, dynamic } = await import("../../app/api/health/route");
  const res = GET();
  assert.equal(res.status, 200, "health answers 200");
  assert.equal(res.headers.get("cache-control"), "no-store", "never cached");
  assert.deepEqual(await res.json(), { ok: true });
  assert.equal(dynamic, "force-dynamic", "never prerendered at build time");
  console.log("ok: 200 { ok: true }, no-store, force-dynamic");

  // 2. Imports: next/server ONLY (no DB layer, no auth, no settings / env).
  const imports = [...SRC.matchAll(/^\s*import\s[^;]*?from\s+["']([^"']+)["']/gm)].map((m) => m[1]);
  assert.deepEqual(imports, ["next/server"], `health imports only next/server, got ${JSON.stringify(imports)}`);
  assert.doesNotMatch(SRC, /require\(|import\(/, "no dynamic import / require");
  assert.doesNotMatch(SRC, /process\.env/, "reads no environment variable");
  console.log("ok: imports next/server only (no DB, no auth, no env)");

  // 3. The proxy (locale + security headers) never intercepts it.
  const { unstable_doesMiddlewareMatch } = await import("next/experimental/testing/server");
  const { config } = await import("../../proxy");
  for (const url of ["/api/health", "/api/health?x=1"]) {
    assert.equal(unstable_doesMiddlewareMatch({ config, url }), false, `proxy must not run on ${url}`);
  }
  console.log("ok: the proxy never runs on /api/health");

  console.log("\nALL HEALTH ROUTE TESTS PASSED");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
