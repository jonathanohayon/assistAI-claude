// SITE3: sign-in per host, end to end, against a THROWAWAY Postgres, through
// the REAL Auth.js route handlers (auth-handlers.ts → auth.ts): credentials
// authorize and the jwt callback run with the real currentSite() →
// resolveSite (next/headers is swapped by scripts/tests/fixtures/site3-auth
// for the request being driven). The same e-mail holds one account on
// reception and one on vox: each host signs in its own account, and a
// session minted on one host reads as signed out on the other.
//
// Plain `npm test` skips it. Run it with:  bash scripts/site3-auth-db.sh
// Only a 127.0.0.1/localhost URL is accepted. Mock data only (example.com).

import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { AsyncLocalStorage } from "node:async_hooks";

(globalThis as { AsyncLocalStorage?: unknown }).AsyncLocalStorage ??= AsyncLocalStorage;

const url = process.env.SITE3_AUTH_DB_URL;
if (!url) {
  console.log("skip: site3-auth DB part (no SITE3_AUTH_DB_URL — see scripts/site3-auth-db.sh)");
  process.exit(0);
}
const dbHost = new URL(url).hostname;
if (dbHost !== "127.0.0.1" && dbHost !== "localhost") throw new Error(`refusing non-local database host ${dbHost}`);
if (Object.keys(process.env).some((k) => /^(LIVEKIT|TWILIO|RESEND|WHATSAPP|GOOGLE_CLIENT)|OPENAI|REALTIME_API_KEY|EMAIL_FROM/i.test(k))) {
  throw new Error("refusing to run with provider env set");
}
if (!(globalThis as { __site3AuthHooks?: boolean }).__site3AuthHooks) throw new Error("run with --import scripts/tests/fixtures/site3-auth/hooks.mjs");
process.env.DATABASE_URL = url;
// VP 17/12: one trial per e-mail fails CLOSED without TRIAL_EMAIL_KEY (a
// verified account's trial is DEFERRED). A run-time key keeps this suite's
// sign-ups on today's fresh trial (no trial_history row exists here).
// Random, never printed.
process.env.TRIAL_EMAIL_KEY = randomBytes(32).toString("hex");
process.env.SITE_HOSTS = "reception=aitamara.example.com;leads=leads.aitamara.example.com;vox=vox.aitamara.example.com";
process.env.SITE_PROXY_SECRET = "site3-mock-proxy-secret";
delete process.env.AUTH_URL;
delete process.env.NEXTAUTH_URL;

const id = (n: number) => `00000000-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;
const R_BOTH = id(0x3b1); // reception, both@example.com, password P
const V_BOTH = id(0x3c1); // vox, both@example.com, password Q
const P = "mock-pass-reception-3";
const Q = "mock-pass-vox-3";
const BASE = "/api/admin/auth";
const RELAY = { "x-tamara-site-host": "vox.aitamara.example.com", "x-tamara-site-proxy-secret": "site3-mock-proxy-secret" };
const SESSION = "__Secure-authjs.session-token";

async function main() {
  const bcrypt = (await import("bcryptjs")).default;
  const { sql } = await import("drizzle-orm");
  const { NextRequest } = await import("next/server");
  const { db } = await import("../../lib/db");
  const { GET, POST } = await import("../../auth-handlers");
  const { currentSite } = await import("../../lib/auth/account-lookup");
  const g = globalThis as { __site3Headers?: Headers };

  // Drive one handler call with headers() = this request's headers, as in a route handler.
  const call = async (method: "GET" | "POST", path: string, host: string, extra: Record<string, string> = {}, body?: string) => {
    const req = new NextRequest(`http://localhost:8080${BASE}${path}`, {
      method,
      headers: { host, ...(body ? { "content-type": "application/x-www-form-urlencoded" } : {}), ...extra },
      body,
    });
    g.__site3Headers = new Headers(req.headers);
    try {
      return await (method === "GET" ? GET : POST)(req);
    } finally {
      g.__site3Headers = undefined;
    }
  };
  const pairs = (res: Response) => res.headers.getSetCookie().map((c) => c.split(";")[0]);
  const cookieOf = (res: Response, name: string) =>
    res.headers.getSetCookie().find((c) => c.startsWith(`${name}=`))?.split(";")[0].slice(name.length + 1);

  async function signIn(host: string, extra: Record<string, string>, email: string, password: string) {
    const csrf = await call("GET", "/csrf", host, extra);
    const { csrfToken } = (await csrf.json()) as { csrfToken: string };
    const res = await call(
      "POST",
      "/callback/credentials",
      host,
      { ...extra, cookie: pairs(csrf).join("; ") },
      new URLSearchParams({ csrfToken, email, password, callbackUrl: "/dashboard" }).toString(),
    );
    for (const c of res.headers.getSetCookie()) assert.doesNotMatch(c, /;\s*domain=/i, `host-only cookie: ${c.split("=")[0]}`);
    return { status: res.status, location: res.headers.get("location"), session: cookieOf(res, SESSION) };
  }
  async function sessionOn(host: string, extra: Record<string, string>, token: string) {
    const res = await call("GET", "/session", host, { ...extra, cookie: `${SESSION}=${token}` });
    const body = (await res.json()) as { user?: { id?: string } } | null;
    return { userId: body?.user?.id ?? null, cleared: res.headers.getSetCookie().some((c) => c.startsWith(`${SESSION}=;`) || /^__Secure-authjs\.session-token=;|Max-Age=0|Expires=Thu, 01 Jan 1970/.test(c)) };
  }

  // ── Setup: the same e-mail on reception and vox ─────────────────────────
  await db.execute(sql`INSERT INTO users (id, email, password_hash, role, email_verified, site) VALUES
    (${R_BOTH}, 'both@example.com', ${await bcrypt.hash(P, 4)}, 'user', true, 'reception')`);
  await db.execute(sql`INSERT INTO users (id, email, password_hash, role, email_verified, site) VALUES
    (${V_BOTH}, 'both@example.com', ${await bcrypt.hash(Q, 4)}, 'user', true, 'vox')`);
  console.log("ok: setup (the same e-mail on reception and vox, allowed since SITE9)");

  assert.equal(await currentSite(), "reception", "currentSite() outside a request → reception");

  // ── Sign-in on each host finds its own account ──────────────────────────
  const rOk = await signIn("aitamara.example.com", {}, "both@example.com", P);
  assert.equal(rOk.location, "https://aitamara.example.com/dashboard", "reception: back to reception");
  assert.ok(rOk.session, "reception: a session cookie");
  const rWrong = await signIn("aitamara.example.com", {}, "both@example.com", Q);
  assert.equal(rWrong.session, undefined, "reception: the vox password does not open the reception account");
  assert.match(rWrong.location ?? "", /^https:\/\/aitamara\.example\.com\/login\?error=CredentialsSignin/, "reception: the error page on reception");

  for (const [label, host, extra] of [
    ["vox (real Host)", "vox.aitamara.example.com", {}],
    ["vox (relay)", "aitamara.example.com", RELAY],
  ] as const) {
    const ok = await signIn(host, extra, "both@example.com", Q);
    assert.equal(ok.location, "https://vox.aitamara.example.com/dashboard", `${label}: back to vox`);
    assert.ok(ok.session, `${label}: a session cookie`);
    const wrong = await signIn(host, extra, "both@example.com", P);
    assert.equal(wrong.session, undefined, `${label}: the reception password does not open the vox account`);
    assert.match(wrong.location ?? "", /^https:\/\/vox\.aitamara\.example\.com\/login\?error=CredentialsSignin/, `${label}: the error page on vox`);
  }
  {
    // A forged relay (wrong secret) is refused before any handler runs (#512:
    // 421, empty body, no cookie): it never signs in, on any site.
    const FORGED = { ...RELAY, "x-tamara-site-proxy-secret": "wrong" };
    const csrf = await call("GET", "/csrf", "aitamara.example.com", FORGED);
    assert.equal(csrf.status, 421, "a forged relay: /csrf is refused (421)");
    assert.equal(await csrf.text(), "", "a forged relay: an empty body");
    assert.deepEqual(pairs(csrf), [], "a forged relay: no cookie");
    const post = await call(
      "POST",
      "/callback/credentials",
      "aitamara.example.com",
      FORGED,
      new URLSearchParams({ email: "both@example.com", password: Q, csrfToken: "x" }).toString(),
    );
    assert.equal(post.status, 421, "a forged relay cannot sign in the vox account (421)");
    assert.equal(cookieOf(post, SESSION), undefined, "a forged relay: no session cookie");
  }
  console.log("ok: each host signs in its own account (credentials, real handlers)");

  // ── Sessions: valid on their own site only (the real jwt callback) ──────
  const vOk = await signIn("vox.aitamara.example.com", {}, "both@example.com", Q);
  assert.equal((await sessionOn("aitamara.example.com", {}, rOk.session!)).userId, R_BOTH, "reception session on reception");
  assert.equal((await sessionOn("vox.aitamara.example.com", {}, vOk.session!)).userId, V_BOTH, "vox session on vox");
  assert.equal((await sessionOn("aitamara.example.com", RELAY, vOk.session!)).userId, V_BOTH, "vox session through the relay");
  for (const [label, host, extra, token] of [
    ["a reception session on vox", "vox.aitamara.example.com", {}, rOk.session!],
    ["a reception session through the vox relay", "aitamara.example.com", RELAY, rOk.session!],
    ["a vox session on reception", "aitamara.example.com", {}, vOk.session!],
    ["a vox session on leads", "leads.aitamara.example.com", {}, vOk.session!],
  ] as const) {
    const s = await sessionOn(host, extra, token);
    assert.equal(s.userId, null, `${label}: signed out`);
    assert.equal(s.cleared, true, `${label}: the cookie is cleared`);
  }
  console.log("ok: a session is refused on another host (jwt callback reads (id, site) → no row)");

  // ── Auth pinned to reception (AUTH_URL set: prod until ops stage 2) ────
  // lib/auth/site-auth.ts siteAuthAvailable: on vox no sign-in route runs and
  // no Google flow starts (it would run on reception and create a RECEPTION
  // account); the credentials server action with redirect: false (V4) still
  // signs the vox account in, on vox. Reception: unchanged.
  {
    process.env.AUTH_URL = "https://aitamara.example.com";
    const { signIn: actionSignIn } = await import("../../auth");
    const { googleSignIn } = await import("../../lib/auth/google-sign-in");
    const { AUTH_UNAVAILABLE } = await import("../../lib/auth/site-auth");
    const g2 = globalThis as { __site3Headers?: Headers; __site3CookieSets?: { name: string; value: string; options?: Record<string, unknown> }[] };
    const rowsOf = (r: unknown) => (Array.isArray(r) ? r : (r as { rows: unknown[] }).rows) as Record<string, unknown>[];
    const countUsers = async () => Number(rowsOf(await db.execute(sql`SELECT count(*)::int AS n FROM users`))[0].n);
    const before = await countUsers();
    for (const [label, host, extra] of [
      ["vox (real Host)", "vox.aitamara.example.com", {}],
      ["vox (relay)", "aitamara.example.com", RELAY],
    ] as const) {
      const csrf = await call("GET", "/csrf", host, extra);
      const { csrfToken } = (await csrf.json()) as { csrfToken: string };
      const cookie = pairs(csrf).join("; ");
      for (const res of [
        await call("POST", "/signin/google", host, { ...extra, cookie }, new URLSearchParams({ csrfToken, callbackUrl: "/compte/agents" }).toString()),
        await call("GET", "/signin/google", host, { ...extra, cookie }),
        await call("POST", "/callback/credentials", host, { ...extra, cookie }, new URLSearchParams({ csrfToken, email: "both@example.com", password: Q, callbackUrl: "/compte/agents" }).toString()),
      ]) {
        assert.equal(res.status, 404, `${label} pinned: a sign-in route → 404`);
        assert.equal(res.headers.get("location"), null, `${label} pinned: no Location`);
        assert.deepEqual(pairs(res), [], `${label} pinned: no cookie`);
      }

      // The server actions (auth.ts signIn), driven with this request's headers.
      g2.__site3Headers = new Headers({ host, ...extra, "x-forwarded-proto": "https" });
      g2.__site3CookieSets = [];
      try {
        assert.deepEqual(await actionSignIn("google", { redirectTo: "/compte/agents" }), AUTH_UNAVAILABLE, `${label} pinned: signIn("google") → auth_unavailable`);
        assert.equal(g2.__site3CookieSets.length, 0, `${label} pinned: the refused Google start sets no cookie`);
        // MEASURED (a): credentials, redirect: false. Auth.js computes its URL on
        // AUTH_URL's origin, but nothing redirects there; the session cookie is
        // host-only (no Domain) and belongs to the VOX account.
        const computed = (await actionSignIn("credentials", { email: "both@example.com", password: Q, redirect: false })) as string;
        assert.equal(new URL(computed).origin, "https://aitamara.example.com", `${label} pinned: the (unused) URL Auth.js computes is on AUTH_URL`);
        const session = g2.__site3CookieSets.find((c) => c.name === SESSION);
        assert.ok(session, `${label} pinned: credentials (redirect: false) sets the session`);
        assert.equal(session.options?.domain, undefined, `${label} pinned: host-only session cookie`);
        g2.__site3Headers = undefined;
        assert.equal((await sessionOn(host, extra, session.value)).userId, V_BOTH, `${label} pinned: the session is the vox account's`);
        g2.__site3Headers = new Headers({ host, ...extra, "x-forwarded-proto": "https" });
        assert.deepEqual(
          await actionSignIn("credentials", { email: "both@example.com", password: Q, redirectTo: "/compte/agents" }),
          AUTH_UNAVAILABLE,
          `${label} pinned: a REDIRECTING credentials signIn (Location on AUTH_URL) → auth_unavailable`,
        );
        // google-sign-in.ts, the second line (the real currentSite() = vox).
        const store = { get: () => undefined, delete: () => undefined };
        assert.equal(
          await googleSignIn({ account: { provider: "google" }, profile: { email: "pinned-new@example.com", name: "N" } }, store, { senderReady: () => true }),
          false,
          `${label} pinned: the Google callback refuses`,
        );
      } finally {
        g2.__site3Headers = undefined;
        g2.__site3CookieSets = undefined;
      }
    }
    assert.equal(await countUsers(), before, "pinned: no users row written on vox");
    const none = rowsOf(await db.execute(sql`SELECT id FROM users WHERE lower(email) = 'pinned-new@example.com'`));
    assert.equal(none.length, 0, "pinned: no account for the Google e-mail, on any site");
    // Reception, pinned: as today.
    const rPinned = await signIn("aitamara.example.com", {}, "both@example.com", P);
    assert.equal(rPinned.location, "https://aitamara.example.com/dashboard", "reception pinned: signs in, unchanged");
    assert.ok(rPinned.session, "reception pinned: a session cookie");
    delete process.env.AUTH_URL;
    console.log("ok: auth pinned to reception: no vox sign-in route / Google start / provisioning; credentials (redirect: false) stays on vox");
  }

  console.log("site3-auth-db: ok");
  process.exit(0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
