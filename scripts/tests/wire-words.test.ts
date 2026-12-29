// Wire-test harness (W1, "safe errors on the wire"). Reusable.
//
// For EVERY path of the wire inventory (19) (scripts/tests/helpers/wire-inventory.ts)
// it forces the error path through the REAL route handler (missing Twilio /
// LiveKit / HYP / OpenAI env, a Google API error, a drizzle query error, a
// stored event carrying an upstream text), captures the BYTES on the wire
// (the JSON body, the NDJSON stream, the redirect Location) and runs ONE word
// list over them (scripts/wire-words.mjs). Fixed paths must carry no word;
// known failures must still carry one (a known failure that stops leaking is
// red until it is moved to "fixed"). A source scan fails on a route file that
// sends exception text and is not in the inventory (a 17th path).
// PROBE FIRST (W2): before every absence verdict the same capture is rebuilt
// with a planted word and must be caught, so a blind sensor goes red.
//
// No database, no network: the test re-runs itself under a test tsconfig that
// maps "@/auth" to scripts/tests/helpers/auth-session-stub.ts, "@/lib/db" to
// scripts/tests/helpers/fake-db.ts (programmable, mock rows only) and
// "next-intl/server" to its stub; every fetch / http(s) request is answered
// by an in-memory fake or blocked; DNS lookups are answered in memory. The
// env is cleared (no DATABASE_URL, no supplier key).
//
// Run with:  npx tsx scripts/tests/wire-words.test.ts

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");

if (process.env.WIRE_HARNESS_CHILD !== "1") {
  // ── Parent: write the stub tsconfig, re-run this file under it, clean up ──
  mkdirSync(path.join(ROOT, ".tmp"), { recursive: true });
  const tsconfig = path.join(ROOT, ".tmp", `tsconfig.wire-words-${process.pid}.json`);
  const tmp = `${tsconfig}.tmp`;
  writeFileSync(
    tmp,
    JSON.stringify({
      extends: "../tsconfig.json",
      compilerOptions: {
        paths: {
          "@/auth": ["../scripts/tests/helpers/auth-session-stub.ts"],
          "@/lib/db": ["../scripts/tests/helpers/fake-db.ts"],
          "next-intl/server": ["../scripts/tests/helpers/next-intl-server-stub.ts"],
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
    // Clean env: no DATABASE_URL, no supplier key, no switch from the shell.
    env: { PATH: process.env.PATH ?? "", HOME: process.env.HOME ?? "", TZ: "UTC", WIRE_HARNESS_CHILD: "1", TSX_TSCONFIG_PATH: tsconfig, NODE_ENV: "test", ...(process.env.WIRE_DEBUG ? { WIRE_DEBUG: "1" } : {}) },
  });
  cleanup();
  process.exit(r.status ?? 1);
}

// ── Child ────────────────────────────────────────────────────────────────

type Capture = { label: string; status: number; bytes: string };
type Outcome = { captures: Capture[]; forced: string[] };

async function child() {
  const { wireWords } = await import("../wire-words.mjs");
  const { WIRE_INVENTORY } = await import("./helpers/wire-inventory");
  const { setTestSession } = await import("./helpers/auth-session-stub");
  const fakeDb = await import("./helpers/fake-db");
  const { NextRequest } = await import("next/server");

  assert.equal(process.env.DATABASE_URL, undefined, "no DATABASE_URL in the harness");

  // ── Network: every request answered by a fake or blocked ──────────────
  const blocked: string[] = [];
  const http = (await import("node:http")).default;
  const https = (await import("node:https")).default;
  for (const [mod, proto] of [[http, "http"], [https, "https"]] as const) {
    const deny = ((...args: unknown[]) => {
      blocked.push(`${proto}:${String((args[0] as { hostname?: string })?.hostname ?? args[0])}`);
      throw new Error(`outbound ${proto} request blocked in the wire harness`);
    }) as typeof http.request;
    (mod as { request: unknown }).request = deny;
    (mod as { get: unknown }).get = deny;
  }
  type FakeFetch = (url: string, init?: RequestInit) => Response | Promise<Response>;
  let fakeFetch: FakeFetch = (url) => {
    blocked.push(`fetch:${url}`);
    throw new Error(`outbound fetch blocked in the wire harness: ${url}`);
  };
  const fetchCalls: string[] = [];
  globalThis.fetch = (async (input: unknown, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : String((input as Request).url);
    fetchCalls.push(url);
    return fakeFetch(url, init);
  }) as typeof fetch;
  // googleapis / google-auth-library go through gaxios + node-fetch: route them to the same fake.
  // Both builds (CJS for require(), ESM for import) carry their own class: patch each.
  const { createRequire } = await import("node:module");
  const gaxiosClasses = [createRequire(import.meta.url)("gaxios").Gaxios, (await import("gaxios")).Gaxios];
  for (const G of new Set(gaxiosClasses)) {
    const gx = G.prototype as unknown as { _defaultAdapter: (c: Record<string, unknown>) => unknown };
    const origAdapter = gx._defaultAdapter;
    gx._defaultAdapter = function (this: unknown, config: Record<string, unknown>) {
      config.fetchImplementation = (url: string, init: RequestInit) => globalThis.fetch(url, init);
      return origAdapter.call(this, config);
    };
  }
  // DNS (the website crawler's SSRF check): a public documentation address, in memory.
  const dns = (await import("node:dns")).default;
  (dns.promises as { lookup: unknown }).lookup = async () => [{ address: "93.184.216.34", family: 4 }];

  /** A real Google API error body (calendar / sheets): it names Google. */
  const GOOGLE_403 = {
    error: {
      code: 403,
      message:
        "Google Calendar API has not been used in project 123456789 before or it is disabled. Enable it by visiting https://console.developers.google.com/apis/api/calendar-json.googleapis.com/overview?project=123456789 then retry.",
      status: "PERMISSION_DENIED",
    },
  };
  const googleFetch: FakeFetch = (url) => {
    if (url.includes("oauth2.googleapis.com/token") || url.includes("accounts.google.com")) {
      return Response.json({ access_token: "ya29.mock-access", expires_in: 3600, token_type: "Bearer" });
    }
    if (url.includes("googleapis.com")) return Response.json(GOOGLE_403, { status: 403 });
    blocked.push(`fetch:${url}`);
    throw new Error(`outbound fetch blocked in the wire harness: ${url}`);
  };

  // ── Accounts (mock) and the fake DB ───────────────────────────────────
  const TENANT = "11111111-1111-4111-8111-111111111111";
  const ADMIN = "22222222-2222-4222-8222-222222222222";
  const CAMPAIGN = "33333333-3333-4333-8333-333333333333";
  let userOverrides: Record<string, unknown> = {};
  const userRow = (id: string) => ({
    id,
    role: id === ADMIN ? "admin" : "user",
    email: id === ADMIN ? "admin@example.test" : "tenant@example.test",
    emailVerified: true,
    site: "reception",
    subscriptionPlan: "premium",
    locale: "fr",
    displayName: "Salon Mock",
    googleRefreshToken: "mock-refresh-token",
    refreshToken: "mock-refresh-token",
    googleCalendarId: "primary",
    calendarId: "primary",
    googleSheetId: "sheet-mock",
    sheetId: "sheet-mock",
    timeZone: null,
    trialEndsAt: null,
    deletionLockedUntil: null,
    subscriptionStatus: "active",
    products: [],
    ...(id === TENANT ? userOverrides : {}),
  });
  /** The string params of a drizzle where() condition (ids, keys). */
  const paramsOf = (v: unknown, out: string[] = [], depth = 0): string[] => {
    if (depth > 8 || v == null) return out;
    if (typeof v === "string") out.push(v);
    else if (Array.isArray(v)) v.forEach((x) => paramsOf(x, out, depth + 1));
    else if (typeof v === "object") {
      const o = v as Record<string, unknown>;
      if (o.constructor?.name === "Param") paramsOf(o.value, out, depth + 1);
      if (Array.isArray(o.queryChunks)) paramsOf(o.queryChunks, out, depth + 1);
    }
    return out;
  };
  let session: string | null = TENANT;
  const usersRows = (where: string[]) => {
    const ids = [TENANT, ADMIN].filter((id) => where.includes(id));
    return (ids.length ? ids : session ? [session] : []).map(userRow);
  };
  type Answer = (op: import("./helpers/fake-db").FakeOp & { where: string[] }) => unknown[] | undefined;
  /** Default answers: users by id, the rate-limit ledger, nothing else. */
  const baseAnswer: Answer = (op) => {
    if (op.kind === "select" && op.table === "users") return usersRows(op.where);
    if (op.kind === "execute") return [{ value: "{}", now_ms: Date.now() }];
    return [];
  };
  const installFakeDb = (answer: Answer = () => undefined) => {
    fakeDb.resetFakeDbOps();
    fakeDb.setFakeDb((op) => {
      const o = op as import("./helpers/fake-db").FakeOp & { where: string[] };
      o.where = paramsOf(o.whereArg);
      const a = answer(o);
      return a !== undefined ? a : (baseAnswer(o) ?? []);
    });
  };
  /** The admin-only detail events written so far (lib/api/safe-error.ts). */
  const detailEvents = () =>
    fakeDb
      .fakeDbOps()
      .filter((o) => o.kind === "insert" && o.table === "events")
      .map((o) => o.values as { event: string; message: string; metadata: Record<string, unknown> })
      .filter((v) => v.event === "safe_error_detail");

  /** W2: a fixed path answers exactly `{"error":<code>}` and writes ONE admin-only detail event per failure for `route`. */
  const expectCode = (c: Capture, code: string, routes: string[], detailRe?: RegExp) => {
    assert.equal(c.bytes.trim(), JSON.stringify({ error: code }), `${c.label}: the code only`);
    const ev = detailEvents();
    assert.deepEqual(ev.map((e) => e.metadata.route), routes, `${c.label}: one admin-only detail event per failure`);
    for (const e of ev) assert.equal(e.metadata.code, code, `${c.label}: the event names the wire code`);
    if (detailRe) for (const e of ev) assert.match(String(e.metadata.detail), detailRe, `${c.label}: the admin event keeps the detail`);
    return ev.map((e) => String(e.metadata.route));
  };

  /** Runs `f` with extra env (restored after): a switch a real tenant meets in prod. */
  const withEnv = async <T>(extra: Record<string, string>, f: () => Promise<T>): Promise<T> => {
    const saved = Object.fromEntries(Object.keys(extra).map((k) => [k, process.env[k]]));
    Object.assign(process.env, extra);
    try {
      return await f();
    } finally {
      for (const [k, v] of Object.entries(saved)) if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  };
  const as = (userId: string | null) => {
    session = userId;
    setTestSession(userId);
  };
  const req = (url: string, init: { method?: string; body?: unknown; headers?: Record<string, string> } = {}) =>
    new NextRequest(new URL(url, "http://localhost:3000"), {
      method: init.method ?? "GET",
      headers: { "content-type": "application/json", ...(init.headers ?? {}) },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
    });
  const capture = async (label: string, res: Response): Promise<Capture> => {
    const loc = res.headers.get("location") ?? "";
    const body = await res.text();
    return { label, status: res.status, bytes: `${loc}\n${body}` };
  };

  // ── PROBE FIRST (W2 e) ────────────────────────────────────────────────
  // An absence check proves nothing unless its sensor sees a presence. Before
  // every "no listed word on the wire" verdict, the SAME capture (a Response
  // of the same shape: status, content type, redirect Location, JSON / NDJSON
  // body) is rebuilt with a known word planted, captured by `capture`, and
  // must be caught by the word list. One planted word per form the wire takes.
  const PLANTED = { text: "GOOGLE_CLIENT_SECRET missing", label: "env var" } as const;
  let probes = 0;
  const probeCapture = async (c: Capture) => {
    const nl = c.bytes.indexOf("\n");
    const loc = c.bytes.slice(0, nl);
    const body = c.bytes.slice(nl + 1);
    const headers = new Headers();
    let plantedBody = body;
    if (loc) {
      // A redirect: the word rides in the Location (percent-encoded, as a route would build it).
      const u = new URL(loc, "http://localhost:3000");
      u.searchParams.set("msg", PLANTED.text);
      headers.set("location", u.toString());
    } else if (/^\s*[[{]/.test(body) && body.includes("\n{")) {
      plantedBody = `${body.trimEnd()}\n${JSON.stringify({ type: "error", message: PLANTED.text })}\n`; // NDJSON: one more line
    } else if (/^\s*\{/.test(body)) {
      const parsed = JSON.parse(body) as Record<string, unknown>;
      plantedBody = JSON.stringify({ ...parsed, detail: PLANTED.text }); // a JSON body: one more field
    } else {
      plantedBody = `${body}${PLANTED.text}`;
    }
    const planted = await capture(`${c.label} (probe)`, new Response(plantedBody, { status: c.status, headers }));
    const caught = wireWords(planted.bytes) as string[];
    assert.ok(caught.includes(PLANTED.label), `probe: the sensor misses a planted word on "${c.label}" (got ${caught.join(", ") || "nothing"})`);
    probes++;
  };

  // ── The 19 paths ──────────────────────────────────────────────────────
  const RUN: Record<number, () => Promise<Outcome>> = {
    // #1 website scan: NDJSON; no OpenAI key → each agent's error, then the crawl's fake site.
    1: async () => {
      as(TENANT);
      installFakeDb();
      fakeFetch = (url) => {
        if (url.startsWith("http://salon-mock.example")) {
          return new Response("<html><head><title>Salon</title></head><body><h1>Salon Mock</h1><p>Ouvert du lundi au vendredi.</p></body></html>", {
            headers: { "content-type": "text/html" },
          });
        }
        return new Response("not found", { status: 404, headers: { "content-type": "text/plain" } });
      };
      const { POST } = await import("../../app/api/dashboard/scan-website/route");
      const res = await POST(req("/api/dashboard/scan-website", { method: "POST", body: { url: "http://salon-mock.example/" } }));
      const c = await capture("scan-website NDJSON", res);
      return { captures: [c], forced: [/"status":"error"|"type":"error"/.test(c.bytes) ? "agent/scan error event in the stream" : "NO error event"] };
    },
    // #2 realtime session: signed-in verified tenant, no provider key.
    2: async () => {
      as(TENANT);
      installFakeDb();
      const { POST } = await import("../../app/api/session/route");
      const res = await POST(req("/api/session", { method: "POST", body: {} }));
      const c = await capture("session POST", res);
      assert.equal(res.status, 500);
      return { captures: [c], forced: expectCode(c, "internal", ["session"], /no API key for provider/) };
    },
    // #3 agent calendar route (tenant session): Google answers 403.
    3: async () => {
      as(TENANT);
      installFakeDb();
      fakeFetch = googleFetch;
      const { POST } = await import("../../app/api/calendar/find/route");
      const res = await POST(req("/api/calendar/find", { method: "POST", body: { phone: "+972500000000" } }));
      const c = await capture("calendar/find POST", res);
      assert.equal(res.status, 500);
      return { captures: [c], forced: expectCode(c, "calendar_unavailable", ["calendar/find"], /Calendar API has not been used/) };
    },
    // #4 dashboard calendar PUT / DELETE: Google answers 403.
    4: async () => {
      as(TENANT);
      installFakeDb();
      fakeFetch = googleFetch;
      const mod = await import("../../app/api/dashboard/calendar/route");
      const put = await mod.PUT(req("/api/dashboard/calendar", { method: "PUT", body: { eventId: "evt-mock", summary: "RDV" } }));
      const del = await mod.DELETE(req("/api/dashboard/calendar?eventId=evt-mock", { method: "DELETE" }));
      const caps = [await capture("calendar PUT", put), await capture("calendar DELETE", del)];
      for (const c of caps) assert.equal(c.bytes.trim(), '{"error":"calendar_unavailable"}', `${c.label}: code only`);
      const ev = detailEvents();
      assert.equal(ev.length, 2, "one admin-only detail event per failure");
      for (const e of ev) assert.match(String(e.metadata.detail), /Calendar API has not been used/, "the event keeps Google's text (scrubbed)");
      return { captures: caps, forced: ev.map((e) => String(e.metadata.route)) };
    },
    // #5 the calendar list: Google answers 403.
    5: async () => {
      as(TENANT);
      installFakeDb();
      fakeFetch = googleFetch;
      const { GET } = await import("../../app/api/google/calendars/route");
      const res = await GET(req("/api/google/calendars"));
      const c = await capture("google/calendars GET", res);
      // The picker (calendar-settings.tsx) reads `reason`, a fixed code.
      assert.equal(c.bytes.trim(), '{"ok":false,"reason":"fetch_failed"}', "google/calendars: the reason code only");
      const ev = detailEvents();
      assert.deepEqual(ev.map((e) => e.metadata.route), ["google/calendars:fetch_failed"]);
      assert.match(String(ev[0].metadata.detail), /Calendar API has not been used/);
      // A dead refresh token: the reason the picker reads is "reconnect_required"
      // (from the token endpoint's code), never Google's word.
      installFakeDb();
      fakeFetch = (url) =>
        url.includes("oauth2.googleapis.com/token")
          ? Response.json({ error: "invalid_grant", error_description: "Token has been expired or revoked." }, { status: 400 })
          : googleFetch(url);
      const dead = await capture("google/calendars GET (dead token)", await GET(req("/api/google/calendars")));
      assert.equal(dead.bytes.trim(), '{"ok":false,"reason":"reconnect_required"}', "google/calendars: dead token → reconnect_required");
      assert.deepEqual(detailEvents().map((e) => e.metadata.route), ["google/calendars:reconnect_required"]);
      return { captures: [c, dead], forced: [...ev.map((e) => String(e.metadata.route)), "google/calendars:reconnect_required"] };
    },
    // #6 sheet create: Google answers 403.
    6: async () => {
      as(TENANT);
      installFakeDb();
      fakeFetch = googleFetch;
      const { POST } = await import("../../app/api/dashboard/sheets/route");
      const res = await POST(req("/api/dashboard/sheets", { method: "POST", body: { type: "customers", action: "create", name: "Clients" } }));
      const c = await capture("sheets POST create", res);
      assert.equal(res.status, 502);
      return { captures: [c], forced: expectCode(c, "internal", ["dashboard/sheets:create"], /Calendar API has not been used/) };
    },
    // #7 sync now: Google answers 403 to the calendar read.
    7: async () => {
      as(TENANT);
      installFakeDb();
      fakeFetch = googleFetch;
      const { POST } = await import("../../app/api/dashboard/sync-now/route");
      const res = await POST(req("/api/dashboard/sync-now", { method: "POST", body: {} }));
      const c = await capture("sync-now POST", res);
      const b = JSON.parse(c.bytes.slice(c.bytes.indexOf("\n") + 1)) as Record<string, unknown>;
      // The button (sync-button.tsx) reads ok / reason / the counts: errors[] is gone, its count stays.
      assert.equal(b.ok, false);
      assert.equal(b.reason, "calendar_fetch_failed");
      assert.equal("errors" in b, false, "sync-now: no errors[] on the wire");
      assert.equal(b.errorCount, 1);
      const ev = detailEvents();
      assert.deepEqual(ev.map((e) => e.metadata.route), ["dashboard/sync-now"]);
      assert.equal(ev[0].metadata.detail, "events.list: permission_denied (403 PERMISSION_DENIED)", "the step and its closed codes, none of Google's text");
      return { captures: [c], forced: ev.map((e) => String(e.metadata.route)) };
    },
    // #8 HYP payment: a drizzle query error inside the try.
    8: async () => {
      as(TENANT);
      let usersSelects = 0;
      installFakeDb((op) => {
        if (op.kind === "select" && op.table === "users" && ++usersSelects > 1) {
          throw fakeDb.drizzleQueryError('select "id", "email", "locale" from "users" where "users"."id" = $1', [TENANT]);
        }
        return undefined;
      });
      const { POST } = await import("../../app/api/dashboard/hyp/create-payment/route");
      // The legacy plan checkout open to every account (PLAN_CHECKOUT=on).
      const res = await withEnv({ PLAN_CHECKOUT: "on" }, () =>
        POST(req("/api/dashboard/hyp/create-payment", { method: "POST", body: { plan: "global", period: "monthly" } })),
      );
      const c = await capture("hyp/create-payment POST", res);
      assert.equal(res.status, 500);
      return { captures: [c], forced: expectCode(c, "internal", ["hyp/create-payment"], /Failed query: select/) };
    },
    // #9 campaign test call: LiveKit env missing at dial time.
    9: async () => {
      as(TENANT);
      installFakeDb((op) => {
        if (op.kind === "select" && op.table === "campaigns") {
          // The row's site: one whose agents need no fixed opening, so that the dial is reached.
          return [{ campaign: { id: CAMPAIGN, userId: TENANT, agentId: null, fromNumber: null, status: "draft" }, site: "reception" }];
        }
        if (op.kind === "select" && op.table === "phone_numbers") return [{ phoneNumber: "+972500000001", label: "Main" }];
        if (op.kind === "insert" && op.table === "campaign_contacts") return [{ id: "44444444-4444-4444-8444-444444444444" }];
        return undefined;
      });
      // A leads account holding sales (SITES_LIVE has leads): the tenant that reaches the call centre.
      userOverrides = { site: "leads", products: ["sales"] };
      const { POST } = await import("../../app/api/dashboard/campaigns/[id]/test-call/route");
      const res = await withEnv({ SITES_LIVE: "vox,leads" }, () => POST(req(`/api/dashboard/campaigns/${CAMPAIGN}/test-call`, { method: "POST", body: { phoneNumber: "+972500000002" } }), {
        params: Promise.resolve({ id: CAMPAIGN }),
      }));
      const c = await capture("campaigns test-call POST", res);
      assert.equal(res.status, 502);
      return { captures: [c], forced: expectCode(c, "dial_failed", ["campaigns/test-call"], /LIVEKIT|manquant/i) };
    },
    // #10 campaign import from a sheet: Google answers 403.
    10: async () => {
      as(TENANT);
      installFakeDb((op) => (op.kind === "select" && op.table === "campaigns" ? [{ id: CAMPAIGN }] : undefined));
      fakeFetch = googleFetch;
      userOverrides = { site: "leads", products: ["sales"] };
      const { POST } = await import("../../app/api/dashboard/campaigns/[id]/import/route");
      const res = await withEnv({ SITES_LIVE: "vox,leads" }, () =>
        POST(req(`/api/dashboard/campaigns/${CAMPAIGN}/import`, { method: "POST", body: { source: "sheets" } }), {
          params: Promise.resolve({ id: CAMPAIGN }),
        }),
      );
      const c = await capture("campaigns import POST", res);
      assert.equal(res.status, 422);
      return { captures: [c], forced: expectCode(c, "parse_failed", ["campaigns/import"], /Calendar API has not been used/) };
    },
    // #11 campaign learn: distillKnowledge catches everything itself, so the
    // route's catch is unreachable through a real failure (inventory: "practically
    // unreachable"). Forced by the only thing left that can throw there: a
    // malformed URL list item that makes the crawl reject synchronously is
    // caught too, so this path is source-pinned (see SOURCE_PINNED below).
    11: async () => ({ captures: [], forced: ["source-pinned"] }),
    // #12 number search: Twilio env missing.
    12: async () => {
      as(TENANT);
      installFakeDb();
      const { GET } = await import("../../app/api/onboarding/search/route");
      const res = await GET(req("/api/onboarding/search?country=IL&limit=5"));
      const c = await capture("onboarding/search GET", res);
      assert.equal(res.status, 500);
      assert.equal(c.bytes.trim(), '{"error":"number_search_failed"}', "code only");
      const ev = detailEvents();
      assert.equal(ev.length, 1);
      assert.match(String(ev[0].metadata.detail), /Twilio non configuré/, "the admin event keeps the detail");
      return { captures: [c], forced: ev.map((e) => String(e.metadata.route)) };
    },
    // #13 provision: (a) search fails (Twilio env), (b) the purchase fails (Twilio env), (c) the rollback (LiveKit env).
    13: async () => {
      as(TENANT);
      installFakeDb();
      const { POST } = await import("../../app/api/onboarding/provision/route");
      const caps: Capture[] = [];
      const a = await POST(req("/api/onboarding/provision", { method: "POST", body: { countryCode: "IL" } }));
      caps.push(await capture("provision: search", a));
      const b = await POST(req("/api/onboarding/provision", { method: "POST", body: { countryCode: "IL", phoneNumber: "+972500000001" } }));
      caps.push(await capture("provision: purchase", b));
      for (const c of caps) {
        assert.equal(c.status, 500, `${c.label}: the error path`);
        assert.equal(c.bytes.trim(), '{"error":"number_unavailable"}', `${c.label}: code only`);
      }
      // (c) the rollback: Twilio (faked: mock credentials, every request answered
      // in memory) sells the number, the LiveKit trunk step fails (no LIVEKIT_*
      // env), the number is released (faked) and the route answers.
      const twilioCalls: string[] = [];
      fakeFetch = (url, init) => {
        if (url.startsWith("https://api.twilio.com/")) {
          twilioCalls.push(`${init?.method ?? "GET"} ${url.replace(/Accounts\/[^/]+/, "Accounts/…")}`);
          if ((init?.method ?? "GET") === "POST") return Response.json({ sid: "PNmock0000", phone_number: "+972500000001", friendly_name: "mock" }, { status: 201 });
          return new Response(null, { status: 204 });
        }
        throw new Error(`outbound fetch blocked in the wire harness: ${url}`);
      };
      const c = await withEnv({ TWILIO_ACCOUNT_SID: "ACmock0000", TWILIO_AUTH_TOKEN: "mock-token", TWILIO_TRUNK_SID: "TKmock0000" }, () =>
        POST(req("/api/onboarding/provision", { method: "POST", body: { countryCode: "IL", phoneNumber: "+972500000001" } })),
      );
      const rbCap = await capture("provision: rollback", c);
      assert.equal(rbCap.status, 500, "provision: rollback, the error path");
      assert.equal(rbCap.bytes.trim(), '{"error":"number_unavailable"}', "provision: rollback, code only");
      assert.ok(twilioCalls.some((x) => x.startsWith("POST")) && twilioCalls.some((x) => x.startsWith("DELETE")), `bought then released (faked): ${twilioCalls.join(", ")}`);
      caps.push(rbCap);
      const ev = detailEvents();
      assert.deepEqual(ev.map((e) => e.metadata.route), ["onboarding/provision:search", "onboarding/provision:purchase", "onboarding/provision:rollback"]);
      assert.match(String(ev[2].metadata.detail), /LIVEKIT|manquant/i, "the rollback detail is kept for the admin");
      return { captures: caps, forced: ev.map((e) => String(e.metadata.route)) };
    },
    // #14 profile: a drizzle "Failed query" from the update.
    14: async () => {
      as(TENANT);
      installFakeDb((op) => {
        if (op.kind === "update" && op.table === "users") {
          throw fakeDb.drizzleQueryError('update "users" set "display_name" = $1 where "users"."id" = $2', ["Salon Mock", TENANT]);
        }
        return undefined;
      });
      const { POST } = await import("../../app/api/onboarding/profile/route");
      const res = await POST(req("/api/onboarding/profile", { method: "POST", body: { displayName: "Salon Mock" } }));
      const c = await capture("onboarding/profile POST", res);
      assert.equal(res.status, 500);
      assert.equal(c.bytes.trim(), '{"error":"internal"}', "code only");
      const ev = detailEvents();
      assert.equal(ev.length, 1);
      assert.match(String(ev[0].metadata.detail), /Failed query: update "users"/, "the admin event keeps the SQL detail");
      return { captures: [c], forced: ev.map((e) => String(e.metadata.route)) };
    },
    // #15 Google OAuth callback: the code exchange fails (Google error) → redirect.
    15: async () => {
      as(TENANT);
      installFakeDb();
      fakeFetch = (url) => {
        if (url.includes("oauth2.googleapis.com/token")) {
          return Response.json(
            { error: "invalid_grant", error_description: "Bad Request: the OAuth code was already redeemed (GOOGLE_CLIENT_SECRET)" },
            { status: 400 },
          );
        }
        return googleFetch(url);
      };
      const { GET } = await import("../../app/api/onboarding/google/callback/route");
      const state = Buffer.from(JSON.stringify({ uid: TENANT, n: "nonce", rt: "/dashboard/clients" })).toString("base64url");
      const res = await GET(req(`/api/onboarding/google/callback?code=mock-code&state=${state}`, { headers: { host: "localhost:3000" } }));
      const c = await capture("google/callback GET (Location)", res);
      const loc = res.headers.get("location") ?? "";
      assert.ok(res.status >= 300 && res.status < 400, `a redirect (got ${res.status}: ${c.bytes.slice(0, 200)})`);
      const u = new URL(loc);
      assert.equal(u.searchParams.get("google"), "error", "google=error kept");
      assert.equal(u.searchParams.get("msg"), null, "no msg parameter");
      assert.equal(u.pathname, "/dashboard/clients");
      const ev = detailEvents();
      assert.equal(ev.length, 1);
      assert.match(String(ev[0].metadata.detail), /invalid_grant/, "the admin event keeps Google's text");
      return { captures: [c], forced: ev.map((e) => String(e.metadata.route)) };
    },
    // #16 the developer console: stored events carrying upstream text, read by the tenant.
    16: async () => {
      const now = new Date("2030-01-01T10:00:00Z");
      const rows = [
        { id: "e1", level: "error", source: "summary", event: "summary_failed", message: "Résumé échoué : OPENAI_API_KEY manquante pour le résumé", metadata: { error: "OpenAI summary: 401 Incorrect API key provided: sk-proj-abc" }, userId: TENANT, createdAt: now },
        { id: "e2", level: "error", source: "calendar", event: "book_failed", message: "Provision rollback : Vérifie LIVEKIT_INBOUND_TRUNK_SID", metadata: { error: "LIVEKIT_URL manquant" }, userId: TENANT, createdAt: now },
        { id: "e3", level: "warn", source: "web", event: "welcome_email_failed", message: "Envoi welcome email échoué : resend: invalid api key", metadata: { error: "Resend API key invalid" }, userId: TENANT, createdAt: now },
        { id: "e4", level: "error", source: "web", event: "safe_error_detail", message: "onboarding/profile: internal — Failed query: update \"users\" set …", metadata: { detail: "Failed query: update \"users\"" }, userId: TENANT, createdAt: now },
        { id: "e5", level: "info", source: "agent", event: "call_started", message: "Appel démarré", metadata: { roomName: "room-1" }, userId: TENANT, createdAt: now },
      ];
      const { GET } = await import("../../app/api/dashboard/events/route");
      const answer: Answer = (op) => (op.kind === "select" && op.table === "events" ? rows.map((r) => ({ ...r, createdAt: new Date(r.createdAt) })) : undefined);
      as(TENANT);
      installFakeDb(answer);
      const tenant = await GET(req("/api/dashboard/events"));
      const tc = await capture("events GET (tenant)", tenant);
      const tBody = JSON.parse(tc.bytes.slice(tc.bytes.indexOf("\n") + 1)) as { events: Array<{ id: string; message: string; metadata: unknown }> };
      const byId = new Map(tBody.events.map((e) => [e.id, e]));
      for (const id of ["e1", "e2"]) {
        assert.equal(byId.get(id)?.message, "Erreur interne (détail réservé à l'administration)", `${id}: the tenant sees the fixed sentence`);
        assert.deepEqual(byId.get(id)?.metadata, {}, `${id}: no metadata for the tenant`);
      }
      // W2 b: welcome_email_failed is admin since the allow-list review (our e-mail supplier): not returned at all.
      assert.equal(byId.has("e3"), false, "e3 (admin since W2): never reaches the tenant");
      assert.equal(byId.has("e4"), false, "the admin-only detail event never reaches the tenant");
      assert.equal(byId.get("e5")?.message, "Appel démarré", "an info row is unchanged");
      // The admin viewing the same tenant keeps the raw text.
      as(ADMIN);
      installFakeDb(answer);
      const admin = await GET(req(`/api/dashboard/events?asUserId=${TENANT}`));
      const ab = await admin.text();
      assert.match(ab, /OPENAI_API_KEY manquante/, "admin: raw message kept");
      assert.match(ab, /safe_error_detail/, "admin: the detail event is listed");
      return { captures: [tc], forced: ["tenant read of stored error events"] };
    },
    // #17-#19: warn events stored with upstream / exception text, read by the tenant.
    17: () => storedOurs({ id: "l1", level: "warn", source: "sync", event: "loyalty_sync_failed", message: "Loyalty sync x: Google Sheets API error: The caller does not have permission (GOOGLE_CLIENT_SECRET)", metadata: { ok: false, reason: "Google Sheets API error: TWILIO_AUTH_TOKEN" } }),
    18: () => storedOurs({ id: "g1", level: "warn", source: "agent", event: "greeting_prerender_failed", message: "Lecture opener pré-généré échouée : OpenAI TTS 500 at /app/lib/tts.ts:12", metadata: {} }),
    19: () => storedOurs({ id: "t1", level: "warn", source: "agent", event: "call_transfer", message: "Call transfer failed: LiveKit SIP REFER 503 (LIVEKIT_OUTBOUND_TRUNK_SID)", metadata: { ok: false, reason: "caller asked", error: "LiveKit SIP REFER 503 twilio" } }),
  };

  /** One stored "ours" event read through the real events route: tenant → the fixed sentence, admin → raw. */
  const { isAdminOnlyEvent } = await import("../../lib/engine-visibility");
  async function storedOurs(row: { id: string; level: string; source: string; event: string; message: string; metadata: Record<string, unknown> }): Promise<Outcome> {
    const { GET } = await import("../../app/api/dashboard/events/route");
    const stored = [{ ...row, userId: TENANT, createdAt: new Date("2030-01-01T10:00:00Z") }];
    const answer: Answer = (op) => (op.kind === "select" && op.table === "events" ? stored.map((r) => ({ ...r })) : undefined);
    as(TENANT);
    installFakeDb(answer);
    const c = await capture(`events GET (tenant, ${row.event})`, await GET(req("/api/dashboard/events")));
    const body = JSON.parse(c.bytes.slice(c.bytes.indexOf("\n") + 1)) as { events: Array<{ id: string; message: string; metadata: unknown }> };
    if (isAdminOnlyEvent(row.event)) {
      // W2 b: admin since the allow-list review: the tenant's read does not return it at all.
      assert.equal(body.events.length, 0, `${row.event}: admin, never returned to the tenant`);
    } else {
      assert.equal(body.events.length, 1);
      assert.equal(body.events[0].message, "Erreur interne (détail réservé à l'administration)", `${row.event}: the fixed sentence`);
      assert.deepEqual(body.events[0].metadata, {}, `${row.event}: no metadata`);
    }
    as(ADMIN);
    installFakeDb(answer);
    const admin = await (await GET(req(`/api/dashboard/events?asUserId=${TENANT}`))).text();
    assert.ok(admin.includes(JSON.stringify(row.message).slice(1, 30)), `${row.event}: the admin keeps the raw text`);
    return { captures: [c], forced: [`stored ${row.event} with upstream text`] };
  }

  // Paths whose error branch no real failure reaches (the route's catch is
  // dead code today): pinned by their source instead. Still a known failure:
  // the leaking expression is there; when it goes, this pin fails.
  // `fixedShape` (W2): the fixed route must send its code through
  // lib/api/safe-error.ts; when that line goes, the pin fails.
  const SOURCE_PINNED: Record<number, { file: string; leak: RegExp; fixedShape: RegExp }> = {
    11: {
      file: "app/api/dashboard/campaigns/learn/route.ts",
      leak: /detail:\s*e instanceof Error \? e\.message/,
      fixedShape: /return safeErrorResponse\(\{ code: "scan_error", route: "campaigns\/learn", error: e,/,
    },
  };

  const { readFileSync } = await import("node:fs");

  // ── Source scan: no 17th path ─────────────────────────────────────────
  {
    const { scanSources, assertScanRead } = await import("./helpers/source-scan");
    const { leakingResponses, tenantReachable } = await import("./helpers/wire-source-scan");
    // The scanner catches every shape the inventory found (synthetic routes).
    const shapes: Array<[string, string]> = [
      ["direct", "try { x() } catch (e) { return NextResponse.json({ error: e instanceof Error ? e.message : 'x' }, { status: 500 }); }"],
      ["via variable", "catch (e) { const msg = (e as Error).message; return NextResponse.json({ error: msg }); }"],
      ["template", "catch (err) { const msg = err instanceof Error ? err.message : ''; return NextResponse.json({ error: `Échec : ${msg}` }); }"],
      ["redirect", "catch (e) { const msg = e instanceof Error ? e.message : 'x'; return redirectTo(backWith(`google=error&msg=${encodeURIComponent(msg)}`)); }"],
      ["upstream body", "const body = await res.text(); return Response.json({ detail: body }, { status: 502 });"],
      ["String(e)", "catch (e) { return NextResponse.json({ error: String(e) }); }"],
    ];
    for (const [label, src] of shapes) assert.equal(leakingResponses(src).length, 1, `scanner catches the ${label} shape`);
    assert.equal(leakingResponses("catch (e) { console.error(e.message); return NextResponse.json({ error: 'internal' }, { status: 500 }); }").length, 0, "a log-only message is not a hit");

    const scan = scanSources(["app/api"], { ext: /^route\.ts$/ });
    assertScanRead(scan, "wire source scan", {
      minFiles: 100,
      sentinels: ["app/api/onboarding/search/route.ts", "app/api/calendar/find/route.ts", "app/api/dashboard/events/route.ts"],
    });
    const inventoryFiles = new Map(WIRE_INVENTORY.flatMap((e) => e.files.map((f) => [f, e] as const)));
    const flagged = new Map<string, string>();
    for (const f of scan.files) {
      const t = scan.text.get(f) ?? "";
      if (!tenantReachable(f, t)) continue;
      const hits = leakingResponses(t);
      if (hits.length) flagged.set(f, hits.map((h) => `:${h.line} ${h.snippet}`).join(" | "));
    }
    const seventeenth = [...flagged.keys()].filter((f) => !inventoryFiles.has(f));
    assert.deepEqual(seventeenth, [], `a tenant-reachable route sends exception / upstream text and is not in the wire inventory: ${seventeenth.map((f) => `${f}${flagged.get(f)}`).join("; ")}`);
    const fixedButFlagged = [...flagged.keys()].filter((f) => inventoryFiles.get(f)?.status === "fixed");
    assert.deepEqual(fixedButFlagged, [], `a FIXED path sends exception text again: ${fixedButFlagged.map((f) => `${f}${flagged.get(f)}`).join("; ")}`);
    // Sensitivity on the real tree: every known failure it can see by shape is
    // seen (an empty list since W2; the synthetic shapes above prove the sensor).
    for (const f of WIRE_INVENTORY.filter((e) => e.status === "known_failure").flatMap((e) => e.files)) {
      assert.ok(flagged.has(f), `the scanner still sees the known failure ${f}`);
    }
    console.log(`ok   source scan: ${scan.files.length} route files, ${flagged.size} flagged, all in the inventory; no 17th path`);
  }

  // PROBE FIRST for the stored-event paths (#16-#19, W2 c): through the REAL
  // events route, a planted word on a row the tenant reads unchanged (an
  // info-level call_started) IS on the tenant's wire and IS caught.
  {
    const { GET } = await import("../../app/api/dashboard/events/route");
    const stored = [{ id: "p1", level: "info", source: "agent", event: "call_started", message: `Appel démarré ${PLANTED.text}`, metadata: {}, userId: TENANT, createdAt: new Date("2030-01-01T10:00:00Z") }];
    as(TENANT);
    installFakeDb((op) => (op.kind === "select" && op.table === "events" ? stored.map((r) => ({ ...r })) : undefined));
    const c = await capture("events GET (tenant, probe)", await GET(req("/api/dashboard/events")));
    assert.ok((wireWords(c.bytes) as string[]).includes(PLANTED.label), `probe: the events read carries a planted word to the sensor: ${c.bytes.slice(0, 200)}`);
    probes++;
  }

  const results: string[] = [];
  let failures = 0;
  for (const entry of WIRE_INVENTORY) {
    const pinned = SOURCE_PINNED[entry.n];
    let words: string[] = [];
    let detail = "";
    try {
      if (pinned) {
        const src = readFileSync(path.join(ROOT, pinned.file), "utf8");
        const leaks = pinned.leak.test(src);
        words = leaks ? ["(source) e.message in the response"] : [];
        if (entry.status === "fixed") assert.match(src, pinned.fixedShape, `#${entry.n}: the fixed shape is in ${pinned.file}`);
        detail = "source-pinned";
      } else {
        fakeFetch = (url) => {
          blocked.push(`fetch:${url}`);
          throw new Error(`outbound fetch blocked in the wire harness: ${url}`);
        };
        userOverrides = {};
        const out = await RUN[entry.n]();
        assert.ok(out.captures.length > 0, `#${entry.n}: nothing captured`);
        for (const c of out.captures) {
          await probeCapture(c);
          const w = wireWords(c.bytes) as string[];
          words.push(...w.map((x) => `${c.label}: ${x}`));
        }
        detail = `${out.forced.join(", ")} | ${out.captures.map((c) => `${c.label} ${c.status}`).join("; ")}`;
        if (process.env.WIRE_DEBUG) for (const c of out.captures) console.log(`#${entry.n} ${c.label}: ${c.bytes.slice(0, 400)}`);
      }
      const leaks = words.length > 0;
      if (entry.status === "fixed") {
        assert.ok(!leaks, `#${entry.n} (fixed) leaks: ${words.join(" | ")}`);
        results.push(`ok   #${entry.n} fixed: no listed word on the wire (${detail})`);
      } else {
        assert.ok(
          leaks,
          `#${entry.n} is a KNOWN FAILURE that no longer leaks: move it to "fixed" in scripts/tests/helpers/wire-inventory.ts (${entry.where}) [${detail}]`,
        );
        results.push(`known #${entry.n} still leaks (${[...new Set(words.map((w) => w.split(": ").pop()))].slice(0, 6).join(", ")}) [${detail}]`);
      }
    } catch (e) {
      failures++;
      results.push(`FAIL #${entry.n}: ${e instanceof Error ? e.stack ?? e.message : String(e)}`);
    }
  }
  // ── /api/realtime/catalog is admin-only (W1 (d)) ─────────────────────
  {
    const { GET } = await import("../../app/api/realtime/catalog/route");
    let openaiCalls = 0;
    fakeFetch = (url) => {
      if (url.includes("/models")) openaiCalls++;
      throw new Error(`outbound fetch blocked in the wire harness: ${url}`);
    };
    as(null);
    installFakeDb();
    const out = await GET();
    assert.equal(out.status, 401, "catalog: signed out → 401");
    assert.deepEqual(await out.json(), { error: "unauthorized" });
    as(TENANT);
    installFakeDb();
    const ten = await GET();
    assert.equal(ten.status, 403, "catalog: tenant → 403");
    const tenBytes = await ten.text();
    assert.equal(tenBytes, '{"error":"forbidden"}', "catalog: the tenant gets no supplier / model word");
    await probeCapture({ label: "catalog (tenant)", status: ten.status, bytes: `\n${tenBytes}` });
    assert.deepEqual(wireWords(tenBytes), []);
    assert.equal(openaiCalls, 0, "catalog: nothing fetched for a refused caller");
    as(ADMIN);
    installFakeDb();
    const adm = await GET();
    assert.equal(adm.status, 200, "catalog: admin → 200");
    const body = (await adm.json()) as { models: Array<{ provider: string }>; source: string };
    assert.ok(body.models.some((m) => m.provider === "openai"), "catalog: the admin gets the models (fallback list, no key in the harness)");
    results.push("ok   catalog: signed out 401, tenant 403 (no word), admin 200");
  }

  // ── Worker intake (app/api/events): an unknown name is stored admin-only ──
  {
    const { POST } = await import("../../app/api/events/route");
    const { GET } = await import("../../app/api/dashboard/events/route");
    as(null);
    installFakeDb();
    const post = (event: string) =>
      withEnv({ INTERNAL_SECRET: "mock-internal-secret" }, () =>
        POST(req("/api/events", { method: "POST", headers: { "x-internal-secret": "mock-internal-secret" }, body: { source: "agent", event, message: "m", userId: TENANT, metadata: { callId: "c1" } } })),
      );
    assert.equal((await post("worker_brand_new_thing")).status, 200);
    assert.equal((await post("call_started")).status, 200);
    const inserted = fakeDb
      .fakeDbOps()
      .filter((o) => o.kind === "insert" && o.table === "events")
      .map((o) => o.values as { event: string; metadata: Record<string, unknown> });
    assert.deepEqual(inserted.map((v) => v.event), ["worker_event_unclassified", "call_started"], "unknown → the admin-only wrapper; known → as posted");
    assert.equal(inserted[0].metadata.originalEvent, "worker_brand_new_thing", "the original name kept for the admin");
    // Read back through the real events route.
    const rows = inserted.map((v, i) => ({ id: `w${i}`, level: "info", source: "agent", event: v.event, message: "m", metadata: v.metadata, userId: TENANT, createdAt: new Date("2030-01-01T10:00:00Z") }));
    const answer: Answer = (op) => (op.kind === "select" && op.table === "events" ? rows.map((r) => ({ ...r })) : undefined);
    as(TENANT);
    installFakeDb(answer);
    const t = (await (await GET(req("/api/dashboard/events"))).json()) as { events: Array<{ event: string }> };
    assert.deepEqual(t.events.map((e) => e.event), ["call_started"], "tenant: the unknown worker event never returned");
    as(ADMIN);
    installFakeDb(answer);
    const a = await (await GET(req(`/api/dashboard/events?asUserId=${TENANT}`))).text();
    assert.match(a, /worker_event_unclassified/);
    assert.match(a, /worker_brand_new_thing/, "admin: sees it with the original name");
    results.push("ok   intake: unknown worker name stored as worker_event_unclassified (admin sees it, tenant never)");
  }

  // ── W2 b: the tenant's events read is an ALLOW-LIST (real route) ───────
  // Rows planted on the tenant's own account: a name never seen, admin names
  // (one moved by W2's review, one from W1), and tenant names. Only the
  // tenant names come back; the admin reading the same account gets all.
  {
    const { GET } = await import("../../app/api/dashboard/events/route");
    const at = new Date("2030-01-01T10:00:00Z");
    const stored = [
      { id: "b1", level: "info", source: "web", event: "brand_new_web_event", message: "never classified", metadata: {}, userId: TENANT, createdAt: at },
      { id: "b2", level: "info", source: "agent", event: "chatctx_snapshot", message: "ChatCtx", metadata: { systemPrompt: "instructions" }, userId: TENANT, createdAt: at },
      { id: "b3", level: "error", source: "web", event: "safe_error_detail", message: "x", metadata: {}, userId: TENANT, createdAt: at },
      { id: "b4", level: "info", source: "calendar", event: "book_success", message: "RDV créé", metadata: {}, userId: TENANT, createdAt: at },
      { id: "b5", level: "info", source: "agent", event: "call_started", message: "Appel démarré", metadata: {}, userId: TENANT, createdAt: at },
    ];
    const answer: Answer = (op) => (op.kind === "select" && op.table === "events" ? stored.map((r) => ({ ...r })) : undefined);
    as(TENANT);
    installFakeDb(answer);
    const t = (await (await GET(req("/api/dashboard/events"))).json()) as { events: Array<{ id: string }> };
    // Probe first: the tenant names planted ARE returned by the same read.
    assert.deepEqual(t.events.map((e) => e.id).sort(), ["b4", "b5"], "tenant: only the names classified tenant");
    as(ADMIN);
    installFakeDb(answer);
    const a = (await (await GET(req(`/api/dashboard/events?asUserId=${TENANT}`))).json()) as { events: Array<{ id: string }> };
    assert.deepEqual(a.events.map((e) => e.id).sort(), ["b1", "b2", "b3", "b4", "b5"], "admin: every row");
    results.push("ok   W2 b: events read is an allow-list (unknown / admin names never reach the tenant; the admin sees all)");
  }


  // The calendar read fails with a structured Google error; the stored
  // tenant_sync_errors row carries `outcome` from its status / reason code, and
  // the tenant's read shows only that (planted words in Google's message never
  // reach it). The API disabled in OUR project → "unknown" → the fixed sentence.
  {
    const { GET: cron } = await import("../../app/api/cron/sync-tenants/route");
    const { GET } = await import("../../app/api/dashboard/events/route");
    const googleError = (status: number, reason: string, apiStatus: string): FakeFetch => (url) => {
      if (url.includes("oauth2.googleapis.com/token")) return Response.json({ access_token: "ya29.mock-access", expires_in: 3600, token_type: "Bearer" });
      if (url.includes("googleapis.com")) {
        return Response.json(
          { error: { code: status, status: apiStatus, message: "Requested entity was not found. GOOGLE_CLIENT_SECRET quota invalid_grant", errors: [{ reason, message: "planted" }] } },
          { status },
        );
      }
      throw new Error(`outbound fetch blocked in the wire harness: ${url}`);
    };
    for (const [label, ff, outcome, theirs, line] of [
      ["deleted calendar (404 notFound)", googleError(404, "notFound", "NOT_FOUND"), "calendar_not_found", true, "calendar_not_found (404 notFound)"],
      ["API disabled in our project (403 accessNotConfigured)", googleError(403, "accessNotConfigured", "PERMISSION_DENIED"), "unknown", false, "unknown (403 accessNotConfigured)"],
    ] as const) {
      as(null);
      // The cron's list: its only string param is the vox try account's id (#669, notTryAccount).
      installFakeDb((op) =>
        op.kind === "select" && op.table === "users" && op.where.length === 1 && op.where[0] === "a2b4859d-a560-4d05-a9c4-d543b61f4f65"
          ? [{ id: TENANT, email: "tenant@example.test" }]
          : undefined,
      );
      fakeFetch = ff;
      const res = await withEnv({ INTERNAL_SECRET: "mock-internal-secret" }, () => cron(req("/api/cron/sync-tenants", { headers: { "x-internal-secret": "mock-internal-secret" } })));
      assert.equal(res.status, 200, `cron sync-tenants (${label})`);
      // Its caller prints the answer in its own logs: counts only, no account, no Google text.
      const { elapsedMs, ...answered } = (await res.json()) as Record<string, unknown>;
      assert.equal(typeof elapsedMs, "number");
      assert.deepEqual(answered, {
        ok: true,
        tenantsTotal: 1,
        totalScanned: 0,
        totalInserted: 0,
        totalUpdated: 0,
        totalSkipped: 0,
        totalErrors: 1,
        notSynced: { noGoogle: 0, noSheet: 0, failed: 1 },
        loyalty: { synced: 0, noGoogle: 0, failed: 1, upserted: 0, cancelled: 0 },
      });
      const stored = fakeDb
        .fakeDbOps()
        .filter((o) => o.kind === "insert" && o.table === "events")
        .map((o) => o.values as { event: string; level: string; message: string; metadata: Record<string, unknown>; userId: string })
        .filter((v) => v.event === "tenant_sync_errors");
      assert.equal(stored.length, 1, `${label}: one tenant_sync_errors row (got ${stored.length})`);
      assert.equal(stored[0].metadata.outcome, outcome, `${label}: outcome classified at the source`);
      assert.deepEqual(stored[0].metadata.errors, [`events.list: ${line}`], `${label}: the step and its closed codes`);
      // Every row the run wrote (the visits' one included): none of Google's text.
      const written = JSON.stringify(fakeDb.fakeDbOps().filter((o) => o.kind === "insert" && o.table === "events").map((o) => o.values));
      assert.ok(written.includes(`calendar_fetch_failed: ${line}`), `${label}: the visits' row is there, with the codes`);
      assert.ok(!/Requested entity|planted|GOOGLE_CLIENT_SECRET/.test(written), `${label}: no Google text stored: ${written}`);
      const rows = stored.map((v, i) => ({ id: `s${i}`, level: v.level, source: "sync", event: v.event, message: v.message, metadata: v.metadata, userId: TENANT, createdAt: new Date("2030-01-01T10:00:00Z") }));
      const answer: Answer = (op) => (op.kind === "select" && op.table === "events" ? rows.map((r) => ({ ...r })) : undefined);
      as(TENANT);
      installFakeDb(answer);
      const c = await capture(`events GET (tenant, tenant_sync_errors ${outcome})`, await GET(req("/api/dashboard/events")));
      const body = JSON.parse(c.bytes.slice(c.bytes.indexOf("\n") + 1)) as { events: Array<{ message: string; metadata: unknown }> };
      assert.equal(body.events.length, 1);
      if (theirs) {
        assert.deepEqual(body.events[0].metadata, { outcome }, `${label}: the tenant gets outcome only`);
        assert.ok(body.events[0].message.endsWith(outcome), `${label}: the rebuilt line: ${body.events[0].message}`);
      } else {
        assert.equal(body.events[0].message, "Erreur interne (détail réservé à l'administration)", `${label}: ours → the fixed sentence`);
        assert.deepEqual(body.events[0].metadata, {});
      }
      await probeCapture(c);
      assert.deepEqual(wireWords(c.bytes), [], `${label}: no listed word on the tenant's wire`);
      results.push(`ok   W2 c: tenant_sync_errors (${label}) → outcome ${outcome}, tenant ${theirs ? "sees { outcome }" : "sees the fixed sentence"}`);
    }
  }

  for (const r of results) console.log(r);
  assert.equal(failures, 0, `${failures} wire path(s) failed`);
  const counts = { fixed: WIRE_INVENTORY.filter((e) => e.status === "fixed").length, known: WIRE_INVENTORY.filter((e) => e.status === "known_failure").length };
  assert.equal(WIRE_INVENTORY.length, 19, "the inventory lists 19 paths");
  assert.ok(probes >= 25, `only ${probes} probes ran`);
  console.log(`wire-words: ${counts.fixed} fixed, ${counts.known} known failures, ${probes} probes caught their planted word, ${blocked.length} blocked outbound request(s)`);
  // Every upstream went through the in-memory fakes: no socket was ever asked for.
  assert.deepEqual(blocked.filter((b) => !b.startsWith("fetch:")), [], "no http(s) socket opened outside the fakes");
}

if (process.env.WIRE_HARNESS_CHILD === "1") {
  child()
    .then(() => process.exit(0))
    .catch((e) => {
      console.error(e);
      process.exit(1);
    });
}
