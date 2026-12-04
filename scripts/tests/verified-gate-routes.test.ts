// Every write API requires a verified e-mail (lib/api/verified-gate.ts).
//
// 1. Discovery: every app/api/**/route.ts is found by a filesystem walk and
//    IMPORTED (re-exports count); each exported POST / PUT / PATCH / DELETE
//    must be in exactly one table of lib/api/write-route-table.ts (GATED or
//    ALLOW_LISTED), and neither table may name a route or a method that does
//    not exist. A new write route outside both tables fails here.
// 2. Behaviour, for EVERY gated route and method, the real handler:
//      unverified session → 403 { error: "email_unverified" }, the database
//        never touched (refused before anything is read or written);
//      verified session   → past the gate (any other answer, or the fake
//        database's throw), and the lookup asked about the session user;
//      no session         → never email_unverified (the route's own 401).
// 3. Admin ?asUserId: checked on the ADMIN's own flag, never the tenant's.
// 4. Reads stay as today: an unverified session's GET is never refused and
//    never even looked up.
// 5. /api/session (allow-listed): an unverified signed-in account is served
//    as an anonymous visitor (the per-IP demo limiter), a verified one is not.
// 6. The verification routes themselves are not behind the gate.
//
// auth.ts, the verified lookup and lib/db are swapped for test doubles before
// any route loads; the network is off. Mock ids only.
// Run with:  npx tsx scripts/tests/verified-gate-routes.test.ts
import Module from "node:module";
import { readdirSync } from "node:fs";
import { join, relative } from "node:path";

const ROOT = new URL("../../", import.meta.url).pathname;
const SWAP: Record<string, string> = {
  [join(ROOT, "auth.ts")]: join(ROOT, "scripts/tests/lib/verified-gate-fake-auth.ts"),
  [join(ROOT, "lib/db/index.ts")]: join(ROOT, "scripts/tests/lib/verified-gate-fake-db.ts"),
  [join(ROOT, "lib/api/verified-lookup.ts")]: join(ROOT, "scripts/tests/lib/verified-gate-fake-lookup.ts"),
};
const M = Module as unknown as { _resolveFilename: (req: string, ...rest: unknown[]) => string };
const resolveFile = M._resolveFilename;
M._resolveFilename = function (req: string, ...rest: unknown[]) {
  const file = resolveFile.call(this, req, ...rest);
  return SWAP[file] ?? file;
};

for (const k of Object.keys(process.env)) {
  if (/^(TWILIO|OPENAI|REALTIME|GOOGLE|GEMINI|XAI|ELEVENLABS|LIVEKIT|RESEND|HYP|WHATSAPP|META|DATABASE|INTERNAL_SECRET)_?/.test(k)) delete process.env[k];
}
globalThis.fetch = (async () => {
  throw new Error("network is disabled in this test");
}) as typeof fetch;

import assert from "node:assert/strict";

import { NextRequest } from "next/server";

import { ALLOW_LISTED, GATED, type WriteMethod } from "../../lib/api/write-route-table";

type Session = { user: { id: string; email?: string }; expires: string } | null;
const g = globalThis as { __vgSession?: Session; __vgVerified?: Set<string>; __vgAsked?: string[]; __vgDbTouches?: number };

const UNVERIFIED = "user-unverified-mock";
const VERIFIED = "user-verified-mock";
const ADMIN = "admin-verified-mock";
const ADMIN_UNVERIFIED = "admin-unverified-mock";
g.__vgVerified = new Set([VERIFIED, ADMIN]);

const WRITE_METHODS: WriteMethod[] = ["POST", "PUT", "PATCH", "DELETE"];

function setSession(id: string | null) {
  g.__vgSession = id ? { user: { id, email: `${id}@example.com` }, expires: "2099-01-01T00:00:00.000Z" } : null;
  g.__vgAsked = [];
  g.__vgDbTouches = 0;
}

// ── 1. Discovery ─────────────────────────────────────────────────────────
const API = join(ROOT, "app/api");
const FILES = readdirSync(API, { recursive: true, withFileTypes: true })
  .filter((e) => e.isFile() && e.name === "route.ts")
  .map((e) => relative(ROOT, join(e.parentPath ?? e.path, e.name)))
  .sort();
const urlPath = (file: string) => "/" + file.replace(/^app\//, "").replace(/\/route\.ts$/, "");

type Handler = (req: NextRequest, ctx: { params: Promise<Record<string, unknown>> }) => Promise<Response>;
type Answer = { status: number | null; body: unknown; threw: string | null };

const EMAIL_UNVERIFIED_BODY = JSON.stringify({ error: "email_unverified" });
const isRefusal = (a: Answer) => a.status === 403 && JSON.stringify(a.body) === EMAIL_UNVERIFIED_BODY;

function params(path: string): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const m of path.matchAll(/\[(\.\.\.)?([^\]]+)\]/g)) out[m[2]] = m[1] ? ["mock"] : `mock-${m[2]}`;
  return out;
}
function concrete(path: string): string {
  return path.replace(/\[(\.\.\.)?([^\]]+)\]/g, (_m, _d, n: string) => `mock-${n}`);
}

async function drive(handler: Handler, path: string, method: string, query = ""): Promise<Answer> {
  const req = new NextRequest(`https://example.test${concrete(path)}${query}`, {
    method,
    headers: { "content-type": "application/json", "x-real-ip": "203.0.113.7" },
    body: method === "GET" ? undefined : "{}",
  });
  try {
    const res = await handler(req, { params: Promise.resolve(params(path)) });
    const text = await res.text();
    let body: unknown = text;
    try {
      body = JSON.parse(text);
    } catch {
      /* not JSON */
    }
    return { status: res.status, body, threw: null };
  } catch (e) {
    return { status: null, body: null, threw: e instanceof Error ? e.message : String(e) };
  }
}

async function main() {
  const routes = new Map<string, { file: string; mod: Record<string, unknown> }>();
  const writes = new Map<string, Set<WriteMethod>>();
  for (const file of FILES) {
    const mod = (await import(join(ROOT, file))) as Record<string, unknown>;
    const path = urlPath(file);
    routes.set(path, { file, mod });
    const ms = WRITE_METHODS.filter((m) => typeof mod[m] === "function");
    if (ms.length) writes.set(path, new Set(ms));
  }
  assert.ok(writes.size > 50, `the walk found the write routes (${writes.size})`);

  const listed = new Map<string, { table: "GATED" | "ALLOW_LISTED"; methods: WriteMethod[] }[]>();
  for (const r of GATED) listed.set(r.path, [...(listed.get(r.path) ?? []), { table: "GATED", methods: r.methods }]);
  for (const r of ALLOW_LISTED) listed.set(r.path, [...(listed.get(r.path) ?? []), { table: "ALLOW_LISTED", methods: r.methods }]);

  const problems: string[] = [];
  for (const [path, ms] of writes) {
    for (const m of ms) {
      const homes = (listed.get(path) ?? []).filter((e) => e.methods.includes(m));
      if (homes.length === 0) problems.push(`${m} ${path}: in neither table (lib/api/write-route-table.ts): gate it or allow-list it with a reason`);
      if (homes.length > 1) problems.push(`${m} ${path}: in both tables`);
    }
  }
  for (const [path, entries] of listed) {
    for (const e of entries) {
      for (const m of e.methods) {
        if (!writes.get(path)?.has(m)) problems.push(`${e.table} names ${m} ${path}, which no route exports`);
      }
    }
  }
  assert.deepEqual(problems, [], problems.join("\n"));
  const reasons = ALLOW_LISTED.filter((r) => r.reason.trim().length < 10);
  assert.deepEqual(reasons.map((r) => r.path), [], "every allow-listed route says why");
  console.log(`discovery: ${writes.size} write routes, ${GATED.length} gated, ${ALLOW_LISTED.length} allow-listed`);

  const handlerOf = (path: string, m: string) => routes.get(path)!.mod[m] as Handler;

  // ── 2. Behaviour on every gated route ──────────────────────────────────
  let driven = 0;
  for (const r of GATED) {
    for (const m of r.methods) {
      const h = handlerOf(r.path, m);
      const tag = `${m} ${r.path}`;

      setSession(UNVERIFIED);
      const refused = await drive(h, r.path, m);
      assert.ok(isRefusal(refused), `${tag}: unverified → 403 email_unverified (got ${JSON.stringify(refused)})`);
      assert.equal(g.__vgDbTouches, 0, `${tag}: refused before the database is touched`);
      assert.deepEqual(g.__vgAsked, [UNVERIFIED], `${tag}: the lookup asked about the session user`);

      setSession(VERIFIED);
      const passed = await drive(h, r.path, m);
      assert.ok(!isRefusal(passed), `${tag}: verified → past the gate`);
      assert.ok(g.__vgAsked!.includes(VERIFIED), `${tag}: verified session looked up`);

      setSession(null);
      const anon = await drive(h, r.path, m);
      assert.ok(!isRefusal(anon), `${tag}: no session → not email_unverified`);
      assert.deepEqual(g.__vgAsked, [], `${tag}: no session → no lookup`);
      driven++;
    }
  }
  console.log(`behaviour: ${driven} gated route+method pairs driven (unverified / verified / signed out)`);

  // ── 3. Admin ?asUserId: the ADMIN's own flag ───────────────────────────
  {
    const put = handlerOf("/api/dashboard/account", "PUT");
    setSession(ADMIN);
    const a = await drive(put, "/api/dashboard/account", "PUT", `?asUserId=${UNVERIFIED}`);
    assert.ok(!isRefusal(a), "verified admin acting for an unverified tenant: past the gate");
    assert.deepEqual(g.__vgAsked, [ADMIN], "only the admin's own account is looked up");

    setSession(ADMIN_UNVERIFIED);
    const b = await drive(put, "/api/dashboard/account", "PUT", `?asUserId=${VERIFIED}`);
    assert.ok(isRefusal(b), "an unverified session is refused even with ?asUserId of a verified account");
    assert.deepEqual(g.__vgAsked, [ADMIN_UNVERIFIED]);
    assert.equal(g.__vgDbTouches, 0, "refused before the scope is resolved");

    const create = handlerOf("/api/dashboard/connectors", "POST");
    setSession(ADMIN);
    const c = await drive(create, "/api/dashboard/connectors", "POST", `?asUserId=${UNVERIFIED}`);
    assert.ok(!isRefusal(c), "connectors: verified admin for an unverified tenant passes");
    assert.deepEqual(g.__vgAsked, [ADMIN]);
  }

  // ── 4. Reads stay as today ─────────────────────────────────────────────
  for (const path of ["/api/dashboard/account", "/api/dashboard/config", "/api/dashboard/connectors", "/api/dashboard/me", "/api/dashboard/campaigns", "/api/dashboard/tools"]) {
    const h = handlerOf(path, "GET");
    assert.equal(typeof h, "function", `${path} has a GET`);
    setSession(UNVERIFIED);
    const a = await drive(h, path, "GET");
    assert.ok(!isRefusal(a), `GET ${path}: an unverified session still reads`);
    assert.deepEqual(g.__vgAsked, [], `GET ${path}: no verified lookup on a read`);
  }

  // ── 5. /api/session: unverified = anonymous ────────────────────────────
  {
    const post = handlerOf("/api/session", "POST");
    setSession(UNVERIFIED);
    const a = await drive(post, "/api/session", "POST");
    // The anonymous path runs the per-IP limiter first; it is on the (fake,
    // throwing) database here, so it fails closed: 429.
    assert.equal(a.status, 429, `unverified → the anonymous demo path (got ${JSON.stringify(a)})`);
    assert.equal((a.body as { error?: string }).error, "rate_limited");
    setSession(VERIFIED);
    const b = await drive(post, "/api/session", "POST");
    assert.ok(!(b.status === 429 && (b.body as { error?: string })?.error === "rate_limited"), "verified → the signed-in path (no demo limiter)");
    assert.ok(!isRefusal(a) && !isRefusal(b));
  }

  // ── 6. Never a silent lock: verification is outside the gate ───────────
  // #536: the verification flow (no session needed at all); the old routes are gone.
  for (const path of ["/api/auth/verify-code", "/api/auth/resend-code", "/api/auth/set-password"]) {
    assert.ok(ALLOW_LISTED.some((r) => r.path === path), `${path} is allow-listed`);
    assert.ok(!GATED.some((r) => r.path === path), `${path} is not gated`);
    setSession(UNVERIFIED);
    const a = await drive(handlerOf(path, "POST"), path, "POST");
    assert.ok(!isRefusal(a), `${path}: an unverified session reaches it`);
    assert.deepEqual(g.__vgAsked, [], `${path}: no verified lookup`);
  }

  console.log("ALL VERIFIED-GATE ROUTE TESTS PASSED");
}

main().then(
  () => process.exit(0),
  (e) => {
    console.error(e);
    process.exit(1);
  },
);
