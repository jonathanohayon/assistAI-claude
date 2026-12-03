// Sliding session, end to end, against a THROWAWAY Postgres and a FIXED clock
// (the test's own Date, advanced by hand): sign-in through the REAL Auth.js
// handlers (auth-handlers.ts), page navigations through the REAL proxy.ts
// (which renews the cookie, lib/auth/session-renewal.ts), and server reads
// through a REAL route handler that calls auth() like every page / API
// (app/api/dashboard/agent-url GET: 200 signed in, 401 otherwise). The real
// jwt callback (lib/auth/session-jwt.ts) runs with the real currentSite():
// next/headers is swapped by scripts/tests/fixtures/site3-auth for the
// request being driven (the proxy sees the incoming headers, a route handler
// the downstream ones, as in Next).
//
// Both auth modes: per-host (SITE_HOSTS set, AUTH_URL unset) and AUTH_URL set.
// Hosts: reception, vox (direct and relayed), leads.
//
// Plain `npm test` skips it. Run it with:  bash scripts/session-renewal-db.sh
// Only a 127.0.0.1/localhost URL is accepted. Mock data only (example.com).

import assert from "node:assert/strict";
import { AsyncLocalStorage } from "node:async_hooks";

(globalThis as { AsyncLocalStorage?: unknown }).AsyncLocalStorage ??= AsyncLocalStorage;

// ── The fixed clock: every `new Date()` / Date.now() in this process (Auth.js,
// jose, the cookie Expires) reads `clock`, which only moves when told. ──────
const RealDate = Date;
let clock = RealDate.parse("2026-12-01T09:00:00Z");
class FixedDate extends RealDate {
  constructor(...args: unknown[]) {
    if (args.length === 0) super(clock);
    else super(...(args as [string]));
  }
  static now() {
    return clock;
  }
}
globalThis.Date = FixedDate as DateConstructor;
const MIN = 60_000;
const advance = (minutes: number) => void (clock += minutes * MIN);

const url = process.env.SESSION_RENEWAL_DB_URL;
if (!url) {
  console.log("skip: session-renewal DB part (no SESSION_RENEWAL_DB_URL — see scripts/session-renewal-db.sh)");
  process.exit(0);
}
const dbHost = new URL(url).hostname;
if (dbHost !== "127.0.0.1" && dbHost !== "localhost") throw new Error(`refusing non-local database host ${dbHost}`);
if (Object.keys(process.env).some((k) => /^(LIVEKIT|TWILIO|RESEND|WHATSAPP|GOOGLE_CLIENT)|OPENAI|REALTIME_API_KEY|EMAIL_FROM/i.test(k))) {
  throw new Error("refusing to run with provider env set");
}
if (!(globalThis as { __site3AuthHooks?: boolean }).__site3AuthHooks) throw new Error("run with --import scripts/tests/fixtures/site3-auth/hooks.mjs");
process.env.DATABASE_URL = url;
const HOSTS = "reception=aitamara.example.com;leads=leads.aitamara.example.com;vox=vox.aitamara.example.com";
const SECRET = "renewal-mock-proxy-secret";
process.env.SITE_HOSTS = HOSTS;
process.env.SITE_PROXY_SECRET = SECRET;
process.env.SITES_LIVE = "leads";

const id = (n: number) => `00000000-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;
const PASSWORD = "mock-pass-renewal-1";
const BASE = "/api/admin/auth";
const RELAY = { "x-tamara-site-host": "vox.aitamara.example.com", "x-tamara-site-proxy-secret": SECRET };
const SESSION = "__Secure-authjs.session-token";

type Extra = Record<string, string>;
type Where = { label: string; host: string; extra: Extra; site: "reception" | "vox" | "leads"; page: string; publicHost: string };
const WHERE: Where[] = [
  { label: "reception", host: "aitamara.example.com", extra: {}, site: "reception", page: "/dashboard", publicHost: "aitamara.example.com" },
  { label: "vox (direct)", host: "vox.aitamara.example.com", extra: {}, site: "vox", page: "/fr/dashboard", publicHost: "vox.aitamara.example.com" },
  { label: "vox (relayed)", host: "aitamara.example.com", extra: RELAY, site: "vox", page: "/fr/dashboard", publicHost: "vox.aitamara.example.com" },
  { label: "leads", host: "leads.aitamara.example.com", extra: {}, site: "leads", page: "/dashboard", publicHost: "leads.aitamara.example.com" },
];

async function main() {
  const bcrypt = (await import("bcryptjs")).default;
  const { sql } = await import("drizzle-orm");
  const { NextRequest } = await import("next/server");
  const { decode } = await import("next-auth/jwt");
  const { db } = await import("../../lib/db");
  const { GET, POST } = await import("../../auth-handlers");
  const proxy = (await import("../../proxy")).default;
  const agentUrl = await import("../../app/api/dashboard/agent-url/route");
  const { VOX_PAGE_HEADERS } = await import("../../lib/vox-headers");
  const g = globalThis as { __site3Headers?: Headers };

  const withHeaders = async <T>(h: Headers, fn: () => Promise<T>): Promise<T> => {
    g.__site3Headers = h;
    try {
      return await fn();
    } finally {
      g.__site3Headers = undefined;
    }
  };
  const handler = (method: "GET" | "POST", path: string, w: Where, extra: Extra = {}, body?: string) => {
    const req = new NextRequest(`http://localhost:8080${BASE}${path}`, {
      method,
      headers: { host: w.host, ...(body ? { "content-type": "application/x-www-form-urlencoded" } : {}), ...w.extra, ...extra },
      body,
    });
    return withHeaders(new Headers(req.headers), () => (method === "GET" ? GET : POST)(req));
  };

  // ── A browser's cookie jar for one host: host-only cookies, dropped at Expires ──
  type Cookie = { value: string; expires: number; attrs: string[] };
  const parseSetCookie = (c: string) => {
    const [pair, ...attrs] = c.split(";").map((s) => s.trim());
    const eq = pair.indexOf("=");
    const exp = attrs.find((a) => /^expires=/i.test(a));
    return { name: pair.slice(0, eq), value: pair.slice(eq + 1), expires: exp ? RealDate.parse(exp.slice(8)) : Infinity, attrs };
  };
  class Jar {
    cookies = new Map<string, Cookie>();
    take(res: Response) {
      for (const raw of res.headers.getSetCookie()) {
        const c = parseSetCookie(raw);
        assert.ok(!c.attrs.some((a) => /^domain=/i.test(a)), `host-only cookie (no Domain): ${c.name}`);
        if (!c.value || c.expires <= clock) this.cookies.delete(c.name);
        else this.cookies.set(c.name, { value: c.value, expires: c.expires, attrs: c.attrs });
      }
    }
    header() {
      for (const [n, c] of this.cookies) if (c.expires <= clock) this.cookies.delete(n);
      return [...this.cookies].map(([n, c]) => `${n}=${c.value}`).join("; ");
    }
    session() {
      this.header();
      return this.cookies.get(SESSION);
    }
  }

  async function signIn(w: Where, email: string, jar: Jar) {
    // #521: while AUTH_URL is set (auth pinned to reception), the Auth.js
    // credentials ROUTE is refused on a non-reception site (404, no cookie);
    // a vox session then comes from the redirect:false server action, which
    // this harness doesn't drive. So: prove the refusal, then mint the vox
    // session with AUTH_URL briefly unset (the JWT does not depend on it) and
    // run every renewal check below with AUTH_URL set, as before.
    const pinned = process.env.AUTH_URL;
    if (pinned && w.site !== "reception") {
      const refused = await handler("GET", "/csrf", w);
      const { csrfToken: t } = (await refused.json()) as { csrfToken: string };
      const post = await handler("POST", "/callback/credentials", w, {}, new URLSearchParams({ csrfToken: t, email, password: PASSWORD, callbackUrl: "/dashboard" }).toString());
      assert.equal(post.status, 404, `${w.label}: the credentials route is refused while AUTH_URL is set (#521)`);
      assert.equal(post.headers.get("location"), null);
      assert.deepEqual(post.headers.getSetCookie(), []);
      delete process.env.AUTH_URL;
      try {
        return await signIn(w, email, jar);
      } finally {
        process.env.AUTH_URL = pinned;
      }
    }
    const csrf = await handler("GET", "/csrf", w);
    jar.take(csrf);
    const { csrfToken } = (await csrf.json()) as { csrfToken: string };
    const res = await handler("POST", "/callback/credentials", w, { cookie: jar.header() }, new URLSearchParams({ csrfToken, email, password: PASSWORD, callbackUrl: "/dashboard" }).toString());
    jar.take(res);
    assert.ok(jar.session(), `${w.label}: signed in`);
    return jar;
  }
  // A full page load (a document request): the proxy sees the INCOMING headers (Next's request store in the proxy).
  async function navigate(w: Where, jar: Jar, path = w.page, extra: Extra = {}) {
    const req = new NextRequest(`http://localhost:8080${path}`, { headers: { host: w.host, "accept-language": "fr", "sec-fetch-dest": "document", "sec-fetch-mode": "navigate", ...w.extra, cookie: jar.header(), ...extra } });
    const res = await withHeaders(new Headers(req.headers), () => proxy(req));
    const renewed = res.headers.getSetCookie().filter((c) => c.startsWith(`${SESSION}=`) || c.startsWith("authjs.session-token="));
    jar.take(res);
    return { res, renewed };
  }
  // A server read as a page / API does it (auth() with no argument), with the
  // headers the app sees downstream of the proxy.
  async function serverRead(w: Where, jar: Jar) {
    const h = new Headers({ host: w.host, ...w.extra, cookie: jar.header(), "x-forwarded-host": w.publicHost, "x-forwarded-proto": "https" });
    const res = await withHeaders(h, () => agentUrl.GET());
    assert.deepEqual(res.headers.getSetCookie(), [], "auth() in a route handler never writes the cookie (the defect's mechanism)");
    return res.status;
  }
  const jwtExp = async (token: string) => {
    const p = await decode({ token, secret: process.env.AUTH_SECRET!, salt: SESSION });
    return (p?.exp as number) * 1000;
  };
  const near = (actual: number, expected: number, label: string) =>
    assert.ok(Math.abs(actual - expected) <= 2000, `${label}: ${new RealDate(actual).toISOString()} ≈ ${new RealDate(expected).toISOString()}`);

  // ── Setup: one account per site ─────────────────────────────────────────
  const hash = await bcrypt.hash(PASSWORD, 4);
  const accounts: Record<string, string> = { reception: id(0x5e1), vox: id(0x5e2), leads: id(0x5e3) };
  for (const [site, uid] of Object.entries(accounts)) {
    await db.execute(sql`INSERT INTO users (id, email, password_hash, role, email_verified, site) VALUES (${uid}, ${`renew-${site}@example.com`}, ${hash}, 'user', true, ${site})`);
  }
  const emailOf = (w: Where) => `renew-${w.site}@example.com`;

  for (const [mode, authUrl] of [
    ["per-host (SITE_HOSTS set, AUTH_URL unset)", undefined],
    ["AUTH_URL set", "https://aitamara.example.com"],
  ] as const) {
    if (authUrl) process.env.AUTH_URL = authUrl;
    else delete process.env.AUTH_URL;
    delete process.env.NEXTAUTH_URL;

    for (const w of WHERE) {
      const tag = `${mode}, ${w.label}`;

      // ── (4) a navigation at 50 min extends the expiry to now + 1 h ──────
      const jar = await signIn(w, emailOf(w), new Jar());
      const signedInAt = clock;
      near(jar.session()!.expires, signedInAt + 60 * MIN, `${tag}: sign-in cookie expires at +1 h`);
      advance(50);
      // A fetch (an RSC navigation or a <Link> prefetch, as the proxy sees
      // it) never renews: a prefetch is not user activity.
      const fetchNav = await navigate(w, jar, w.page, { "sec-fetch-dest": "empty", "sec-fetch-mode": "cors", accept: "*/*" });
      assert.equal(fetchNav.renewed.length, 0, `${tag}: a fetch at 50 min does not renew`);
      const at50 = await navigate(w, jar);
      assert.equal(at50.renewed.length, 1, `${tag}: a navigation at 50 min renews`);
      assert.ok(at50.res.status < 300, `${tag}: the page is served`);
      near(jar.session()!.expires, clock + 60 * MIN, `${tag}: cookie Expires = now + 1 h`);
      near(await jwtExp(jar.session()!.value), clock + 60 * MIN, `${tag}: JWT exp = now + 1 h`);
      // (1) the renewed cookie is the same host-only cookie (Jar.take asserted no Domain).
      assert.ok(at50.renewed[0].startsWith(`${SESSION}=`), `${tag}: the same cookie name as at sign-in`);
      assert.match(at50.renewed[0], /;\s*HttpOnly/i, `${tag}: HttpOnly`);
      assert.match(at50.renewed[0], /;\s*Secure/i, `${tag}: Secure`);
      // (5) the vox strict headers on the renewal response.
      if (w.site === "vox") for (const [k, v] of Object.entries(VOX_PAGE_HEADERS)) assert.equal(at50.res.headers.get(k), v, `${tag}: ${k} on the renewal response`);
      // (6) #502: Auth.js's /login on vox is a 307 to vox's /<locale>/connexion.
      // That redirect is never renewed (signed in or not), its Location and
      // query are untouched; the /connexion page load that follows renews.
      // Same clock as the 50 min renewal, so the timings below are unchanged.
      if (w.site === "vox") {
        for (const [path, expected] of [
          ["/login?error=OAuthAccountNotLinked&callbackUrl=%2Ffr%2Fcompte%2Fagents", "/fr/connexion?error=OAuthAccountNotLinked&callbackUrl=%2Ffr%2Fcompte%2Fagents"],
          ["/en/login?notice=exists", "/en/connexion?notice=exists"],
          ["/he/login", "/fr/connexion"],
        ] as const) {
          for (const [who, cookieJar] of [
            ["signed in", jar],
            ["signed out", new Jar()],
          ] as const) {
            const redirect = await navigate(w, cookieJar, path);
            assert.equal(redirect.res.status, 307, `${tag}, ${who}: ${path} → 307`);
            assert.equal(redirect.res.headers.get("location"), `https://${w.publicHost}${expected}`, `${tag}, ${who}: ${path} → ${expected}, query kept`);
            assert.equal(redirect.renewed.length, 0, `${tag}, ${who}: the 307 is not renewed`);
            assert.ok(!redirect.res.headers.getSetCookie().some((c) => /authjs\.session-token/.test(c)), `${tag}, ${who}: no session Set-Cookie on the 307`);
          }
          const page = await navigate(w, jar, expected);
          assert.ok(page.res.status < 300, `${tag}: ${expected} is served`);
          assert.equal(page.renewed.length, 1, `${tag}: the ${expected} page load renews a signed-in vox user`);
        }
        near(jar.session()!.expires, clock + 60 * MIN, `${tag}: still expires at now + 1 h after /connexion`);
      }
      // VP's proof, in miniature: at 65 min after sign-in, still 200.
      advance(15);
      assert.equal(await serverRead(w, jar), 200, `${tag}: 65 min after sign-in (active), still signed in`);

      // (1) the renewed token is refused on every other site's host, and that
      // host's proxy writes no cookie for it.
      for (const other of WHERE.filter((o) => o.site !== w.site)) {
        const foreign = new Jar();
        foreign.cookies.set(SESSION, { ...jar.session()! });
        const nav = await navigate(other, foreign);
        assert.equal(nav.renewed.length, 0, `${tag} → ${other.label}: no cookie written on another site's host`);
        assert.equal(await serverRead(other, foreign), 401, `${tag} → ${other.label}: refused there`);
      }

      // ── (4) 61 min of IDLE after the last renewal: refused ──────────────
      advance(61 - 15); // the last renewal was 15 min ago: now 61 min idle
      assert.equal(jar.session(), undefined, `${tag}: the browser dropped the cookie after 1 h idle`);
      const stale = new Jar();
      stale.cookies.set(SESSION, { value: at50.renewed[0].split(";")[0].slice(SESSION.length + 1), expires: Infinity, attrs: [] });
      const idleNav = await navigate(w, stale);
      assert.equal(idleNav.renewed.length, 0, `${tag}: an expired token is never renewed`);
      assert.equal(await serverRead(w, stale), 401, `${tag}: 61 min idle → 401`);

      // ── (4) active every 20 min for 3 h: still alive at 3 h ─────────────
      const active = await signIn(w, emailOf(w), new Jar());
      const firstToken = active.session()!.value;
      // Alternately a full page load (the proxy) and IdleWatcher's activity
      // ping (GET <basePath>/session, lib/auth/session-keepalive.ts).
      for (let t = 20; t <= 180; t += 20) {
        advance(20);
        if ((t / 20) % 2 === 1) {
          const step = await navigate(w, active);
          assert.equal(step.renewed.length, 1, `${tag}: renewed by a page load at ${t} min`);
        } else {
          const ping = await handler("GET", "/session", w, { cookie: active.header() });
          active.take(ping);
          near(active.session()!.expires, clock + 60 * MIN, `${tag}: renewed by the activity ping at ${t} min`);
        }
      }
      assert.ok(active.session(), `${tag}: the cookie is still in the browser at 3 h`);
      assert.equal(await serverRead(w, active), 200, `${tag}: active for 3 h → still signed in`);
      // Control: the same 3 h without renewal (today's behaviour) is signed out.
      const unrenewed = new Jar();
      unrenewed.cookies.set(SESSION, { value: firstToken, expires: Infinity, attrs: [] });
      assert.equal(await serverRead(w, unrenewed), 401, `${tag}: control: the sign-in token alone is dead at 3 h`);
      advance(1);
    }
    console.log(`ok: ${mode}: 50-min renewal (now + 1 h), host-only, refused on other hosts, 61 min idle → 401, 3 h active → 200`);

    // ── (2) never resurrect a session the per-request check refuses ───────
    const w = WHERE[0];
    const refusedCase = async (label: string, breakIt: () => Promise<void>, restore: () => Promise<void>) => {
      const jar = await signIn(w, emailOf(w), new Jar());
      advance(10);
      await breakIt();
      const nav = await navigate(w, jar);
      assert.equal(nav.renewed.length, 0, `${mode}, ${label}: no renewed (and no cleared) cookie`);
      assert.ok(nav.res.status < 300, `${mode}, ${label}: the page is still served (it redirects to sign-in itself)`);
      assert.equal(await serverRead(w, jar), 401, `${mode}, ${label}: the session ends`);
      await restore();
    };
    const rid = accounts.reception;
    await refusedCase(
      "a changed password",
      async () => void (await db.execute(sql`UPDATE users SET password_hash = ${await bcrypt.hash("mock-pass-changed", 4)} WHERE id = ${rid}`)),
      async () => void (await db.execute(sql`UPDATE users SET password_hash = ${hash} WHERE id = ${rid}`)),
    );
    await refusedCase(
      "the account moved to another site",
      async () => void (await db.execute(sql`UPDATE users SET site = 'vox', email = 'renew-moved@example.com' WHERE id = ${rid}`)),
      async () => void (await db.execute(sql`UPDATE users SET site = 'reception', email = 'renew-reception@example.com' WHERE id = ${rid}`)),
    );
    await refusedCase(
      "a missing row",
      async () => void (await db.execute(sql`DELETE FROM users WHERE id = ${rid}`)),
      async () =>
        void (await db.execute(sql`INSERT INTO users (id, email, password_hash, role, email_verified, site) VALUES (${rid}, 'renew-reception@example.com', ${hash}, 'user', true, 'reception')`)),
    );
    console.log(`ok: ${mode}: a changed password / another site / a missing row → no renewal, the session ends`);

    // ── (3) a request without a session cookie: no Set-Cookie ─────────────
    for (const x of WHERE) {
      const nav = await navigate(x, new Jar());
      assert.equal(nav.renewed.length, 0, `${mode}, ${x.label}: no session cookie → none written`);
    }
    console.log(`ok: ${mode}: no session cookie → no Set-Cookie`);
  }

  console.log("session-renewal-db: ok");
  process.exit(0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
