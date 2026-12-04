// Ops stage 2 (unset AUTH_URL / NEXTAUTH_URL in prod): the per-host auth
// proof against a PRODUCTION server (`next build` + `next start`) started by
// scripts/per-host-auth-prod-db.sh with AUTH_URL and NEXTAUTH_URL UNSET and
// SITE_HOSTS in the production shape (reception = apex + www, vox; no leads).
// Driven over HTTP with Host headers only (node:http: fetch would drop Host).
// Nothing leaves the machine: the server's outbound hook records Resend and
// blocks everything else (scripts/tests/fixtures/per-host-auth/outbound.mjs).
// Every measured value is printed ("measured: ..."), and recorded in
// docs/ops/per-host-auth.md.
//
// Plain `npm test` skips it. Run it with:  bash scripts/per-host-auth-prod-db.sh
// Mock data only (example.com).

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import http from "node:http";

const BASE = process.env.PER_HOST_AUTH_BASE;
const DB_URL = process.env.PER_HOST_AUTH_DB_URL;
const RECORD = process.env.PER_HOST_AUTH_RECORD;
if (!BASE || !DB_URL || !RECORD) {
  console.log("skip: per-host auth production run (see scripts/per-host-auth-prod-db.sh)");
  process.exit(0);
}
for (const u of [BASE, DB_URL]) {
  const h = new URL(u).hostname;
  if (h !== "127.0.0.1" && h !== "localhost") throw new Error(`refusing non-local host ${h}`);
}

const RECEPTION = "aitamara.example.com";
const WWW = "www.aitamara.example.com";
const VOX = "vox.aitamara.example.com";
const UNKNOWN = "web-production.up.railway.example.com";
const RELAY = { "x-tamara-site-host": VOX, "x-tamara-site-proxy-secret": "per-host-auth-mock-proxy-secret" };
const AUTH = "/api/admin/auth";
const SESSION = "__Secure-authjs.session-token";
const EMAIL = "both@example.com";
const P = "mock-pass-reception-auth";
const Q = "mock-pass-vox-auth";
const id = (n: number) => `00000000-0000-4000-8000-${n.toString(16).padStart(12, "0")}`;
const R_ID = id(0xa01);
const V_ID = id(0xa02);

type Res = { status: number; location: string | null; setCookies: string[]; headers: http.IncomingHttpHeaders; body: string };

/** One request to the production server, Host = `host` (+ extra headers). */
function req(method: string, host: string, path: string, opts: { headers?: Record<string, string>; body?: Buffer | string } = {}): Promise<Res> {
  const base = new URL(BASE!);
  return new Promise((resolve, reject) => {
    const r = http.request(
      { host: base.hostname, port: base.port, method, path, headers: { host, "x-forwarded-proto": "https", "accept-language": "fr", ...opts.headers } },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (c) => chunks.push(c));
        res.on("end", () => {
          const sc = res.headers["set-cookie"] ?? [];
          resolve({ status: res.statusCode ?? 0, location: (res.headers.location as string | undefined) ?? null, setCookies: sc, headers: res.headers, body: Buffer.concat(chunks).toString("utf8") });
        });
      },
    );
    r.on("error", reject);
    if (opts.body) r.write(opts.body);
    r.end();
  });
}

const pairs = (res: Res) => res.setCookies.map((c) => c.split(";")[0]);
const cookieOf = (res: Res, name: string) => res.setCookies.find((c) => c.startsWith(`${name}=`));
const valueOf = (setCookie: string | undefined) => setCookie?.split(";")[0].split("=").slice(1).join("=");
const attrs = (setCookie: string) =>
  setCookie
    .split(";")
    .slice(1)
    .map((a) => a.trim().split("=")[0].toLowerCase());
const domainOf = (setCookie: string) => /;\s*domain=([^;]+)/i.exec(setCookie)?.[1] ?? null;

function measured(label: string, value: unknown) {
  console.log(`  measured: ${label} = ${typeof value === "string" ? value : JSON.stringify(value)}`);
}

function records(): Record<string, unknown>[] {
  return readFileSync(RECORD!, "utf8")
    .split("\n")
    .filter(Boolean)
    .map((l) => JSON.parse(l) as Record<string, unknown>);
}

const decode = (s: string) =>
  s.replace(/&quot;/g, '"').replace(/&#x27;/g, "'").replace(/&#39;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");

/** The <form>s of a page: their inputs (name → value, hidden or not). */
function formsOf(html: string): Map<string, string>[] {
  const out: Map<string, string>[] = [];
  for (const m of html.matchAll(/<form\b[\s\S]*?<\/form>/g)) {
    const fields = new Map<string, string>();
    for (const i of m[0].matchAll(/<input\b[^>]*>/g)) {
      const name = /\bname="([^"]*)"/.exec(i[0])?.[1];
      if (!name) continue;
      fields.set(decode(name), decode(/\bvalue="([^"]*)"/.exec(i[0])?.[1] ?? ""));
    }
    out.push(fields);
  }
  return out;
}

/** A progressive-enhancement server-action POST (what a browser sends without JS). */
async function postForm(host: string, path: string, fields: Map<string, string>, extra: Record<string, string> = {}, cookie = ""): Promise<Res> {
  const fd = new FormData();
  for (const [k, v] of fields) fd.append(k, v);
  const r = new Request("http://form.invalid/", { method: "POST", body: fd });
  const body = Buffer.from(await r.arrayBuffer());
  return req("POST", host, path, {
    headers: { "content-type": r.headers.get("content-type")!, origin: `https://${extra["x-tamara-site-host"] ?? host}`, ...(cookie ? { cookie } : {}), ...extra },
    body,
  });
}

async function csrf(host: string, extra: Record<string, string> = {}) {
  const res = await req("GET", host, `${AUTH}/csrf`, { headers: extra });
  assert.equal(res.status, 200, `${host}: /csrf`);
  return { token: (JSON.parse(res.body) as { csrfToken: string }).csrfToken, cookie: pairs(res).join("; ") };
}

/** Auth.js credentials sign-in through the route handler. */
async function apiSignIn(host: string, extra: Record<string, string>, password: string, callbackUrl: string) {
  const c = await csrf(host, extra);
  const res = await req("POST", host, `${AUTH}/callback/credentials`, {
    headers: { ...extra, cookie: c.cookie, "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ csrfToken: c.token, email: EMAIL, password, callbackUrl }).toString(),
  });
  return res;
}

async function sessionUser(host: string, extra: Record<string, string>, token: string): Promise<string | null> {
  const res = await req("GET", host, `${AUTH}/session`, { headers: { ...extra, cookie: `${SESSION}=${token}` } });
  const body = JSON.parse(res.body || "null") as { user?: { id?: string } } | null;
  return body?.user?.id ?? null;
}

function assertHostOnly(res: Res, label: string) {
  for (const c of res.setCookies) {
    assert.equal(domainOf(c), null, `${label}: ${c.split("=")[0]} has no Domain attribute (host-only)`);
  }
}

async function main() {
  const postgres = (await import("postgres")).default;
  const bcrypt = (await import("bcryptjs")).default;
  const sql = postgres(DB_URL!, { max: 1, onnotice: () => {} });

  // ── Setup: the same e-mail on reception and vox (allowed since SITE9) ───
  await sql`INSERT INTO users (id, email, password_hash, role, email_verified, site) VALUES
    (${R_ID}, ${EMAIL}, ${await bcrypt.hash(P, 4)}, 'user', true, 'reception'),
    (${V_ID}, ${EMAIL}, ${await bcrypt.hash(Q, 4)}, 'user', true, 'vox')`;
  console.log("ok: setup (both@example.com on reception and on vox, different passwords)");

  // ── (a) Password sign-in, Auth.js route handler, per host ───────────────
  const tokens: Record<string, string> = {};
  for (const [label, host, extra, password, callbackUrl, wantOrigin] of [
    ["reception", RECEPTION, {}, P, "/dashboard", `https://${RECEPTION}`],
    ["vox", VOX, {}, Q, "/fr/compte/agents", `https://${VOX}`],
    ["vox (relay)", RECEPTION, RELAY, Q, "/fr/compte/agents", `https://${VOX}`],
  ] as const) {
    const res = await apiSignIn(host, extra, password, callbackUrl);
    const session = cookieOf(res, SESSION);
    assert.ok(session, `${label}: a session cookie`);
    assertHostOnly(res, `${label} sign-in`);
    assert.ok(attrs(session).includes("secure") && attrs(session).includes("httponly"), `${label}: Secure; HttpOnly`);
    assert.equal(new URL(res.location!).origin, wantOrigin, `${label}: Location on its own origin`);
    measured(`(a) API sign-in ${label}: status`, res.status);
    measured(`(a) API sign-in ${label}: Location`, res.location);
    measured(`(a) API sign-in ${label}: session Set-Cookie attributes`, session.split(";").slice(1).map((s) => s.trim()).join("; "));
    tokens[label] = valueOf(session)!;
  }
  // The wrong site's password opens nothing.
  for (const [label, host, password] of [["reception with the vox password", RECEPTION, Q], ["vox with the reception password", VOX, P]] as const) {
    const res = await apiSignIn(host, {}, password, "/");
    assert.equal(cookieOf(res, SESSION), undefined, `${label}: no session`);
    assert.equal(new URL(res.location!).host, host, `${label}: the error redirect stays on ${host}`);
    measured(`(a) ${label}: Location`, res.location);
  }
  // Each session is its own host's account; on the other host it reads as signed out.
  assert.equal(await sessionUser(RECEPTION, {}, tokens.reception), R_ID);
  assert.equal(await sessionUser(VOX, {}, tokens.vox), V_ID);
  assert.equal(await sessionUser(RECEPTION, RELAY, tokens["vox (relay)"]), V_ID);
  assert.equal(await sessionUser(VOX, {}, tokens.reception), null, "a reception session on vox: signed out");
  assert.equal(await sessionUser(RECEPTION, {}, tokens.vox), null, "a vox session on reception: signed out");
  console.log("ok: (a) API sign-in: host-only Secure cookies, each Location on its own host, sessions do not cross hosts");

  // www: listed in SITE_HOSTS (reception), no DNS today. Measured, not wished.
  {
    const res = await apiSignIn(WWW, {}, P, "/dashboard");
    assertHostOnly(res, "www sign-in");
    measured("(a) API sign-in on www: Location", res.location);
    assert.equal(new URL(res.location!).host, WWW, "www: the Auth.js origin is the allow-listed host itself (www)");
    const page = await req("GET", WWW, "/fr/login");
    measured("(a) page GET www/fr/login: status + Location", `${page.status} ${page.location}`);
  }
  // A host outside SITE_HOSTS (e.g. Railway's own domain): reception's origin.
  {
    const res = await apiSignIn(UNKNOWN, {}, P, "/dashboard");
    assertHostOnly(res, "unknown-host sign-in");
    assert.equal(new URL(res.location!).origin, `https://${RECEPTION}`, "unknown host: Location on reception's canonical origin");
    measured("(a) API sign-in on a host outside SITE_HOSTS: Location", res.location);
    // A forged X-Forwarded-Host never becomes the auth origin.
    const forged = await apiSignIn(RECEPTION, { "x-forwarded-host": "evil.example" }, P, "/dashboard");
    assert.equal(new URL(forged.location!).origin, `https://${RECEPTION}`, "forged x-forwarded-host ignored");
    measured("(a) API sign-in with a forged X-Forwarded-Host: Location", forged.location);
  }

  // ── (a) Password sign-in through the real SERVER ACTIONS (the pages) ────
  {
    const page = await req("GET", RECEPTION, "/fr/login");
    assert.equal(page.status, 200, "reception /fr/login");
    const form = formsOf(page.body).find((f) => [...f.keys()].some((k) => k.startsWith("$ACTION_REF_")) && f.has("callbackUrl"));
    assert.ok(form, "reception: the credentials form");
    form.set("email", EMAIL);
    form.set("password", P);
    const res = await postForm(RECEPTION, "/fr/login", form);
    const session = cookieOf(res, SESSION);
    assert.ok(session, `reception action: a session cookie (status ${res.status})`);
    assertHostOnly(res, "reception action sign-in");
    measured("(a) reception server action sign-in: status + Location", `${res.status} ${res.location}`);
    measured("(a) reception server action sign-in: session Set-Cookie attributes", session.split(";").slice(1).map((s) => s.trim()).join("; "));
    if (res.location) assert.equal(new URL(res.location, `https://${RECEPTION}`).host, RECEPTION, "reception action: Location on reception");
    assert.equal(await sessionUser(RECEPTION, {}, valueOf(session)!), R_ID);
    tokens.receptionAction = valueOf(session)!;
  }
  for (const [label, host, extra] of [["vox", VOX, {}], ["vox (relay)", RECEPTION, RELAY]] as const) {
    const page = await req("GET", host, "/fr/connexion", { headers: extra });
    assert.equal(page.status, 200, `${label} /fr/connexion`);
    const form = formsOf(page.body).find((f) => [...f.keys()].some((k) => k.startsWith("$ACTION_")) && f.has("password"));
    assert.ok(form, `${label}: the sign-in form (${formsOf(page.body).map((f) => [...f.keys()].join(",")).join(" | ")})`);
    form.set("email", EMAIL);
    form.set("password", Q);
    const res = await postForm(host, "/fr/connexion", form, extra);
    const session = cookieOf(res, SESSION);
    assert.ok(session, `${label} action: a session cookie (status ${res.status})`);
    assertHostOnly(res, `${label} action sign-in`);
    measured(`(a) ${label} server action sign-in: status + Location`, `${res.status} ${res.location}`);
    measured(`(a) ${label} server action sign-in: session Set-Cookie attributes`, session.split(";").slice(1).map((s) => s.trim()).join("; "));
    if (res.location) assert.equal(new URL(res.location, `https://${VOX}`).host, VOX, `${label} action: Location on vox`);
    assert.equal(await sessionUser(VOX, {}, valueOf(session)!), V_ID, `${label} action: the vox account`);
    assert.equal(await sessionUser(RECEPTION, {}, valueOf(session)!), null, `${label} action: signed out on reception`);
    tokens[`${label} action`] = valueOf(session)!;
  }
  // The sliding session (proxy.ts renews it on a full page load): the renewed
  // cookie is host-only too, on the host of the page.
  for (const [label, host, path, token] of [
    ["reception", RECEPTION, "/fr/dashboard", tokens.receptionAction],
    ["vox", VOX, "/fr/compte/agents", tokens["vox action"]],
  ] as const) {
    const res = await req("GET", host, path, { headers: { cookie: `${SESSION}=${token}`, "sec-fetch-dest": "document", accept: "text/html" } });
    const renewed = cookieOf(res, SESSION);
    assert.ok(renewed, `${label}: the page load renews the session (status ${res.status} ${res.location})`);
    assertHostOnly(res, `${label} renewal`);
    measured(`(a) session renewal on a ${label} page load: status + renewed Set-Cookie attributes`, `${res.status}; ${renewed.split(";").slice(1).map((x) => x.trim()).join("; ")}`);
  }
  console.log("ok: (a) server-action sign-in and the page-load renewal on reception and vox: host-only cookie, own account");

  // ── (b) Sign-out per host ───────────────────────────────────────────────
  for (const [label, host, extra, token] of [
    ["reception", RECEPTION, {}, tokens.reception],
    ["vox", VOX, {}, tokens.vox],
  ] as const) {
    const c = await csrf(host, extra);
    const res = await req("POST", host, `${AUTH}/signout`, {
      headers: { ...extra, cookie: `${c.cookie}; ${SESSION}=${token}`, "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ csrfToken: c.token, callbackUrl: "/" }).toString(),
    });
    const cleared = cookieOf(res, SESSION);
    assert.ok(cleared, `${label}: the session cookie is cleared`);
    assert.match(cleared, /Max-Age=0|Expires=Thu, 01 Jan 1970/i, `${label}: expired`);
    assertHostOnly(res, `${label} sign-out`);
    assert.equal(new URL(res.location!).host, host, `${label}: sign-out Location on its own host`);
    measured(`(b) sign-out ${label}: status + Location`, `${res.status} ${res.location}`);
    measured(`(b) sign-out ${label}: cleared Set-Cookie attributes`, cleared.split(";").slice(1).map((s) => s.trim()).join("; "));
  }
  console.log("ok: (b) sign-out clears the host-only cookie on its own host and lands there");

  // ── (c) Password reset request per host → the e-mail's link host ────────
  type Mail = { body: { from: string; to: string[]; subject: string; html: string; text?: string } };
  // E-mails may go out after the response (next/server after()): wait up to 5 s.
  const emailsAfter = async (n: number, want = 1): Promise<Mail[]> => {
    for (let i = 0; i < 50; i++) {
      const got = records().filter((r) => r.kind === "email").slice(n) as Mail[];
      if (got.length >= want) return got;
      await new Promise((r) => setTimeout(r, 100));
    }
    return records().filter((r) => r.kind === "email").slice(n) as Mail[];
  };
  const linksIn = (s: string) => [...new Set([...s.matchAll(/https?:\/\/[^\s"'<>)]+/g)].map((m) => m[0]))];
  for (const [label, host, extra, wantHost] of [
    ["reception", RECEPTION, {}, RECEPTION],
    ["vox", VOX, {}, VOX],
    ["vox (relay)", RECEPTION, RELAY, VOX],
  ] as const) {
    // The 60 s per-address cooldown and the one active link per account:
    // each request starts from a clean slate (mock database).
    await sql`DELETE FROM password_resets`;
    await sql`DELETE FROM app_settings WHERE key LIKE 'rate_limit:%'`;
    const n = records().filter((r) => r.kind === "email").length;
    const res = await req("POST", host, "/api/auth/password-reset/request", {
      headers: { ...extra, "content-type": "application/json", "x-forwarded-for": `203.0.113.${label.length}` },
      body: JSON.stringify({ email: EMAIL, locale: "fr" }),
    });
    assert.equal(res.status, 200, `${label}: reset request ${res.body}`);
    const sent = await emailsAfter(n);
    assert.equal(sent.length, 1, `${label}: exactly one e-mail recorded`);
    const reset = [...linksIn(sent[0].body.html), ...linksIn(sent[0].body.text ?? "")].filter((l) => l.includes("#token="));
    assert.ok(reset.length > 0, `${label}: a reset link`);
    for (const l of reset) assert.equal(new URL(l).host, wantHost, `${label}: the reset link is on ${wantHost}`);
    measured(`(c) reset ${label}: from`, sent[0].body.from);
    measured(`(c) reset ${label}: link (token elided)`, reset[0].replace(/#token=.*/, "#token=<elided>"));
  }
  console.log("ok: (c) each reset e-mail links to the host it was requested from");

  // ── (d) Google sign-in start per host → the redirect_uri sent to Google ──
  for (const [label, host, extra, want] of [
    ["reception", RECEPTION, {}, `https://${RECEPTION}${AUTH}/callback/google`],
    ["vox", VOX, {}, `https://${VOX}${AUTH}/callback/google`],
    ["vox (relay)", RECEPTION, RELAY, `https://${VOX}${AUTH}/callback/google`],
    ["www", WWW, {}, `https://${WWW}${AUTH}/callback/google`],
    ["host outside SITE_HOSTS", UNKNOWN, {}, `https://${RECEPTION}${AUTH}/callback/google`],
  ] as const) {
    const c = await csrf(host, extra);
    const res = await req("POST", host, `${AUTH}/signin/google`, {
      headers: { ...extra, cookie: c.cookie, "content-type": "application/x-www-form-urlencoded", "x-auth-return-redirect": "1" },
      body: new URLSearchParams({ csrfToken: c.token, callbackUrl: "/" }).toString(),
    });
    assert.equal(res.status, 200, `${label}: signin/google ${res.body}`);
    const url = new URL((JSON.parse(res.body) as { url: string }).url);
    assert.equal(url.origin + url.pathname, "https://accounts.google.com/o/oauth2/v2/auth", `${label}: Google's consent page`);
    assert.equal(url.searchParams.get("redirect_uri"), want, `${label}: redirect_uri`);
    assertHostOnly(res, `${label} Google start (state / pkce cookies)`);
    measured(`(d) Google start ${label}: redirect_uri`, url.searchParams.get("redirect_uri"));
  }
  {
    // The reception page's Google button: the server action (signIn("google")).
    const page = await req("GET", RECEPTION, "/fr/login");
    const form = formsOf(page.body).find((f) => [...f.keys()].some((k) => k.startsWith("$ACTION_ID_")));
    assert.ok(form, "reception: the Google form");
    const res = await postForm(RECEPTION, "/fr/login", form);
    const loc = res.location ?? "";
    assert.ok(loc.startsWith("https://accounts.google.com/"), `reception Google action: Location to Google (${res.status} ${loc})`);
    assert.equal(new URL(loc).searchParams.get("redirect_uri"), `https://${RECEPTION}${AUTH}/callback/google`);
    assertHostOnly(res, "reception Google action");
    measured("(d) Google start reception server action: redirect_uri", new URL(loc).searchParams.get("redirect_uri"));
  }
  {
    // The vox pages offer Google only in per-host mode: the button is there now.
    for (const path of ["/fr/connexion", "/fr/inscription"]) {
      const page = await req("GET", VOX, path);
      assert.match(page.body, /class="vx-auth__google"/, `vox ${path}: the Google button is rendered (per-host mode)`);
    }
    measured("(d) vox /fr/connexion and /fr/inscription render the Google button", true);
  }
  console.log("ok: (d) every Google start sends Google its own host's callback");

  // ── (e) vox sign-up e-mails ─────────────────────────────────────────────
  {
    const n = records().filter((r) => r.kind === "email").length;
    const page = await req("GET", VOX, "/fr/inscription");
    assert.equal(page.status, 200, "vox /fr/inscription");
    const form = formsOf(page.body).find((f) => [...f.keys()].some((k) => k.startsWith("$ACTION_")) && f.has("email"));
    assert.ok(form, `vox: the sign-up form (${formsOf(page.body).map((f) => [...f.keys()].join(",")).join(" | ")})`);
    form.set("email", "new-vox@example.com");
    for (const k of form.keys()) if (/terms|consent|accept/i.test(k)) form.set(k, "on");
    const res = await postForm(VOX, "/fr/inscription", form, { "x-forwarded-for": "203.0.113.50" });
    measured("(e) vox sign-up action: status + Location", `${res.status} ${res.location}`);
    const sent = await emailsAfter(n);
    assert.equal(sent.length, 1, `vox sign-up: one e-mail recorded (status ${res.status})`);
    const links = [...linksIn(sent[0].body.html), ...linksIn(sent[0].body.text ?? "")];
    for (const l of links) assert.equal(new URL(l).host, VOX, `vox sign-up e-mail: ${l} is on vox`);
    measured("(e) vox verification e-mail: from", sent[0].body.from);
    measured("(e) vox verification e-mail: links", links.length ? links : "none (a code only)");
    if (res.location) assert.equal(new URL(res.location, `https://${VOX}`).host, VOX, "vox sign-up: Location on vox");
  }
  {
    // The same address again, already VERIFIED on vox: the "you already have
    // an account" e-mail, whose links are sign-in / forgot-password.
    const n = records().filter((r) => r.kind === "email").length;
    const page = await req("GET", VOX, "/fr/inscription");
    const form = formsOf(page.body).find((f) => [...f.keys()].some((k) => k.startsWith("$ACTION_")) && f.has("email"))!;
    form.set("email", EMAIL);
    for (const k of form.keys()) if (/terms|consent|accept/i.test(k)) form.set(k, "on");
    const res = await postForm(VOX, "/fr/inscription", form, { "x-forwarded-for": "203.0.113.51" });
    const sent = await emailsAfter(n);
    assert.equal(sent.length, 1, `vox sign-up of a verified address: one e-mail (status ${res.status})`);
    const links = [...linksIn(sent[0].body.html), ...linksIn(sent[0].body.text ?? "")];
    assert.ok(links.length > 0, "the already-registered e-mail has links");
    for (const l of links) assert.equal(new URL(l).host, VOX, `vox already-registered e-mail: ${l} is on vox`);
    measured("(e) vox already-registered e-mail: links", links);
  }
  console.log("ok: (e) vox sign-up e-mails stay on vox");

  // ── (f) Calendar OAuth (reception-only) ─────────────────────────────────
  {
    const signedIn = await apiSignIn(RECEPTION, {}, P, "/dashboard");
    const token = valueOf(cookieOf(signedIn, SESSION))!;
    const res = await req("GET", RECEPTION, "/api/onboarding/google/start?returnTo=/dashboard", { headers: { cookie: `${SESSION}=${token}` } });
    assert.equal(res.status, 307, `calendar start on reception: ${res.status} ${res.body}`);
    const ru = new URL(res.location!).searchParams.get("redirect_uri");
    assert.equal(ru, `https://${RECEPTION}/api/onboarding/google/callback`, "calendar redirect_uri = APP_URL's origin (AUTH_URL unset)");
    measured("(f) calendar start on reception: redirect_uri", ru);
    const vSignedIn = await apiSignIn(VOX, {}, Q, "/fr/compte/agents");
    const vToken = valueOf(cookieOf(vSignedIn, SESSION))!;
    const v = await req("GET", VOX, "/api/onboarding/google/start", { headers: { cookie: `${SESSION}=${vToken}` } });
    assert.equal(v.location, null, "calendar start on vox: no redirect to Google");
    measured("(f) calendar start on vox (vox account): status + body", `${v.status} ${v.body}`);
    const cb = await req("GET", VOX, "/api/onboarding/google/callback?code=x&state=y", { headers: { cookie: `${SESSION}=${vToken}` } });
    assert.equal(cb.status, 404, "calendar callback on vox: 404");
    assert.equal(cb.location, null);
    measured("(f) calendar callback on vox: status", cb.status);
  }
  console.log("ok: (f) the calendar OAuth stays reception-only, its redirect_uri from APP_URL");

  // ── Nothing left the machine ────────────────────────────────────────────
  const all = records();
  const blocked = all.filter((r) => String(r.kind).startsWith("blocked"));
  measured("outbound: e-mails recorded", all.filter((r) => r.kind === "email").length);
  measured("outbound: Google discovery answered locally", all.filter((r) => r.kind === "google_discovery_faked").length);
  measured("outbound: blocked attempts", blocked);
  await sql.end();
  console.log("\nper-host auth production run: all checks passed");
}

main().then(
  () => process.exit(0),
  (e) => {
    console.error(e);
    process.exit(1);
  },
);
