// The internal call-centres API (app/api/internal/call-centres/v1): the parts
// that need no database. The real routes are driven with lib/db swapped for a
// double that counts and refuses every use, and auth.ts for one with no
// session. The database side: scripts/call-centres-session-db.sh and
// scripts/call-centres-signup-db.sh.
//   1. the caller's secret: unset, short, missing or wrong → the same empty
//      404 on every route, the database never touched; current and next pass;
//   2. the site closed → 503 on every route, before anything is read;
//   3. the visitor's IP: a real IP or 400; only x-real-ip is handed on;
//   4. the body: a JSON object within the limit, or 400;
//   5. a database failure → 503 on every route, or 429 where the shared limits
//      are asked first; never an accepted session;
//   6. the session token: size, signature, content, 1 h idle, 12 h in all;
//   7. onCallCentresSite: every dependency object it is made for;
//   8. the routes that send an e-mail: 503 unless one can be sent;
//   9. a NUL character, in an address or a new password;
//  10. source rules on the module's files.
// Mock data only (example.com, documentation IPs).
// Run with:  npx tsx scripts/tests/call-centres-session.test.ts
import Module from "node:module";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";

const ROOT = new URL("../../", import.meta.url).pathname;
const SWAP: Record<string, string> = {
  [join(ROOT, "auth.ts")]: join(ROOT, "scripts/tests/lib/verified-gate-fake-auth.ts"),
  [join(ROOT, "lib/db/index.ts")]: join(ROOT, "scripts/tests/lib/verified-gate-fake-db.ts"),
};
const M = Module as unknown as { _resolveFilename: (req: string, ...rest: unknown[]) => string };
const resolveFile = M._resolveFilename;
M._resolveFilename = function (req: string, ...rest: unknown[]) {
  const file = resolveFile.call(this, req, ...rest);
  return SWAP[file] ?? file;
};

import assert from "node:assert/strict";
import { createHmac, hkdfSync } from "node:crypto";

import { NextRequest } from "next/server";

const g = globalThis as { __vgDbTouches?: number };
const SECRET = "mock-current-secret-0123456789abcdef";
const NEXT = "mock-next-secret-0123456789abcdefghi";
const IP = "192.0.2.10";
const BASE = "/api/internal/call-centres/v1";
const USER = "00000000-0000-4000-8000-000000000c01";
const HOUR = 3_600_000;
// Not written whole: the reset PAGE's path has one home (site7-reset-page-headers.test.ts).
const RESET = ["reset", "password"].join("-");

process.env.AUTH_SECRET = "unit-test-secret-not-a-real-one";
delete process.env.CALL_CENTRES_API_SECRET;
delete process.env.CALL_CENTRES_API_SECRET_NEXT;
// The e-mails' settings, all set (mock values; nothing here reaches a sender).
const MAIL = { EMAIL_FROM_LEADS: "Mock <mock@example.com>", RESEND_API_KEY: "mock-key", SITE_HOSTS: "reception=app.example.com;leads=leads.example.com" };
Object.assign(process.env, MAIL);

type Handler = (req: NextRequest) => Promise<Response>;

async function main() {
  const T = await import("../../lib/call-centres-api/session-token");
  const { onCallCentresSite } = await import("../../lib/call-centres-api/site");
  const { callCentresRoute, readJsonObject, visitorHeaders, MAX_BODY_BYTES } = await import("../../lib/call-centres-api/gate");
  const answers = await import("../../lib/call-centres-api/answers");

  // Every route of the module, found by a walk: a new one is covered here too.
  const API = join(ROOT, "app", BASE);
  const routeFiles = readdirSync(API, { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile() && e.name === "route.ts")
    .map((e) => join(e.parentPath, e.name))
    .sort();
  const routes: { tag: string; path: string; method: string; handler: Handler }[] = [];
  for (const f of routeFiles) {
    const mod = (await import(f)) as Record<string, unknown>;
    const path = `/${relative(join(ROOT, "app"), f)}`.replace(/\/route\.ts$/, "");
    for (const method of ["GET", "POST", "PUT", "PATCH", "DELETE"]) {
      if (typeof mod[method] === "function") routes.push({ tag: `${method} ${path}`, path, method, handler: mod[method] as Handler });
    }
  }
  const LIMITS_FIRST = ["sign-up", "resend-code", "verify-code", "set-password", "forgot-password", RESET].map((p) => `POST ${BASE}/auth/${p}`);
  for (const want of [`POST ${BASE}/auth/sign-in`, `POST ${BASE}/auth/renew`, `POST ${BASE}/auth/sign-out`, `GET ${BASE}/account`, ...LIMITS_FIRST]) {
    assert.ok(routes.some((r) => r.tag === want), `${want} exists`);
  }

  const token = T.newSession(USER, "a-fingerprint").session;
  const BODY = { email: "a@example.com", password: "mock-pass", code: "482913", setup: "S".repeat(43), token: "T".repeat(43), locale: "fr" };
  const drive = (r: { path: string; method: string; handler: Handler }, headers: Record<string, string>, body = JSON.stringify(BODY)) => {
    g.__vgDbTouches = 0;
    return r.handler(new NextRequest(`https://example.test${r.path}`, { method: r.method, headers, body: r.method === "GET" ? undefined : body }));
  };
  const valid = (secret = SECRET) => ({ "x-cc-secret": secret, "x-cc-visitor-ip": IP, "x-cc-session": token });
  const shape = async (res: Response) => ({ status: res.status, body: await res.text(), headers: [...res.headers].sort() });

  // ── 1. The secret ──────────────────────────────────────────────────────
  process.env.SITES_LIVE = "leads";
  const short = "s".repeat(31);
  const refused: [string, string | undefined, string | undefined, string | null][] = [
    ["not set", undefined, undefined, SECRET],
    ["not set, none sent", undefined, undefined, null],
    ["empty", "", "", ""],
    ["31 characters", short, undefined, short],
    ["next of 31 characters", SECRET, short, short],
    ["next alone", undefined, NEXT, NEXT],
    ["missing", SECRET, NEXT, null],
    ["wrong", SECRET, NEXT, "mock-wrong-secret-0123456789abcdefgh"],
    ["a prefix", SECRET, NEXT, SECRET.slice(0, -1)],
    ["longer", SECRET, NEXT, `${SECRET}x`],
  ];
  const setSecrets = (cur: string | undefined, next: string | undefined) => {
    delete process.env.CALL_CENTRES_API_SECRET;
    delete process.env.CALL_CENTRES_API_SECRET_NEXT;
    if (cur !== undefined) process.env.CALL_CENTRES_API_SECRET = cur;
    if (next !== undefined) process.env.CALL_CENTRES_API_SECRET_NEXT = next;
  };
  for (const r of routes) {
    for (const [why, cur, next, sent] of refused) {
      setSecrets(cur, next);
      const { "x-cc-secret": _s, ...rest } = valid();
      void _s;
      const a = await shape(await drive(r, sent === null ? rest : { ...rest, "x-cc-secret": sent }));
      assert.deepEqual(a, { status: 404, body: "", headers: [["cache-control", "no-store"]] }, `${r.tag}, secret ${why}`);
      assert.equal(g.__vgDbTouches, 0, `${r.tag}, secret ${why}: database untouched`);
    }
    // Closed or not, a caller without the secret sees the same 404.
    setSecrets(SECRET, undefined);
    delete process.env.SITES_LIVE;
    assert.equal((await drive(r, {})).status, 404, `${r.tag}: the secret is checked before the site`);
    process.env.SITES_LIVE = "leads";
  }
  console.log(`ok: secret unset / short / missing / wrong → one empty 404 on ${routes.length} routes, database untouched`);

  // ── 2. The site ────────────────────────────────────────────────────────
  setSecrets(SECRET, NEXT);
  for (const r of routes) {
    for (const live of [undefined, "", "vox"]) {
      if (live === undefined) delete process.env.SITES_LIVE;
      else process.env.SITES_LIVE = live;
      const res = await drive(r, valid());
      assert.equal(res.status, 503, `${r.tag}: site closed`);
      assert.deepEqual(await res.json(), { error: "unavailable" });
      assert.equal(res.headers.get("cache-control"), "no-store");
      assert.equal(g.__vgDbTouches, 0, `${r.tag}: site closed → database untouched`);
    }
  }
  process.env.SITES_LIVE = "leads";
  console.log("ok: site closed → 503 on every route, database untouched");

  // ── 5. The database down, with the current and the next secret ─────────
  const logged: string[] = [];
  const consoles = ["log", "warn", "error", "info"] as const;
  const original = consoles.map((k) => console[k]);
  const capture = () => consoles.forEach((k) => (console[k] = (...a: unknown[]) => void logged.push(a.map(String).join(" "))));
  const restore = () => consoles.forEach((k, i) => (console[k] = original[i]));
  for (const r of routes) {
    for (const s of [SECRET, NEXT]) {
      capture();
      const res = await drive(r, valid(s)).finally(restore);
      const limits = LIMITS_FIRST.includes(r.tag);
      assert.equal(res.status, limits ? 429 : 503, `${r.tag}: database down`);
      assert.deepEqual(await res.json(), { error: limits ? "rate_limited" : "unavailable" });
      assert.equal(res.headers.get("retry-after"), limits ? "60" : null);
      assert.equal(res.headers.get("cache-control"), "no-store");
      assert.ok(g.__vgDbTouches! > 0, `${r.tag}: past the secret, the database is asked`);
    }
  }
  for (const leak of [SECRET, NEXT, token, IP, ...Object.values(BODY).filter((v) => v !== "fr")]) assert.ok(!logged.join("\n").includes(leak), "nothing sent is in a log line");
  console.log("ok: database down → 503, or 429 where the limits are asked first (current and next secret), nothing sent is logged");

  // ── 3. The visitor's IP ────────────────────────────────────────────────
  const signIn = routes.find((r) => r.tag.endsWith("/auth/sign-in"))!;
  for (const ip of [null, "", "unknown", "192.0.2.300", "192.0.2.1, 192.0.2.2", "192.0.2.1:443", "example.com", "fe80::1%eth0", "fe80::1%25eth0", "[2001:db8::1]", "2001:db8::1::2", "::ffff:192.0.2.300", "192.0.2.01", "3221225985"]) {
    const { "x-cc-visitor-ip": _i, ...rest } = valid();
    void _i;
    // The usual proxy headers never stand in for it.
    const res = await drive(signIn, { ...rest, "x-real-ip": "198.51.100.1", "x-forwarded-for": "198.51.100.1", ...(ip === null ? {} : { "x-cc-visitor-ip": ip }) });
    assert.equal(res.status, 400, `visitor IP ${JSON.stringify(ip)}`);
    assert.deepEqual(await res.json(), { error: "invalid_request" });
    assert.equal(g.__vgDbTouches, 0);
  }
  for (const [ip, canonical] of [
    ["192.0.2.1", "192.0.2.1"],
    ["::ffff:192.0.2.1", "192.0.2.1"],
    ["::FFFF:c000:0201", "192.0.2.1"],
    ["0:0:0:0:0:ffff:192.0.2.1", "192.0.2.1"],
    ["::ffff:255.0.0.9", "255.0.0.9"],
    ["2001:db8::1", "2001:db8::1"],
    ["2001:DB8::1", "2001:db8::1"],
    ["2001:0db8:0000:0000:0000:0000:0000:0001", "2001:db8::1"],
    ["2001:db8:0:0::0:1", "2001:db8::1"],
    // Not a mapped address: its own IPv6.
    ["::192.0.2.1", "::c000:201"],
  ]) {
    const v = visitorHeaders(
      new NextRequest("https://example.test/", {
        headers: { "x-cc-visitor-ip": ip, "x-real-ip": "198.51.100.1", "x-forwarded-for": "198.51.100.2", cookie: "a=b", "x-tamara-client-ip": "198.51.100.3", "x-cc-secret": SECRET },
      }),
    );
    assert.ok(v.ok);
    assert.deepEqual([...v.handed], [["x-real-ip", canonical]], `${ip}: x-real-ip in its one spelling, and nothing else`);
  }
  console.log("ok: visitor IP: a single real IP or 400; only x-real-ip is handed on, one spelling per address");

  // ── 4. The body ────────────────────────────────────────────────────────
  for (const body of ["", "x", "null", "[]", '"a"', "{}", '{"email":"a@example.com"}', '{"email":["a@example.com"],"password":"p"}', '{"email":"a@example.com","password":1}']) {
    const res = await drive(signIn, valid(), body);
    assert.equal(res.status, 400, `sign-in body ${body}`);
    assert.deepEqual(await res.json(), { error: "invalid_request" });
    assert.equal(g.__vgDbTouches, 0);
  }
  const bodyReq = (body: BodyInit, headers: Record<string, string> = {}) =>
    new NextRequest("https://example.test/", { method: "POST", body, headers, ...(body instanceof ReadableStream ? { duplex: "half" } : {}) } as ConstructorParameters<typeof NextRequest>[1]);
  const sized = (n: number) => `{"a":"${"x".repeat(n - 8)}"}`;
  assert.equal(sized(100).length, 100);
  assert.ok((await readJsonObject(bodyReq(sized(MAX_BODY_BYTES)))).ok, "at the limit");
  assert.ok(!(await readJsonObject(bodyReq(sized(MAX_BODY_BYTES + 1)))).ok, "one byte over");
  const raw = (...bytes: number[]) => new Uint8Array([...Buffer.from('{"a":"'), ...bytes, ...Buffer.from('"}')]);
  assert.ok((await readJsonObject(bodyReq(raw(0xc3, 0xa9)))).ok, "UTF-8");
  assert.ok(!(await readJsonObject(bodyReq(new Uint8Array([0xef, 0xbb, 0xbf, ...Buffer.from("{}")])))).ok, "a byte order mark is not JSON");
  for (const bytes of [[0xc3, 0x28], [0xff], [0xed, 0xa0, 0x80]]) assert.ok(!(await readJsonObject(bodyReq(raw(...bytes)))).ok, `not UTF-8: ${bytes}`);
  // An endless stream with a small announced length: stopped at the limit.
  let sentBytes = 0;
  const endless = new ReadableStream<Uint8Array>({
    pull(c) {
      sentBytes += 1024;
      c.enqueue(new Uint8Array(1024).fill(32));
    },
  });
  assert.ok(!(await readJsonObject(bodyReq(endless, { "content-length": "10" }))).ok, "an endless body is refused");
  assert.ok(sentBytes <= MAX_BODY_BYTES + 4096, `reading stopped at the limit (${sentBytes})`);
  console.log("ok: the body is a JSON object within the limit, or 400");

  // ── The common answers ─────────────────────────────────────────────────
  {
    const r = answers.rateLimited();
    assert.equal(r.status, 429);
    assert.equal(r.headers.get("retry-after"), "60", "60 s when the handler gives no delay");
    assert.equal(answers.rateLimited(125).headers.get("retry-after"), "125");
    const limited = { status: 429, body: { ok: false, error: "rate_limited" } };
    assert.equal(answers.refusalOf({ ...limited, retryAfterSec: 1234 })!.headers.get("retry-after"), "1234", "a handler's own delay");
    assert.equal(answers.refusalOf(limited)!.headers.get("retry-after"), "60");
    assert.deepEqual(await r.json(), { error: "rate_limited" });
    for (const [res, status, error] of [
      [answers.signedOut(), 401, "signed_out"],
      [answers.accountChangedAnswer(), 409, "account_changed"],
    ] as const) {
      assert.equal(res.status, status);
      assert.deepEqual(await res.json(), { error });
      assert.equal(res.headers.get("cache-control"), "no-store");
    }
    capture();
    const res = await callCentresRoute(async () => {
      throw new Error("a@example.com mock-pass");
    })(new NextRequest("https://example.test/", { headers: { "x-cc-secret": SECRET } })).finally(restore);
    assert.equal(res.status, 503, "anything thrown → 503");
    assert.ok(!logged.join("\n").includes("a@example.com"), "an error's text is never logged");
  }

  // ── 6. The token ───────────────────────────────────────────────────────
  {
    const t0 = 1_800_000_000_000;
    let now = t0;
    T.sessionClock.now = () => now;
    const s = T.newSession(USER, "fp-1");
    const read = T.readSession(s.session);
    assert.ok(read.state === "live");
    const c = read.claims;
    assert.deepEqual({ ...c, sessionId: "" }, { userId: USER, sessionId: "", fingerprint: "fp-1", signedInAt: t0, expiresAt: t0 + HOUR });
    assert.equal(s.expiresAt, new Date(t0 + HOUR).toISOString());
    assert.match(c.sessionId, /^[A-Za-z0-9_-]{43}$/);
    const again = T.readSession(T.newSession(USER, "fp-1").session);
    assert.ok(again.state !== "invalid" && again.claims.sessionId !== c.sessionId, "each sign-in has its own session id");

    // Idle limit.
    now = t0 + HOUR - 1;
    assert.equal(T.readSession(s.session).state, "live");
    now = t0 + HOUR;
    assert.equal(T.readSession(s.session).state, "expired", "1 h without renewal");

    // Renewals: same id, same sign-in time, never past 12 h.
    now = t0;
    let cur = s.session;
    let renewals = 0;
    for (;;) {
      now += 50 * 60_000;
      const r = T.readSession(cur);
      if (r.state !== "live") break;
      const next = T.renewedSession(r.claims);
      const nr = T.readSession(next.session);
      assert.ok(nr.state === "live");
      assert.equal(nr.claims.sessionId, c.sessionId);
      assert.equal(nr.claims.signedInAt, t0);
      assert.ok(nr.claims.expiresAt <= t0 + 12 * HOUR, "never past 12 h after the sign-in");
      cur = next.session;
      renewals += 1;
    }
    assert.equal(renewals, 14, "renewed until the 12 h limit");
    now = t0 + 12 * HOUR - 1;
    assert.equal(T.readSession(cur).state, "live");
    now = t0 + 12 * HOUR;
    assert.equal(T.readSession(cur).state, "expired", "12 h after the sign-in, however often renewed");
    now = t0;

    // Refused tokens. `sign` signs any body with a chosen key.
    const key = (label: string, secret = process.env.AUTH_SECRET!) => Buffer.from(hkdfSync("sha256", secret, Buffer.alloc(0), label, 32));
    const sign = (content: unknown, k = key("tamara-cc-session-v1")) => {
      const body = Buffer.from(typeof content === "string" ? content : JSON.stringify(content)).toString("base64url");
      return `${body}.${createHmac("sha256", k).update(body).digest("base64url")}`;
    };
    const [body, sig] = s.session.split(".");
    const content = JSON.parse(Buffer.from(body, "base64url").toString()) as Record<string, unknown>;
    assert.equal(T.readSession(sign(content)).state, "live", "control: this test signs as the module does");
    const changed = Buffer.from(JSON.stringify({ ...content, u: USER.replace("c01", "c02") })).toString("base64url");
    const bad: [string, unknown][] = [
      ["missing", null],
      ["empty", ""],
      ["no signature", body],
      ["empty signature", `${body}.`],
      ["three parts", `${s.session}.x`],
      ["changed content", `${changed}.${sig}`],
      ["changed signature", `${body}.${sig[0] === "A" ? "B" : "A"}${sig.slice(1)}`],
      // The last character carries 2 unused bits: another spelling of the same bytes.
      ["respelled signature", `${body}.${sig.slice(0, -1)}${String.fromCharCode(sig.charCodeAt(sig.length - 1) + 1)}`],
      ["the raw secret", sign(content, Buffer.from(process.env.AUTH_SECRET!))],
      ["another purpose's key", sign(content, key("tamara-pwfp-v1"))],
      ["another secret", sign(content, key("tamara-cc-session-v1", "another"))],
      ["not JSON", sign("nope")],
      ["an array", sign([])],
      ["another version", sign({ ...content, v: 2 })],
      ["account id not a uuid", sign({ ...content, u: "1" })],
      ["no session id", sign({ ...content, s: "" })],
      ["no fingerprint", sign({ ...content, f: undefined })],
      ["expiry not a number", sign({ ...content, e: "9999999999999" })],
      ["expiry past 12 h", sign({ ...content, e: t0 + 12 * HOUR + 1 })],
      ["too long", sign({ ...content, pad: "x".repeat(2000) })],
    ];
    for (const [why, tok] of bad) assert.deepEqual(T.readSession(tok as string | null), { state: "invalid" }, `token refused: ${why}`);

    // No key: nothing is made or read.
    const keep = process.env.AUTH_SECRET;
    delete process.env.AUTH_SECRET;
    assert.throws(() => T.newSession(USER, "fp-1"));
    assert.throws(() => T.readSession(s.session));
    process.env.AUTH_SECRET = keep;
    T.sessionClock.now = () => Date.now();
    console.log(`ok: token: ${bad.length} refusals, 1 h idle, 12 h in all through ${renewals} renewals, no key → none made or read`);
  }

  // ── 7. The site of every dependency object ─────────────────────────────
  {
    const { credentialsDeps } = await import("../../lib/auth/credentials-deps");
    const v = await import("../../lib/verification-limits/deps");
    const p = await import("../../lib/password-reset/deps");
    const all = [credentialsDeps, v.signupDeps, v.resendDeps, v.verifyDeps, v.setPasswordDeps, p.resetRequestDeps, p.resetConfirmDeps];
    for (const deps of all) {
      const before = { ...deps };
      const out = onCallCentresSite<{ site: typeof credentialsDeps.site }>(deps);
      assert.equal(await out.site(), "leads");
      assert.deepEqual({ ...out, site: null }, { ...before, site: null }, "everything else is the original");
      assert.equal(deps.site, before.site, "the shared object is not changed");
    }
    console.log(`ok: onCallCentresSite on the ${all.length} dependency objects`);
  }

  // ── 8. The routes that send an e-mail ──────────────────────────────────
  const route = (name: string) => routes.find((r) => r.tag.endsWith(`/auth/${name}`))!;
  const post = (name: string, over: Record<string, unknown> = {}) => drive(route(name), valid(), JSON.stringify({ ...BODY, ...over }));
  {
    const { siteEmailDeps } = await import("../../lib/site-email");
    const alerts: string[] = [];
    siteEmailDeps.alert = async (a) => alerts.push(a.key);
    const env = process.env as Record<string, string | undefined>;
    for (const [why, name, value, alerted] of [
      ["no sender", "EMAIL_FROM_LEADS", undefined, true],
      ["a blank sender", "EMAIL_FROM_LEADS", " ", true],
      ["no provider key", "RESEND_API_KEY", undefined, false],
      ["no web addresses", "SITE_HOSTS", undefined, false],
      ["web addresses without this site's", "SITE_HOSTS", "reception=app.example.com;vox=vox.example.com", false],
      ["invalid web addresses", "SITE_HOSTS", "leads=https://leads.example.com/", false],
    ] as const) {
      if (value === undefined) delete env[name];
      else env[name] = value;
      for (const r of ["sign-up", "resend-code", "forgot-password"]) {
        for (const email of [BODY.email, "", "a\0@example.com"]) {
          alerts.length = 0;
          capture();
          const res = await post(r, { email }).finally(restore);
          assert.equal(res.status, 503, `${r}: ${why}`);
          assert.deepEqual(await res.json(), { error: "unavailable" });
          assert.equal(g.__vgDbTouches, 0, `${r}: ${why} → database untouched`);
          assert.equal(alerts.length, alerted ? 1 : 0, `${r}: ${why}: the shared alert of a missing sender`);
        }
      }
      // The others send nothing and do not need it.
      for (const r of ["verify-code", "set-password", RESET]) {
        capture();
        assert.equal((await post(r).finally(restore)).status, 429, `${r}: ${why}: goes on`);
      }
      Object.assign(process.env, MAIL);
    }
    assert.ok(!logged.join("\n").includes(BODY.email));
    console.log("ok: sign-up, resend and forgot → 503 without a sender, a provider key or this site's web address");
  }

  // ── 9. A NUL character ─────────────────────────────────────────────────
  {
    for (const r of ["set-password", RESET]) {
      for (const password of ["mock-pass\0", "\0mock-pass", "mock\0pass-long-enough", "\0", undefined, null, 12345678, ["mock-pass"], { a: "mock-pass" }]) {
        const res = await post(r, { password });
        assert.equal(res.status, 400, `${r}: ${JSON.stringify(password)}`);
        assert.deepEqual(await res.json(), { error: "invalid_request" });
        assert.equal(g.__vgDbTouches, 0, `${r}: refused before the shared handler`);
      }
    }
    for (const email of ["a@example.com\0", "\0a@example.com", "a\0@example.com", "", "nobody", "a b@example.com", undefined, 7, ["a@example.com"]]) {
      for (const [r, status, body] of [
        ["sign-up", 400, { error: "invalid_email" }],
        ["forgot-password", 400, { error: "invalid_email" }],
        ["resend-code", 200, {}],
      ] as const) {
        const res = await post(r, { email });
        assert.equal(res.status, status, `${r}: ${JSON.stringify(email)}`);
        assert.deepEqual(await res.json(), body);
        assert.equal(res.headers.get("cache-control"), "no-store");
        assert.equal(g.__vgDbTouches, 0, `${r}: ${JSON.stringify(email)}: database untouched`);
      }
    }
    console.log("ok: a NUL character: no new password with one; an address with one is any invalid address");
  }

  // ── 10. Source rules ────────────────────────────────────────────────────
  {
    const LIB = join(ROOT, "lib/call-centres-api");
    const files = [...routeFiles, ...readdirSync(LIB, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => join(e.parentPath, e.name))];
    const RULES: [RegExp, string][] = [
      [/currentSite|siteOfHeaders|resolveSite|site-resolve/, "the site is a constant, never the request's"],
      [/\bauth\(|["']@\/auth["']|next-auth/, "the browser session is never read"],
      [/outboundCampaignsGate|resolveTargetUserId|requireSession|requireAdmin|verifiedWriteGate/, "no gate built on the browser session"],
      [/next\/headers|\bcookies\b/, "no ambient request state"],
      [/x-tamara-|x-forwarded-|["']host["']/i, "no host or relay header"],
      [/\breq(uest)?\.headers(?!\.get\()/, "incoming headers are never handed on"],
      [/["'](reception|vox)["']/, "no other site"],
    ];
    const strip = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"'`])\/\/.*$/gm, "$1");
    // The rules themselves: each must refuse a sample.
    const samples = ["site: currentSite", "await auth()", "outboundCampaignsGate()", 'from "next/headers"', '"x-tamara-site-host"', "f(req.headers)", '"reception"'];
    RULES.forEach(([re, why], i) => assert.match(samples[i], re, `the rule catches its sample: ${why}`));
    let siteNames = 0;
    for (const f of files) {
      const src = strip(readFileSync(f, "utf8"));
      const name = relative(ROOT, f);
      for (const [re, why] of RULES) assert.doesNotMatch(src, re, `${name}: ${why}`);
      // "leads" is also a step of the app's path: that file is pure, so no site can reach anything from it.
      if (name === "lib/call-centres-api/path.ts") assert.doesNotMatch(src, /^import (?!type )|\bimport\(|\brequire\(/m, `${name}: imports types only`);
      else siteNames += (src.match(/["']leads["']/g) ?? []).length;
      // A shared dependency object is only ever used through onCallCentresSite.
      const code = src.replace(/^import[\s\S]*?;$/gm, "");
      for (const m of code.matchAll(/(\w+\()?\b(credentials|signup|resend|verify|setPassword|resetRequest|resetConfirm)Deps\b/g)) {
        assert.equal(m[1], "onCallCentresSite(", `${name}: ${m[2]}Deps goes through onCallCentresSite`);
      }
      if (name.endsWith("/route.ts")) {
        const exports = [...src.matchAll(/export (?:const|async function|function) (GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)\b(.*)/g)];
        assert.ok(exports.length > 0, `${name} exports a method`);
        for (const e of exports) assert.match(e[2], /^ = callCentresRoute\(/, `${name}: ${e[1]} is wrapped by callCentresRoute`);
      }
    }
    assert.equal(siteNames, 1, "the site is written once in the module");
    // The caller's secret and the token's signature: constant-time compares only.
    for (const [file, compares] of [
      ["gate.ts", ["safeEqual(sent, current)", "safeEqual(sent, next)"]],
      ["session-token.ts", ["safeEqual(sig, signature(body))"]],
    ] as const) {
      const src = strip(readFileSync(join(LIB, file), "utf8"));
      for (const c of compares) assert.ok(src.includes(c), `${file}: ${c}`);
      assert.doesNotMatch(src, /\b(sent|sig|current)\b\s*[!=]==?|[!=]==?\s*(sent|sig|current|next|signature)\b/, `${file}: no plain compare of a secret or a signature`);
      assert.match(src, /import \{ safeEqual \} from "@\/lib\/api\/auth-guards"/, `${file}: the shared helper`);
    }
    console.log(`ok: source rules on ${files.length} files`);
  }
  console.log("ALL CALL-CENTRES SESSION TESTS PASSED");
}

main().then(
  () => process.exit(0),
  (e) => {
    console.error(e);
    process.exit(1);
  },
);
