// POST /api/session?dry=1 (#711, lib/session-dry-run.ts): the smoke's probe
// never mints a key nor calls a provider, uses its own limiter bucket and
// answers exactly { ok, model }. No database, no network: the limiter and the
// model are injected spies, and the global fetch is a spy that must stay unused.
// Run with:  npx tsx scripts/tests/session-dry-run.test.ts
import assert from "node:assert/strict";

import { NextRequest } from "next/server";

import { DEMO_SESSION_BUCKET } from "../../lib/demo-session";
import {
  SESSION_DRY_BUCKET,
  SESSION_DRY_PER_IP,
  SESSION_DRY_WINDOW_MS,
  isSessionDryRun,
  sessionDryRun,
  type SessionDryRunDeps,
} from "../../lib/session-dry-run";

delete process.env.DATABASE_URL;

// Every provider call goes through the global fetch: a spy that records and refuses.
const fetchCalls: string[] = [];
globalThis.fetch = (async (input: RequestInfo | URL) => {
  fetchCalls.push(String(input instanceof Request ? input.url : input));
  throw new Error("fetch must not be called on a dry request");
}) as typeof fetch;

type ConsumeOpts = Parameters<SessionDryRunDeps["consumeRateLimit"]>[0];

function deps(over: Partial<SessionDryRunDeps> = {}) {
  const calls: ConsumeOpts[] = [];
  const d: SessionDryRunDeps = {
    consumeRateLimit: async (o) => {
      calls.push(o);
      return { ok: true };
    },
    demoModel: async () => "mock-model-1",
    ...over,
  };
  return { d, calls };
}

const headers = () => new Headers({ "x-forwarded-for": "203.0.113.7" });

async function main() {
  // isSessionDryRun: any `dry` parameter takes the dry path.
  for (const q of ["?dry=1", "?dry=0", "?dry", "?x=1&dry=true", "?dry=1&dry=0"]) {
    assert.equal(isSessionDryRun(`https://example.test/api/session${q}`), true, q);
  }
  for (const q of ["", "?demo=1", "?dryrun=1"]) {
    assert.equal(isSessionDryRun(`https://example.test/api/session${q}`), false, q);
  }

  // Success: exactly { ok, model }, its own bucket and limits, never the real bucket.
  {
    const { d, calls } = deps();
    const res = await sessionDryRun(headers(), d);
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.deepEqual(Object.keys(body).sort(), ["model", "ok"]);
    assert.deepEqual(body, { ok: true, model: "mock-model-1" });
    assert.equal(calls.length, 1);
    assert.equal(calls[0].bucket, "demo_session_dry");
    assert.equal(calls[0].bucket, SESSION_DRY_BUCKET);
    assert.notEqual(calls[0].bucket, DEMO_SESSION_BUCKET);
    assert.equal(calls[0].perAccount, 10);
    assert.equal(calls[0].perAccount, SESSION_DRY_PER_IP);
    assert.equal(calls[0].windowMs, SESSION_DRY_WINDOW_MS);
    // The IP is hashed, never stored as is.
    assert.ok(!calls[0].accountId.includes("203.0.113.7"));
  }

  // Limit reached → 429, no model read, no model in the answer.
  {
    let modelReads = 0;
    const { d } = deps({
      consumeRateLimit: async () => ({ ok: false, scope: "account", retryAfterSec: 42 }),
      demoModel: async () => {
        modelReads++;
        return "mock-model-1";
      },
    });
    const res = await sessionDryRun(headers(), d);
    assert.equal(res.status, 429);
    assert.equal(res.headers.get("Retry-After"), "42");
    assert.deepEqual(await res.json(), { ok: false, error: "rate_limited" });
    assert.equal(modelReads, 0);
  }

  // Limiter down → fail closed (429); model unavailable → 503, no model.
  {
    const down = deps({ consumeRateLimit: async () => Promise.reject(new Error("db down")) });
    const r1 = await sessionDryRun(headers(), down.d);
    assert.equal(r1.status, 429);
    const noModel = deps({ demoModel: async () => Promise.reject(new Error("db down")) });
    const r2 = await sessionDryRun(headers(), noModel.d);
    assert.equal(r2.status, 503);
    assert.deepEqual(await r2.json(), { ok: false, error: "unavailable" });
  }

  // The route: every ?dry request is answered by the dry path and never
  // reaches the mint, whatever its body, headers or query. With no database
  // the dry limiter fails closed, so the dry path's own refusal
  // ({ ok: false, error: "rate_limited" }) is the proof it answered; the real
  // path never answers with an `ok` field. And fetch is never called.
  const route = await import("../../app/api/session/route");
  assert.equal("GET" in route, false, "only POST is served: any other method is a 405");
  const reqs: [string, ConstructorParameters<typeof NextRequest>[1] & object][] = [
    ["?dry=1", { method: "POST" }],
    ["?dry=1", { method: "POST", body: "{}" }],
    ["?dry=1", { method: "POST", body: JSON.stringify({ demo: false, model: "gpt-realtime", instructions: "x" }) }],
    ["?dry=1", { method: "POST", body: "not json" }],
    ["?dry=0", { method: "POST", body: "{}" }],
    ["?dry=1&dry=0", { method: "POST", body: "{}" }],
    ["?dry", { method: "POST", headers: { cookie: "authjs.session-token=mock", "x-internal-secret": "mock" } }],
  ];
  for (const [q, init] of reqs) {
    const res = await route.POST(new NextRequest(`https://example.test/api/session${q}`, init));
    assert.equal(res.status, 429, q);
    assert.deepEqual(await res.json(), { ok: false, error: "rate_limited" }, `${q} ${String(init.body)}`);
  }
  assert.deepEqual(fetchCalls, [], "a dry request reached the provider");

  console.log("ALL SESSION-DRY-RUN TESTS PASSED");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
