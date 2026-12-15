// FLOW 5 (VP order): SESSION RENEWAL (30/11: everyone was signed out 1 h
// after SIGN-IN because auth() dropped the renewed cookie; fixed by #507).
//
// How the session works (auth.ts session: JWT strategy, maxAge 1 h): the
// cookie is an Auth.js JWE whose `exp` the SERVER checks against its own
// clock on every read (@auth/core jwt.js decode: jose jwtDecrypt, 15 s
// tolerance; `iat` is never consulted). A read that accepts it re-issues it
// with exp = now + 1 h (@auth/core lib/actions/session.js), and the browser
// receives that re-issue on a full page load (proxy.ts → lib/auth/
// session-renewal.ts) or on IdleWatcher's activity ping to the session
// endpoint (lib/auth/session-keepalive.ts). updateAge throttles database
// sessions only: with JWT every accepted read renews.
//
// The clock jump, without app code: since only the token's own `exp` against
// the server's clock decides, "N minutes pass" is the token AGEING by N
// minutes. The suite decrypts its OWN mock session's cookie with the run's
// throwaway AUTH_SECRET (handed by the runner in the mode-600 accounts file,
// never printed), re-issues the same claims with exp moved N minutes earlier,
// and puts it back in the browser: to the server that is exactly the token a
// browser holds N minutes later. The app, its clock and its secret handling
// are untouched. The in-app ping's 10-minute throttle runs on the BROWSER's
// clock: Playwright's page.clock fast-forwards it.
//
// Checks (browser-18 active, browser-19 idle):
//   1. presence of the sensors: a real sign-in yields a session cookie this
//      suite can read, exp = now + 1 h; the session endpoint names the user;
//   2. a full page load 55 min after sign-in (past updateAge, 5 min before
//      the original expiry) re-issues the cookie: exp moves to now + 1 h;
//   3. 30 min later (85 min after sign-in: 25 min PAST the original expiry),
//      in-app activity (a key press) pings the session endpoint, which
//      re-issues it again; a page load then is still signed in;
//   4. idle: 59 min after sign-in a page load is still signed in (the
//      presence control of the sign-out sensor); 61 min after sign-in, with
//      the cookie still SENT by the browser, the page sends the user to
//      sign-in, no live session cookie comes back, the endpoint names nobody.
import { readFileSync } from "node:fs";

import { decode, encode } from "next-auth/jwt";
import type { BrowserContext, Cookie, Page, Response } from "playwright-core";

import { ACCOUNTS, BASE, assert, capture, locale, newSession, ok, runSuite, signIn, until, type L } from "./helpers";
import { rejoinSetCookies, setCookieExpires } from "./set-cookie";

const MAX_AGE_S = 60 * 60; // auth.ts session.maxAge
const UPDATE_AGE_S = 60 * 5; // auth.ts session.updateAge
const PING_EVERY = "10:01"; // > lib/auth/session-keepalive.ts SESSION_PING_EVERY_MS (10 min)
const SESSION_COOKIE = /^(?:__Secure-)?authjs\.session-token(?:\.\d+)?$/;
const SESSION_ENDPOINT = "/api/admin/auth/session";
const PAGE = (l: string) => `/${l}/dashboard/my-agent?tile=business`;
// Slack for the seconds between the server's re-issue and our read.
const SLACK_S = 120;

const nowS = () => Math.floor(Date.now() / 1000);

function authSecret(): string {
  const file = process.env.BROWSER_ACCOUNTS_FILE;
  const s = file ? (JSON.parse(readFileSync(file, "utf8")) as { authSecret?: string }).authSecret : undefined;
  if (!s) {
    throw new Error(
      "session-renewal needs the started app's AUTH_SECRET to age its own mock session: run standalone, or pass --auth-secret-file <path> with --base-url (scripts/tests/browser/README.md)",
    );
  }
  return s;
}

/** The browser's one session cookie (a chunked one fails loudly: this suite reads a single token). */
async function sessionCookie(context: BrowserContext): Promise<Cookie | undefined> {
  const all = (await context.cookies(BASE())).filter((c) => SESSION_COOKIE.test(c.name));
  assert.ok(all.length <= 1 && !all.some((c) => /\.\d+$/.test(c.name)), `expected one unchunked session cookie, got ${all.map((c) => c.name).join(", ")}`);
  return all[0];
}

type Token = Record<string, unknown> & { sub?: string; exp?: number; iat?: number };

async function readToken(c: Cookie, secret: string): Promise<Token> {
  const t = (await decode({ token: c.value, secret, salt: c.name })) as Token | null;
  assert.ok(t && typeof t.exp === "number", "the session cookie decodes with the run's AUTH_SECRET");
  return t;
}

/**
 * Puts back in the browser the token as it will be `minutes` later: same
 * claims, exp moved `minutes` earlier (the server sees only exp vs its clock).
 * The browser keeps it until `browserExpires` (default: its exp, like a real
 * cookie). Returns the new exp.
 */
async function ageSession(context: BrowserContext, from: Cookie, secret: string, minutes: number, browserExpires?: number): Promise<number> {
  const t = await readToken(from, secret);
  const exp = (t.exp as number) - minutes * 60;
  const claims: Token = { ...t };
  delete claims.exp;
  delete claims.iat;
  delete claims.jti;
  // encode() stamps exp = now + maxAge: maxAge = the time left.
  const value = await encode({ token: claims, secret, salt: from.name, maxAge: exp - nowS() });
  await context.addCookies([{ ...from, value, expires: browserExpires ?? exp }]);
  return exp;
}

/** The session Set-Cookie values of a response (the value withheld). */
async function sessionSetCookies(r: Response | null): Promise<{ name: string; expires: number; empty: boolean }[]> {
  if (!r) return [];
  // Rejoined first: WebKit's Playwright splits a Set-Cookie at the comma inside its Expires date.
  return rejoinSetCookies((await r.headersArray()).filter((h) => h.name.toLowerCase() === "set-cookie").map((h) => h.value))
    .filter((v) => SESSION_COOKIE.test(v.slice(0, v.indexOf("="))))
    .map((v) => ({ name: v.slice(0, v.indexOf("=")), expires: setCookieExpires(v), empty: /^[^=]+=;/.test(v) }));
}

/** A full page load of the settings page; returns the document response, with the app's own Business tile loaded. */
async function loadSignedIn(page: Page, L: L): Promise<Response | null> {
  const r = await page.goto(`${BASE()}${PAGE(L.code)}`);
  await until(`« ${L.KB.learnTitle} » (signed in, on the settings page)`, page.getByText(L.KB.learnTitle, { exact: true }).first().waitFor());
  assert.ok(!/\/login(\/|$)/.test(new URL(page.url()).pathname), `still signed in, got ${page.url()}`);
  return r;
}

/** Who the session endpoint names (through the browser context's own cookies); "" = nobody. */
async function endpointUser(context: BrowserContext): Promise<string> {
  const r = await context.request.get(`${BASE()}${SESSION_ENDPOINT}`);
  assert.equal(r.status(), 200, `GET ${SESSION_ENDPOINT}`);
  const body = (await r.json()) as { user?: { email?: string } } | null;
  return body?.user?.email ?? "";
}

void runSuite(async () => {
  const secret = authSecret();
  const L = locale("fr");
  const [active, idle] = ACCOUNTS["session-renewal"];

  // ── Active user (browser-18) ──────────────────────────────────────────
  {
    const { context, page } = await newSession("fr", 1280);
    // The browser's clock is Playwright's from the first load (it runs at
    // real speed; fast-forwarded only for IdleWatcher's ping throttle).
    await page.clock.install();
    await signIn(page, "fr", active);
    await loadSignedIn(page, L);

    // 1. Presence of the sensors.
    const signedIn = await sessionCookie(context);
    assert.ok(signedIn, "a session cookie after the real sign-in");
    const t0 = await readToken(signedIn, secret);
    assert.ok(typeof t0.sub === "string" && t0.sub.length > 0, "the token names the account");
    const left0 = (t0.exp as number) - nowS();
    assert.ok(left0 > MAX_AGE_S - SLACK_S && left0 <= MAX_AGE_S + 15, `exp = now + 1 h after sign-in, got now + ${left0}s`);
    assert.equal(await endpointUser(context), `browser-${String(active).padStart(2, "0")}@example.com`);
    ok(`sensors: the real sign-in's cookie decodes with the run's secret (exp = now + ${left0}s); the session endpoint names browser-${active}`);

    // 2. A full page load 55 min after sign-in.
    const c1 = (await sessionCookie(context))!;
    const exp55 = await ageSession(context, c1, secret, 55);
    // The sign-in's own expiry (sign-in + 1 h) on this aged timeline.
    let originalExpiry = exp55;
    assert.ok(exp55 - nowS() > 0 && exp55 - nowS() <= 5 * 60 + 15 && 55 * 60 > UPDATE_AGE_S, "aged to 55 min after sign-in: 5 min left, past updateAge");
    const r2 = await loadSignedIn(page, L);
    const set2 = await sessionSetCookies(r2);
    assert.ok(set2.length === 1 && !set2[0].empty, `the page load re-issued the session cookie, got ${JSON.stringify(set2)}`);
    const t2 = await readToken((await sessionCookie(context))!, secret);
    const left2 = (t2.exp as number) - nowS();
    assert.ok(left2 > MAX_AGE_S - SLACK_S, `renewed: exp = now + 1 h, got now + ${left2}s`);
    assert.ok((t2.exp as number) - exp55 >= 55 * 60 - SLACK_S, "the renewed exp is ~55 min later than the aged one");
    // PRIMARY (every engine): the expiry the browser actually STORED moved ~1 h out. A cookie whose
    // stored expiry stayed at the aged one would sign the customer out at that time.
    const renewedStored = (expires: number) => expires - exp55 >= 55 * 60 - SLACK_S && expires - nowS() > MAX_AGE_S - SLACK_S;
    const kept2 = (await sessionCookie(context))!;
    assert.ok(renewedStored(kept2.expires), `the browser keeps the renewed cookie ~1 h (stored expiry now + ${Math.round(kept2.expires - nowS())}s)`);
    // Presence control: the same rule on a stored expiry that did NOT move (the aged one) → RED.
    assert.ok(!renewedStored(exp55), "presence: an expiry that stayed at the aged one fails the stored-expiry check");
    // SECOND: the Set-Cookie header's own Expires (rejoined: WebKit splits it at the date's comma).
    assert.ok(set2[0].expires - exp55 >= 55 * 60 - SLACK_S, `the cookie's own Expires moved too (header: ${set2[0].expires})`);
    ok(`55 min after sign-in: a full page load re-issued the cookie, exp now + ${Math.round(left2 / 60)} min (was now + ${Math.round((exp55 - nowS()) / 60)} min)`);

    // 3. 30 min later: 85 min after sign-in, 25 min past the original expiry.
    const c3 = (await sessionCookie(context))!;
    const exp85 = await ageSession(context, c3, secret, 30);
    originalExpiry -= 30 * 60;
    assert.ok(nowS() - originalExpiry >= 25 * 60 - 15, "aged to 85 min after sign-in: the original expiry is 25 min behind");
    assert.ok(exp85 > nowS(), "the renewed session itself is still live (30 min left)");
    // In-app activity: IdleWatcher pings at most every 10 min of the browser's clock.
    const ping = page.waitForResponse((r) => new URL(r.url()).pathname === SESSION_ENDPOINT && r.request().method() === "GET", { timeout: 15_000 });
    await page.clock.fastForward(PING_EVERY);
    await page.keyboard.press("Shift");
    const r3 = await until("IdleWatcher's activity ping to the session endpoint", ping);
    const set3 = await sessionSetCookies(r3);
    assert.ok(set3.length === 1 && !set3[0].empty, `the activity ping re-issued the session cookie, got ${JSON.stringify(set3)}`);
    const t3 = await readToken((await sessionCookie(context))!, secret);
    const left3 = (t3.exp as number) - nowS();
    assert.ok(left3 > MAX_AGE_S - SLACK_S, `renewed by activity: exp = now + 1 h, got now + ${left3}s`);
    assert.ok((t3.exp as number) - exp85 >= 30 * 60 - SLACK_S, "the renewed exp is ~30 min later than the aged one");
    await loadSignedIn(page, L);
    assert.ok(await endpointUser(context), "the session endpoint still names the user");
    await capture(page, "active-85min");
    ok(`85 min after sign-in (25 min past the original expiry): a key press renewed it (now + ${Math.round(left3 / 60)} min); still signed in`);
    await context.close();
  }

  // ── Idle user (browser-19) ────────────────────────────────────────────
  {
    const { context, page } = await newSession("fr", 1280);
    await signIn(page, "fr", idle);
    await loadSignedIn(page, L);
    const original = await sessionCookie(context);
    assert.ok(original, "a session cookie after the real sign-in");

    // 4a. Presence: 59 min idle, 1 min left: still signed in.
    await ageSession(context, original, secret, 59);
    await loadSignedIn(page, L);
    assert.ok(await endpointUser(context), "59 min idle: the session endpoint names the user");
    ok("59 min idle: the page loads signed in (the sign-out sensor's presence control)");

    // 4b. 61 min idle: the same sign-in's token, 1 min past its expiry. The
    //     browser is made to keep SENDING it (Expires an hour away): the
    //     server's own expiry check is what is under test, not the browser's.
    const exp61 = await ageSession(context, original, secret, 61, nowS() + MAX_AGE_S);
    assert.ok(exp61 < nowS() - 15, "aged past exp + the 15 s tolerance");
    const sent: Promise<string>[] = [];
    const docs: Response[] = [];
    const onReq = (r: import("playwright-core").Request) => {
      if (r.resourceType() === "document") sent.push(r.allHeaders().then((h) => h.cookie ?? ""));
    };
    const onRes = (r: Response) => {
      if (r.request().resourceType() === "document") docs.push(r);
    };
    page.on("request", onReq);
    page.on("response", onRes);
    await page.goto(`${BASE()}${PAGE("fr")}`);
    await until("the idle user to land on the sign-in page", page.waitForURL((u) => /\/login(\/|$)/.test(u.pathname), { timeout: 15_000 }));
    page.off("request", onReq);
    page.off("response", onRes);
    const cookies = await Promise.all(sent);
    // A document request of this navigation CARRIED the expired session cookie (any of them: WebKit's
    // Playwright reports no Cookie header on the FIRST navigation request; its redirect to /login carries
    // it, and Chromium reports both: seen 15/12). So the sign-out comes from the server's expiry check.
    const carried = cookies.filter((c) => /(?:^|;\s*)(?:__Secure-)?authjs\.session-token=/.test(c)).length;
    assert.ok(carried > 0, `the page navigation CARRIED the expired session cookie (${carried} of ${cookies.length} document requests reported it)`);
    const live = (await Promise.all(docs.map(sessionSetCookies))).flat().filter((c) => !c.empty && c.expires > nowS());
    assert.deepEqual(live, [], "no live session cookie was issued for the expired token");
    assert.equal(await endpointUser(context), "", "61 min idle: the session endpoint names nobody");
    await capture(page, "idle-61min");
    ok(`61 min idle: the request carried the expired cookie, the page went to ${new URL(page.url()).pathname}, nothing renewed, the endpoint names nobody`);
    await context.close();
  }
});
