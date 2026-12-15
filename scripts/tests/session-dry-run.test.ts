// POST /api/session?dry=1 (#711, lib/session-dry-run.ts): the smoke's probe
// never mints a key nor calls a provider, uses its own limiter bucket and
// answers exactly { ok, model }.
//
// The sensor is THE MINT: the global fetch is a spy, and a call to the
// provider's client_secrets URL is a mint. The route runs for real under a
// test tsconfig that maps "@/auth" (anonymous), "@/lib/db" (fake, no
// Postgres) and "@/lib/rate-limit-db" (recording stub, allows) to test
// stand-ins, with a mock provider key: so a request that reaches the real
// path DOES reach the mint. Presence first: a normal request mints once;
// then no ?dry request ever does. No database, no network, no real key.
// Run with:  npx tsx scripts/tests/session-dry-run.test.ts
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");

if (process.env.SESSION_DRY_HARNESS_CHILD !== "1") {
  // ── Parent: write the stub tsconfig, re-run this file under it, clean up ──
  mkdirSync(path.join(ROOT, ".tmp"), { recursive: true });
  const tsconfig = path.join(ROOT, ".tmp", `tsconfig.session-dry-run-${process.pid}.json`);
  const tmp = `${tsconfig}.tmp`;
  writeFileSync(
    tmp,
    JSON.stringify({
      extends: "../tsconfig.json",
      compilerOptions: {
        paths: {
          "@/auth": ["../scripts/tests/helpers/auth-session-stub.ts"],
          "@/lib/db": ["../scripts/tests/helpers/fake-db.ts"],
          "@/lib/rate-limit-db": ["../scripts/tests/helpers/rate-limit-db-stub.ts"],
          "@/*": ["../*"],
        },
      },
    }),
  );
  renameSync(tmp, tsconfig);
  const cleanup = () => rmSync(tsconfig, { force: true });
  process.on("exit", cleanup);
  for (const sig of ["SIGINT", "SIGTERM"] as const) process.on(sig, () => (cleanup(), process.exit(130)));
  const r = spawnSync(process.execPath, [path.join(ROOT, "node_modules/tsx/dist/cli.mjs"), fileURLToPath(import.meta.url)], {
    cwd: ROOT,
    stdio: "inherit",
    // Clean env: no DATABASE_URL, no real key; a mock provider key so the real path can mint (into the spy).
    env: {
      PATH: process.env.PATH ?? "",
      HOME: process.env.HOME ?? "",
      ...(process.env.TZ ? { TZ: process.env.TZ } : {}),
      SESSION_DRY_HARNESS_CHILD: "1",
      TSX_TSCONFIG_PATH: tsconfig,
      NODE_ENV: "test",
      OPENAI_API_KEY: "mock-provider-key-not-real",
    },
  });
  cleanup();
  process.exit(r.status ?? 1);
}

// ── Child ────────────────────────────────────────────────────────────────

type SpyCall = { url: string; method: string };
const fetchCalls: SpyCall[] = [];
const MINT = /\/realtime\/client_secrets$/;
const mints = () => fetchCalls.filter((c) => MINT.test(c.url));

// The provider spy: a mint answers a mock client secret, anything else a 404.
globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = input instanceof Request ? input.url : String(input);
  fetchCalls.push({ url, method: init?.method ?? "GET" });
  if (MINT.test(url)) {
    return new Response(JSON.stringify({ value: "ek_mock_minted", expires_at: 1900000000 }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  }
  return new Response("{}", { status: 404 });
}) as typeof fetch;

async function child() {
  const { NextRequest } = await import("next/server");
  const { DEMO_SESSION_BUCKET } = await import("../../lib/demo-session");
  const dry = await import("../../lib/session-dry-run");
  const { setTestSession } = await import("./helpers/auth-session-stub");
  const limiter = await import("./helpers/rate-limit-db-stub");
  const route = await import("../../app/api/session/route");
  setTestSession(null);

  type Init = ConstructorParameters<typeof NextRequest>[1] & object;
  const post = (q: string, init: Init = { method: "POST", body: "{}" }) =>
    route.POST(new NextRequest(`https://example.test/api/session${q}`, { headers: { "x-forwarded-for": "203.0.113.7" }, ...init }));

  // ── PRESENCE: a normal request reaches the mint, so the sensor sees one. ──
  {
    const res = await post("");
    assert.equal(mints().length, 1, "presence: a normal request must mint once (the sensor sees a mint)");
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.value, "ek_mock_minted");
    assert.deepEqual(limiter.rateLimitCalls().map((c) => c.bucket), [DEMO_SESSION_BUCKET]);
  }

  // ── Every ?dry request: the mint is never reached. ──
  fetchCalls.length = 0;
  limiter.rateLimitCalls().length = 0;
  const reqs: [string, Init][] = [
    ["?dry=1", { method: "POST" }],
    ["?dry=1", { method: "POST", body: "{}" }],
    ["?dry=1", { method: "POST", body: JSON.stringify({ demo: false, model: "gpt-realtime", instructions: "x" }) }],
    ["?dry=1", { method: "POST", body: JSON.stringify({ demo: true, primaryLanguage: "he" }) }],
    ["?dry=1", { method: "POST", body: "not json" }],
    ["?dry=0", { method: "POST", body: "{}" }],
    ["?dry=1&dry=0", { method: "POST", body: "{}" }],
    ["?dry", { method: "POST", headers: { cookie: "authjs.session-token=mock", "x-internal-secret": "mock" } }],
  ];
  for (const [q, init] of reqs) {
    const res = await post(q, init);
    // The sensor first: a mint here is the failure, whatever the answer says.
    assert.equal(mints().length, 0, `MINT REACHED: the provider spy was called on ${q} ${String(init.body)}`);
    assert.equal(res.status, 200, q);
    const body = await res.json();
    assert.deepEqual(Object.keys(body).sort(), ["model", "ok"], q);
    assert.equal(body.ok, true);
    assert.equal(typeof body.model, "string");
    assert.ok(body.model.length > 0);
  }
  assert.deepEqual(fetchCalls.filter((c) => MINT.test(c.url)), [], "no dry request reached the provider");
  // Each dry request took its own bucket, never the real demo bucket.
  const buckets: string[] = limiter.rateLimitCalls().map((c) => c.bucket);
  assert.equal(buckets.length, reqs.length);
  assert.ok(buckets.every((b) => b === "demo_session_dry"), `dry buckets: ${buckets.join(",")}`);
  assert.ok(!(buckets as string[]).includes(DEMO_SESSION_BUCKET), "a dry request took the real demo bucket");
  assert.equal("GET" in route, false, "only POST is served: any other method is a 405");

  // ── Dry limit reached: 429, no model, still no mint. ──
  limiter.setRateLimitAnswer({ ok: false, scope: "account", retryAfterSec: 42 });
  {
    const res = await post("?dry=1");
    assert.equal(mints().length, 0, "MINT REACHED on a refused dry request");
    assert.equal(res.status, 429);
    assert.equal(res.headers.get("Retry-After"), "42");
    assert.deepEqual(await res.json(), { ok: false, error: "rate_limited" });
  }
  limiter.setRateLimitAnswer({ ok: true });

  // ── The handler alone, with injected deps. ──
  for (const q of ["?dry=1", "?dry=0", "?dry", "?x=1&dry=true"]) {
    assert.equal(dry.isSessionDryRun(`https://example.test/api/session${q}`), true, q);
  }
  for (const q of ["", "?demo=1", "?dryrun=1"]) {
    assert.equal(dry.isSessionDryRun(`https://example.test/api/session${q}`), false, q);
  }
  const seen: { bucket: string; perAccount: number; windowMs: number; accountId: string }[] = [];
  const ok = await dry.sessionDryRun(new Headers({ "x-forwarded-for": "203.0.113.7" }), {
    consumeRateLimit: async (o) => (seen.push(o), { ok: true }),
    demoModel: async () => "mock-model-1",
  });
  assert.deepEqual(await ok.json(), { ok: true, model: "mock-model-1" });
  assert.equal(seen[0].bucket, dry.SESSION_DRY_BUCKET);
  assert.equal(seen[0].perAccount, 10);
  assert.equal(seen[0].windowMs, 10 * 60_000);
  assert.ok(!seen[0].accountId.includes("203.0.113.7"), "the IP is hashed");
  const down = await dry.sessionDryRun(new Headers(), {
    consumeRateLimit: async () => Promise.reject(new Error("mock limiter down")),
    demoModel: async () => "m",
  });
  assert.equal(down.status, 429, "limiter down fails closed");
  const noModel = await dry.sessionDryRun(new Headers(), {
    consumeRateLimit: async () => ({ ok: true }),
    demoModel: async () => Promise.reject(new Error("mock model down")),
  });
  assert.equal(noModel.status, 503);
  assert.deepEqual(await noModel.json(), { ok: false, error: "unavailable" });

  assert.equal(mints().length, 0);
  console.log("ALL SESSION-DRY-RUN TESTS PASSED");
}

child().catch((e) => {
  console.error(e);
  process.exit(1);
});
