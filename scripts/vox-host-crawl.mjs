#!/usr/bin/env node
// VOX HOST CRAWL — the launch gate for vox.aitamara.com: nothing served on the
// vox host may send a visitor to the reception host (aitamara.com).
//
// What it does, against a RUNNING local production build:
//   - crawls the vox host from / (fr, en), SIGNED OUT, then SIGNED IN as a
//     seeded vox account (real credentials sign-in through the vox form),
//     following every same-host <a href>, form action and redirect;
//   - visits a fixed list of entry points the crawl may miss (ENTRY_POINTS);
//   - runs browser FLOWS (sign-in, sign-out, reset request, reset link, …);
//   - ASSERTS that every Location / x-action-redirect / Link / Refresh header,
//     every href, form action, <link rel=canonical|alternate>, og:url and
//     <meta http-equiv=refresh> is relative or on the vox host, and that no
//     response body contains a reception origin. There is NO allow-list:
//     hosts in THIRD_PARTY_HOSTS (e.g. accounts.google.com) are not
//     reception, they are REPORTED in their own section, never silently ok.
//   - prints url → status → offending value, exits 1 on any offence.
//
// Not part of `npm test` (it needs a server, a database and a browser).
//
// ── SETUP (mock data only; never against production) ─────────────────────
// 1. Throwaway Postgres on 127.0.0.1 (PGPORT default 45970, never 55500–55799):
//      initdb -D "$DIR/pg" -U postgres --auth=trust
//      pg_ctl -D "$DIR/pg" -o "-p 45970 -h 127.0.0.1 -c unix_socket_directories=''" -l "$DIR/pg.log" start
//      createdb -h 127.0.0.1 -p 45970 -U postgres t
//      DATABASE_URL=postgres://postgres@127.0.0.1:45970/t node scripts/migrate.mjs
// 2. Seed (this script; refuses any DATABASE_URL not on 127.0.0.1/localhost):
//      CRAWL_STATE_DIR="$DIR/state" DATABASE_URL=postgres://postgres@127.0.0.1:45970/t \
//        node scripts/vox-host-crawl.mjs --seed
//    It creates crawl@example.test (vox, verified, one agent), other@example.test
//    (vox, one call: the "foreign" id) and an unused reset token for crawl@.
//    The password and the reset token are written to $CRAWL_STATE_DIR
//    (mode 600) and never printed.
// 3. Build + serve (per-host mode: AUTH_URL UNSET):
//      npm run build
//      env -i PATH="$PATH" HOME="$HOME" NODE_ENV=production \
//        AUTH_SECRET="$(openssl rand -hex 32)" AUTH_TRUST_HOST=true \
//        SITE_HOSTS="reception=localhost;vox=vox.localhost" SITES_LIVE=vox \
//        DATABASE_URL=postgres://postgres@127.0.0.1:45970/t npx next start -p 3970
// 4. Crawl (Playwright is not a repo dependency: PLAYWRIGHT_MODULE points at
//    an installed `playwright` package dir, e.g. from `npm i --no-save playwright`):
//      CRAWL_STATE_DIR="$DIR/state" PLAYWRIGHT_MODULE=/path/to/node_modules/playwright \
//        node scripts/vox-host-crawl.mjs
//
// ENV: PORT (3970) · VOX_HOST (vox.localhost) · RECEPTION_HOSTS
// ("localhost,aitamara.com,www.aitamara.com") · THIRD_PARTY_HOSTS
// ("accounts.google.com") · CRAWL_STATE_DIR (required) · MAX_PAGES (400) ·
// CRAWL_JSON (optional path: the full result as JSON).
//
// RELAY MODE (opt-in): CRAWL_RELAY_SECRET set →
// every request reaches the server as production's Cloudflare relay sends it:
// Host = CRAWL_RELAY_HOST:PORT (default "localhost", the "Railway" host, which
// is reception's host in SITE_HOSTS), plus x-tamara-site-host: <VOX_HOST> and
// x-tamara-site-proxy-secret: <CRAWL_RELAY_SECRET> (the server's
// SITE_PROXY_SECRET, a mock value). The browser still addresses VOX_HOST; the
// route rewrites the headers. Also asserts the LANDING of the failed sign-in
// and of the sign-out (vox host, expected path, a vox page), and that every
// server-action redirect's payload is the vox tree.
//
// EXTENDING: append to ENTRY_POINTS (plain URLs) or FLOWS (browser steps).
// A flow gets `t` (see makeSessionTools): t.visit(path) crawls one URL with the
// redirect chain checked; t.page is a Playwright page whose every response
// (headers + HTML bodies) is checked automatically; t.state holds the seed.

import { createHash, randomBytes } from "node:crypto";
import { execFileSync } from "node:child_process";
import { chmodSync, mkdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const requireRepo = createRequire(path.join(ROOT, "package.json"));

const PORT = Number(process.env.PORT ?? 3970);
const VOX_HOST = (process.env.VOX_HOST ?? "vox.localhost").toLowerCase();
const RECEPTION_HOSTS = (process.env.RECEPTION_HOSTS ?? "localhost,aitamara.com,www.aitamara.com")
  .split(",")
  .map((h) => h.trim().toLowerCase())
  .filter(Boolean);
const THIRD_PARTY_HOSTS = (process.env.THIRD_PARTY_HOSTS ?? "accounts.google.com")
  .split(",")
  .map((h) => h.trim().toLowerCase())
  .filter(Boolean);
const MAX_PAGES = Number(process.env.MAX_PAGES ?? 400);
const STATE_DIR = process.env.CRAWL_STATE_DIR;
const BASE = `http://${VOX_HOST}:${PORT}`;
const RELAY_SECRET = process.env.CRAWL_RELAY_SECRET ?? "";
const RELAY_HOST = (process.env.CRAWL_RELAY_HOST ?? "localhost").toLowerCase();

if (PORT >= 55500 && PORT <= 55799) throw new Error("PORT in 55500–55799 is reserved");

// ── Entry points the link crawl may miss (both sessions unless `when`) ─────
// `when`: "out" | "in" | "both" (default both).
export const ENTRY_POINTS = [
  { path: "/" },
  { path: "/fr" },
  { path: "/en" },
  { path: "/login" },
  { path: "/fr/login" },
  { path: "/en/login" },
  { path: "/he/login" },
  { path: "/login?callbackUrl=%2Ffr%2Fcompte%2Fagents" },
  { path: "/login?error=Configuration" },
  { path: "/he" },
  { path: "/he/tarifs" },
  { path: "/unknown-path" },
  { path: "/fr/unknown" },
  { path: "/en/unknown" },
  { path: "/fr/compte/agents" },
  { path: "/en/compte/agents" },
  { path: "/fr/compte/agents/nouveau" },
  { path: "/fr/compte/agents/00000000-0000-4000-8000-000000000000" },
  { path: "/fr/compte/appels/{foreignCallId}" },
  { path: "/fr/compte/appels" },
  { path: "/fr/connexion" },
  { path: "/en/connexion" },
  { path: "/fr/inscription" },
  { path: "/fr/mot-de-passe-oublie" },
  { path: "/fr/verification" },
  { path: "/en/verification" },
  { path: "/fr/reset-password" },
  { path: "/en/reset-password" },
  { path: "/reset-password" },
  { path: "/signup" },
  { path: "/signup?door=connect" },
  { path: "/fr/signup" },
  { path: "/connect" },
  { path: "/fr/connect" },
  { path: "/dashboard" },
  { path: "/onboarding" },
  { path: "/verify-email" },
  { path: "/admin" },
  { path: "/vox-site/fr" },
  { path: "/robots.txt" },
  { path: "/sitemap.xml" },
  { path: "/manifest.webmanifest" },
  { path: "/api/admin/auth/error?error=Configuration" },
  { path: "/api/admin/auth/error?error=AccessDenied" },
  { path: "/api/admin/auth/signin" },
  { path: "/api/admin/auth/signout" },
  { path: "/api/admin/auth/session" },
  { path: "/api/admin/auth/providers" },
];

// ── Browser flows ─────────────────────────────────────────────────────────
// { name, when: "out" | "in", run(t) }. Each runs in the session it names
// (a fresh context for "out", the signed-in context for "in").
export const FLOWS = [
  {
    name: "sign-in: wrong password (fr)",
    when: "out",
    async run(t) {
      await t.goto("/fr/connexion");
      await t.page.fill('input[name="email"]', t.state.email);
      await t.page.fill('input[name="password"]', "wrong-password-mock");
      await t.submit('form:has(input[name="password"]) button[type="submit"]');
      await t.expectLanding("failed sign-in", /^\/fr\/connexion\/?$/);
    },
  },
  {
    name: "reset request (fr)",
    when: "out",
    async run(t) {
      await t.goto("/fr/mot-de-passe-oublie");
      await t.page.fill('input[name="email"]', t.state.email);
      await t.submit('form:has(input[name="email"]) button[type="submit"]');
    },
  },
  {
    name: "reset link (seeded token, fragment)",
    when: "out",
    async run(t) {
      // The token lives in the URL fragment only; never printed.
      await t.goto(`/fr/reset-password#token=${t.state.resetToken}`, { label: "/fr/reset-password#token=<seeded>" });
      await t.page.waitForTimeout(500);
    },
  },
  {
    name: "Google start (fr)",
    when: "out",
    async run(t) {
      await t.goto("/fr/connexion");
      const google = t.page.locator("button", { hasText: /google/i }).first();
      if ((await google.count()) === 0) return t.note("no Google button");
      // Never leave for Google: record the navigation target, abort it.
      await t.page.route(/^https?:\/\/(?!vox\.)/, (route) => {
        t.recordUrl(route.request().url(), "navigation (Google start)", t.page.url());
        return route.abort();
      });
      await google.click();
      await t.page.waitForTimeout(1500);
      await t.page.unroute(/^https?:\/\/(?!vox\.)/);
    },
  },
  {
    name: "sign-in with callbackUrl (en)",
    when: "out",
    async run(t) {
      // Signs the "out" context in: the session runner clears its cookies after the flows.
      await t.goto("/en/compte/agents");
      await t.signInHere();
    },
  },
  {
    name: "sign-out (header button)",
    when: "in",
    async run(t) {
      await t.goto("/fr/compte/agents");
      const btn = t.page.locator("form.vx-top__cta button, header form button").first();
      if ((await btn.count()) === 0) return t.note("no sign-out button");
      await t.submit(btn);
      await t.expectLanding("sign-out", /^\/(fr|en)(\/connexion)?\/?$/);
      await t.signInFresh(); // later flows / crawls need the session back
    },
  },
];

// ── Checks ────────────────────────────────────────────────────────────────
const offences = []; // { from, status, kind, value, verdict }
const thirdParty = [];
const visited = new Map(); // label → { status, hops }
const notes = [];
const landings = [];
const actionRedirects = [];

/** "relative" | "vox" | "reception" | "third-party" | "foreign" | "non-http" */
function classify(raw, base = BASE) {
  const v = String(raw ?? "").trim();
  if (v === "" || v.startsWith("#")) return { verdict: "relative" };
  if (/^(mailto|tel|javascript|data|blob|sms):/i.test(v)) return { verdict: "non-http" };
  let u;
  try {
    u = new URL(v, base);
  } catch {
    return { verdict: "relative" };
  }
  const isAbsolute = /^[a-z][a-z0-9+.-]*:|^\/\//i.test(v);
  if (!isAbsolute) return { verdict: "relative", url: u };
  const h = u.hostname.toLowerCase();
  if (h === VOX_HOST) return { verdict: "vox", url: u };
  if (RECEPTION_HOSTS.includes(h)) return { verdict: "reception", url: u };
  if (THIRD_PARTY_HOSTS.includes(h)) return { verdict: "third-party", url: u };
  return { verdict: "foreign", url: u };
}

function check(from, status, kind, value) {
  const c = classify(value);
  if (c.verdict === "reception" || c.verdict === "foreign") {
    const key = `${from}|${kind}|${value}`;
    if (!offences.some((o) => o.key === key)) offences.push({ key, from, status, kind, value, verdict: c.verdict });
  } else if (c.verdict === "third-party") {
    thirdParty.push({ from, status, kind, value });
  }
  return c;
}

// Reception ORIGINS in a body (a host after "//"; vox.<host> never matches).
const RECEPTION_IN_BODY = new RegExp(
  `(?:https?:)?(?:\\\\?/){2}(?:${RECEPTION_HOSTS.map((h) => h.replace(/\./g, "\\.")).join("|")})(?![\\w.-])`,
  "gi",
);
function checkBody(from, status, body) {
  const hits = new Set();
  for (const m of body.matchAll(RECEPTION_IN_BODY)) {
    const start = Math.max(0, m.index - 40);
    hits.add(body.slice(start, m.index + m[0].length + 30).replace(/\s+/g, " "));
    if (hits.size >= 5) break;
  }
  for (const h of hits) {
    const key = `${from}|body|${h}`;
    if (!offences.some((o) => o.key === key)) offences.push({ key, from, status, kind: "body", value: `…${h}…`, verdict: "reception" });
  }
}

const decode = (s) =>
  s.replace(/&amp;/g, "&").replace(/&#x2F;/gi, "/").replace(/&#47;/g, "/").replace(/&quot;/g, '"').replace(/&#39;/g, "'");

function attrs(tag) {
  const out = {};
  for (const m of tag.matchAll(/([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/g)) {
    out[m[1].toLowerCase()] = decode(m[2] ?? m[3] ?? m[4] ?? "");
  }
  return out;
}

/** Every navigational URL in an HTML document: [{ kind, value }]. */
function extractUrls(html) {
  const found = [];
  for (const m of html.matchAll(/<(a|form|link|meta|area|base|iframe)\b[^>]*>/gi)) {
    const tag = m[1].toLowerCase();
    const a = attrs(m[0]);
    if ((tag === "a" || tag === "area") && "href" in a) found.push({ kind: `<${tag} href>`, value: a.href });
    if (tag === "form" && "action" in a) found.push({ kind: "<form action>", value: a.action });
    if (tag === "form" && !("action" in a)) found.push({ kind: "<form action>", value: "" });
    if (tag === "base" && a.href) found.push({ kind: "<base href>", value: a.href });
    if (tag === "iframe" && a.src) found.push({ kind: "<iframe src>", value: a.src });
    if (tag === "link" && /\b(canonical|alternate)\b/i.test(a.rel ?? "")) found.push({ kind: `<link rel=${a.rel}>`, value: a.href ?? "" });
    if (tag === "meta") {
      const p = (a.property ?? a.name ?? "").toLowerCase();
      if (p === "og:url") found.push({ kind: "og:url", value: a.content ?? "" });
      if ((a["http-equiv"] ?? "").toLowerCase() === "refresh") {
        const r = /url\s*=\s*['"]?([^'"]+)/i.exec(a.content ?? "");
        found.push({ kind: "<meta refresh>", value: r ? r[1] : "" });
      }
    }
  }
  for (const m of html.matchAll(/<button\b[^>]*\bformaction\s*=\s*"([^"]*)"/gi)) found.push({ kind: "<button formaction>", value: decode(m[1]) });
  return found;
}

function checkHeaders(from, status, headers) {
  const get = (k) => headers[k] ?? headers[k.toLowerCase()];
  for (const k of ["location", "x-action-redirect", "content-location", "refresh"]) {
    const v = get(k);
    if (!v) continue;
    const val = k === "refresh" ? (/url\s*=\s*(.+)$/i.exec(v)?.[1] ?? "") : k === "x-action-redirect" ? v.split(";")[0] : v;
    check(from, status, `${k} header`, val);
  }
  const link = get("link");
  if (link) for (const m of link.matchAll(/<([^>]+)>/g)) check(from, status, "link header", m[1]);
}

// Production runs behind a TLS edge (X-Forwarded-Proto: https), so Auth.js
// names its cookies __Secure-… and marks them Secure. Locally the server is
// http: every harness request says https like the edge does, and carries the
// context's vox cookies by hand (a Secure cookie is never sent over http by
// Playwright's request client).
async function edgeHeaders(context, extra = {}) {
  const cookies = (await context.cookies()).filter((c) => c.domain.replace(/^\./, "") === VOX_HOST);
  const h = { "x-forwarded-proto": "https", ...extra };
  if (RELAY_SECRET) {
    h.host = `${RELAY_HOST}:${PORT}`;
    h["x-tamara-site-host"] = VOX_HOST;
    h["x-tamara-site-proxy-secret"] = RELAY_SECRET;
  }
  if (cookies.length) h.cookie = cookies.map((c) => `${c.name}=${c.value}`).join("; ");
  return h;
}

// https://<vox host>/… (the proxy's redirects name the public scheme) → the local server.
function toLocal(u) {
  const url = new URL(u, BASE);
  if (url.hostname.toLowerCase() === VOX_HOST) {
    url.protocol = "http:";
    url.port = String(PORT);
  }
  return url;
}

// ── Seeding ───────────────────────────────────────────────────────────────
function seed() {
  const db = process.env.DATABASE_URL ?? "";
  if (!/^postgres(ql)?:\/\/[^@]*@(127\.0\.0\.1|localhost):\d+\//.test(db)) throw new Error("--seed refuses a non-local DATABASE_URL");
  if (!STATE_DIR) throw new Error("CRAWL_STATE_DIR is required");
  mkdirSync(STATE_DIR, { recursive: true, mode: 0o700 });
  const bcrypt = requireRepo("bcryptjs");
  const password = randomBytes(16).toString("hex");
  const resetToken = randomBytes(32).toString("base64url");
  const hash = bcrypt.hashSync(password, 10);
  const tokenHash = createHash("sha256").update(resetToken, "utf8").digest("hex");
  const sql = `
\\set ON_ERROR_STOP 1
insert into users (email, password_hash, display_name, role, subscription_plan, subscription_status, email_verified, site, locale)
values ('crawl@example.test', :'h', 'Crawl Mock', 'user', 'premium', 'active', true, 'vox', 'fr'),
       ('other@example.test', :'h', 'Other Mock', 'user', 'premium', 'active', true, 'vox', 'fr'),
       ('unverified@example.test', :'h', 'Unverified Mock', 'user', 'premium', 'active', false, 'vox', 'fr')
on conflict do nothing;
insert into agent_configs (user_id, instructions, greeting_instructions)
select id, '', '' from users where email like '%@example.test' on conflict do nothing;
insert into phone_numbers (user_id, phone_number, label)
select id, '+33100000071', 'mock' from users where email = 'crawl@example.test' on conflict do nothing;
insert into connectors (user_id, name, url, mode, secret, enabled, phone_number_id, created_at)
select u.id, 'agent-crawl', 'https://example.com/crawl', 'lead', 'whsec_mock_crawl', true, p.id, now()
from users u join phone_numbers p on p.user_id = u.id where u.email = 'crawl@example.test'
  and not exists (select 1 from connectors c where c.user_id = u.id);
insert into calls (user_id) select id from users where email = 'other@example.test'
  and not exists (select 1 from calls c where c.user_id = users.id);
delete from password_resets where user_id = (select id from users where email = 'crawl@example.test');
insert into password_resets (user_id, token_hash, expires_at)
select id, :'th', now() + interval '7 days' from users where email = 'crawl@example.test';
`;
  execFileSync("psql", [db, "-q", "-v", `h=${hash}`, "-v", `th=${tokenHash}`], { input: sql, stdio: ["pipe", "ignore", "inherit"] });
  const foreignCallId = execFileSync(
    "psql",
    [db, "-At", "-c", "select c.id from calls c join users u on u.id = c.user_id where u.email = 'other@example.test' limit 1"],
    { encoding: "utf8" },
  ).trim();
  const agentId = execFileSync(
    "psql",
    [db, "-At", "-c", "select c.id from connectors c join users u on u.id = c.user_id where u.email = 'crawl@example.test' limit 1"],
    { encoding: "utf8" },
  ).trim();
  const file = path.join(STATE_DIR, "state.json");
  writeFileSync(file, JSON.stringify({ email: "crawl@example.test", password, resetToken, foreignCallId, agentId }), { mode: 0o600 });
  chmodSync(file, 0o600);
  console.log(`seeded (mock): crawl@example.test, other@example.test, unverified@example.test; state in ${file} (mode 600)`);
}

// ── Crawl ─────────────────────────────────────────────────────────────────
async function loadPlaywright() {
  const where = process.env.PLAYWRIGHT_MODULE;
  try {
    return where ? createRequire(path.join(where, "package.json"))(where) : requireRepo("playwright");
  } catch {
    throw new Error("Playwright not found: set PLAYWRIGHT_MODULE to an installed playwright package directory");
  }
}

function makeQueueAndListener(context, page, session) {
  const queue = [];
  const queued = new Set();
  const enqueue = (u) => {
    const url = toLocal(u);
    url.hash = "";
    if (url.hostname.toLowerCase() !== VOX_HOST) return;
    const key = url.pathname + url.search;
    if (queued.has(key) || /\.(png|jpe?g|svg|ico|woff2?|css|js|mp3|wav|webp)$/i.test(url.pathname)) return;
    queued.add(key);
    queue.push(key);
  };

  // Every browser response (documents, server actions, fetches) is checked.
  page.on("response", async (res) => {
    const url = res.url();
    if (new URL(url).hostname.toLowerCase() !== VOX_HOST) return;
    const label = `[${session}] browser ${res.request().method()} ${new URL(url).pathname}`;
    // Headers are checked in routeVox, on the server's real response.
    const ct = res.headers()["content-type"] ?? "";
    if (/text\/html|text\/x-component|json/.test(ct) && res.status() < 300) {
      try {
        const body = await res.text();
        checkBody(label, res.status(), body);
      } catch {
        /* body unavailable (navigated away) */
      }
    }
  });
  return { queue, enqueue };
}

// Every browser request to the vox host is served by the local http server,
// through this route: the proxy redirects to https://<vox host> (the public
// scheme) and sends HSTS, neither of which a local http server can honour.
// The REAL response's headers are checked here; the browser then gets the
// same response with a vox-host Location mapped to the local server and the
// HSTS header dropped (Playwright does not route a followed redirect, so the
// mapping is what keeps every hop inside this route).
async function routeFetchRetry(route, opts) {
  try {
    return await route.fetch(opts);
  } catch {
    await new Promise((r) => setTimeout(r, 300));
    return route.fetch(opts); // one retry (a dropped keep-alive socket)
  }
}

async function routeVox(context, session) {
  await context.route(new RegExp(`^https?://${VOX_HOST.replace(/\./g, "\\.")}(?::\\d+)?/`), async (route) => {
    const req = route.request();
    let res;
    try {
      // The proxy pins X-Forwarded-Host to the bare vox host (no port), so a
      // server action's Origin must be the public origin, as in production.
      const reqHeaders = await req.allHeaders();
      if (reqHeaders.origin) reqHeaders.origin = `https://${VOX_HOST}`;
      res = await routeFetchRetry(route, { url: toLocal(req.url()).toString(), headers: { ...reqHeaders, ...(await edgeHeaders(context)) }, maxRedirects: 0 });
    } catch (e) {
      notes.push(`[${session}] browser ${req.method()} ${new URL(req.url()).pathname}: ${e.message.split("\n")[0]}`);
      return route.abort();
    }
    const headers = { ...res.headers() };
    const what = `[${session}] browser ${req.method()} ${new URL(req.url()).pathname}`;
    checkHeaders(what, res.status(), headers);
    if (headers["x-action-redirect"]) {
      // The server-action redirect's payload (the redirect target, rendered by
      // Next's internal fetch): it must be the VOX tree, never reception's.
      const body = await res.text().catch(() => "");
      checkBody(`${what} (action payload)`, res.status(), body);
      const vox = body.includes("vox-site");
      if (!vox) offences.push({ key: `action|${what}`, from: what, status: res.status(), kind: "action payload", value: `→ ${headers["x-action-redirect"]}: not the vox tree`, verdict: "reception" });
      actionRedirects.push(`${what} ${res.status()} → ${headers["x-action-redirect"]} | link: ${headers.link ?? "none"} | payload: ${vox ? "vox tree" : "NOT VOX"}`);
    }
    delete headers["strict-transport-security"];
    if (headers.location && classify(headers.location, req.url()).verdict === "vox") headers.location = toLocal(new URL(headers.location, req.url()).toString()).toString();
    try {
      await route.fulfill({ response: res, headers });
    } catch {
      /* the page navigated away (or closed) before this response landed */
    }
  });
}

function makeSessionTools(context, page, state, session) {
  const { queue, enqueue } = makeQueueAndListener(context, page, session);

  async function visit(pathOrUrl, { label } = {}) {
    let url = toLocal(pathOrUrl);
    const name = `[${session}] ${label ?? url.pathname + url.search}`;
    const hops = [];
    for (let i = 0; i < 10; i++) {
      let res;
      try {
        res = await context.request.get(url.toString(), { maxRedirects: 0, failOnStatusCode: false, headers: await edgeHeaders(context) });
      } catch (e) {
        hops.push({ url: url.pathname + url.search, status: `ERR ${e.message.split("\n")[0]}` });
        break;
      }
      const status = res.status();
      const headers = res.headers();
      hops.push({ url: url.toString().replace(BASE, ""), status, location: headers.location });
      checkHeaders(name, status, headers);
      const ct = headers["content-type"] ?? "";
      if (/text|json|xml|javascript/.test(ct)) {
        const body = await res.text();
        checkBody(name, status, body);
        if (/html/.test(ct)) {
          for (const { kind, value } of extractUrls(body)) {
            const c = check(name, status, kind, value);
            if ((c.verdict === "relative" || c.verdict === "vox") && c.url && kind !== "<link rel=alternate>") enqueue(c.url.toString());
          }
        }
      }
      if (status >= 300 && status < 400 && headers.location) {
        const c = classify(headers.location, url.toString());
        if (c.verdict !== "relative" && c.verdict !== "vox") break; // offence recorded; never follow off-host
        url = toLocal(new URL(headers.location, url).toString());
        continue;
      }
      break;
    }
    visited.set(name, hops);
    return hops;
  }

  async function goto(p, { label } = {}) {
    try {
      await page.goto(toLocal(p).toString(), { waitUntil: "load", timeout: 20000 });
      await page.waitForTimeout(300);
    } catch (e) {
      notes.push(`[${session}] goto ${label ?? p}: ${e.message.split("\n")[0]}`);
    }
    await scanDom(label ?? p);
  }

  // The rendered DOM (client components included).
  async function scanDom(label) {
    let found = [];
    try {
      found = await page.evaluate(() => {
        const out = [];
        for (const a of document.querySelectorAll("a[href], area[href]")) out.push({ kind: "DOM <a href>", value: a.getAttribute("href") });
        for (const f of document.querySelectorAll("form")) out.push({ kind: "DOM <form action>", value: f.getAttribute("action") ?? "" });
        for (const b of document.querySelectorAll("[formaction]")) out.push({ kind: "DOM formaction", value: b.getAttribute("formaction") });
        for (const l of document.querySelectorAll("link[rel~=canonical], link[rel~=alternate]")) out.push({ kind: `DOM <link rel=${l.rel}>`, value: l.getAttribute("href") ?? "" });
        for (const m of document.querySelectorAll('meta[property="og:url"]')) out.push({ kind: "DOM og:url", value: m.getAttribute("content") ?? "" });
        for (const m of document.querySelectorAll('meta[http-equiv="refresh" i]')) out.push({ kind: "DOM meta refresh", value: m.getAttribute("content") ?? "" });
        return out;
      });
    } catch {
      return;
    }
    const from = `[${session}] DOM ${label.replace(/#token=.*/, "#token=<seeded>")} (at ${new URL(page.url()).pathname})`;
    for (const { kind, value } of found) {
      const v = kind === "DOM meta refresh" ? (/url\s*=\s*['"]?([^'"]+)/i.exec(value)?.[1] ?? "") : value;
      const c = check(from, 200, kind, v);
      if ((c.verdict === "relative" || c.verdict === "vox") && c.url) enqueue(c.url.toString());
    }
  }

  async function submit(target) {
    const loc = typeof target === "string" ? page.locator(target).first() : target;
    await Promise.all([page.waitForLoadState("networkidle").catch(() => {}), loc.click()]);
    await page.waitForTimeout(1200);
    await page.waitForLoadState("networkidle").catch(() => {});
    await scanDom(`after submit → ${new URL(page.url()).pathname}`);
  }

  // Where a flow landed: the vox host, the expected path, and a VOX page
  // (the vox kit's "vx-" classes in the rendered DOM, no reception origin).
  async function expectLanding(what, pathRe) {
    const at = new URL(page.url());
    const from = `[${session}] LANDING ${what}`;
    const html = await page.content().catch(() => "");
    checkBody(from, 200, html);
    const isVoxPage = await page.evaluate(() => !!document.querySelector('[class*="vx-"]')).catch(() => false);
    const problems = [];
    if (at.hostname.toLowerCase() !== VOX_HOST) problems.push(`host ${at.hostname}`);
    if (!pathRe.test(at.pathname)) problems.push(`path ${at.pathname}`);
    if (!isVoxPage) problems.push("not a vox page (no vx- element)");
    if (problems.length) {
      offences.push({ key: `landing|${what}`, from, status: "-", kind: "landing", value: `${at.pathname}: ${problems.join(", ")}`, verdict: "reception" });
    }
    landings.push(`${from} → ${at.host}${at.pathname} ${problems.length ? "FAIL " + problems.join(", ") : "ok (vox page)"}`);
  }

  async function signInHere() {
    await page.fill('input[name="email"]', state.email);
    await page.fill('input[name="password"]', state.password);
    await submit('form:has(input[name="password"]) button[type="submit"]');
  }

  async function signInFresh() {
    await goto("/fr/connexion");
    await signInHere();
  }

  return {
    page,
    state,
    visit,
    goto,
    submit,
    signInHere,
    signInFresh,
    expectLanding,
    enqueue,
    queue,
    note: (s) => notes.push(`[${session}] ${s}`),
    recordUrl: (value, kind, from) => check(`[${session}] ${from}`, "-", kind, value),
  };
}

// Signed in = the customer space answers 200 instead of redirecting to sign-in.
async function signedInNow(context) {
  const res = await context.request.get(`${BASE}/fr/compte/agents`, { maxRedirects: 0, failOnStatusCode: false, headers: await edgeHeaders(context) });
  return res.status() === 200;
}

async function runSession(browser, session, state) {
  const context = await browser.newContext({ baseURL: BASE });
  const page = await context.newPage();
  await routeVox(context, session);
  const t = makeSessionTools(context, page, state, session);
  if (session === "in") {
    await t.signInFresh();
    if (!(await signedInNow(context))) {
      notes.push("[in] SIGN-IN FAILED: the signed-in crawl ran signed out");
    }
  }
  for (const f of FLOWS.filter((f) => f.when === session)) {
    try {
      await f.run(t);
    } catch (e) {
      notes.push(`[${session}] flow "${f.name}" failed: ${e.message.split("\n")[0]}`);
    }
  }
  if (session === "out") await context.clearCookies();
  if (session === "in" && !(await signedInNow(context))) notes.push("[in] SIGN-IN FAILED after flows: session lost");
  for (const e of ENTRY_POINTS) {
    if (e.when && e.when !== "both" && e.when !== session) continue;
    const p = e.path.replace("{foreignCallId}", state.foreignCallId || "00000000-0000-4000-8000-000000000001").replace("{agentId}", state.agentId || "");
    await t.visit(p);
  }
  if (state.agentId) t.enqueue(`/fr/compte/agents/${state.agentId}`);
  // The link crawl (pages discovered by the entry points + flows).
  let n = 0;
  const seen = new Set(visited.keys());
  while (t.queue.length && n < MAX_PAGES) {
    const p = t.queue.shift();
    if (seen.has(`[${session}] ${p}`)) continue;
    // Never crawl into sign-out-by-GET or the signing endpoints with a session.
    if (session === "in" && /\/api\/admin\/auth\/signout/.test(p)) continue;
    await t.visit(p);
    n++;
  }
  // DOM scan of every discovered vox page (client-rendered links).
  const pages = [...visited.entries()]
    .filter(([k, hops]) => k.startsWith(`[${session}] `) && hops.at(-1)?.status === 200 && !k.includes("/api/"))
    .map(([k]) => k.slice(`[${session}] `.length))
    .filter((p) => !/\.(txt|xml|webmanifest)$/.test(p));
  for (const p of pages) await t.goto(p);
  // The DOM scan may have queued more.
  while (t.queue.length && n < MAX_PAGES) {
    const p = t.queue.shift();
    if (visited.has(`[${session}] ${p}`)) continue;
    await t.visit(p);
    n++;
  }
  await context.close();
}

async function crawl() {
  if (!STATE_DIR || !existsSync(path.join(STATE_DIR, "state.json"))) throw new Error("CRAWL_STATE_DIR/state.json missing: run --seed first");
  const state = JSON.parse(readFileSync(path.join(STATE_DIR, "state.json"), "utf8"));
  const { chromium } = await loadPlaywright();
  const browser = await chromium.launch();
  try {
    await runSession(browser, "out", state);
    await runSession(browser, "in", state);
  } finally {
    await browser.close();
  }

  const rows = [...visited.entries()].map(([k, hops]) => `${k}  →  ${hops.map((h) => `${h.status}${h.location ? ` ⇒ ${h.location}` : ""}`).join("  →  ")}`);
  console.log(`\n== VISITED (${visited.size}) ==`);
  for (const r of rows) console.log(r);
  if (notes.length) {
    console.log(`\n== NOTES (${notes.length}) ==`);
    for (const n of notes) console.log(n);
  }
  if (thirdParty.length) {
    console.log(`\n== THIRD-PARTY, NOT RECEPTION (${thirdParty.length}; reported, not allow-listed) ==`);
    for (const o of thirdParty) console.log(`${o.from} | ${o.status} | ${o.kind} | ${o.value}`);
  }
  console.log(`\n== MODE: ${RELAY_SECRET ? `RELAY (Host ${RELAY_HOST}:${PORT} + x-tamara-site-host ${VOX_HOST})` : `per-host (Host ${VOX_HOST})`} ==`);
  console.log(`\n== SERVER-ACTION REDIRECTS (${actionRedirects.length}) ==`);
  for (const r of actionRedirects) console.log(r);
  console.log(`\n== LANDINGS (${landings.length}) ==`);
  for (const l of landings) console.log(l);
  if (landings.length < 2) offences.push({ key: "landings", from: "flows", status: "-", kind: "landing", value: `only ${landings.length} of 2 landings checked`, verdict: "reception" });
  console.log(`\n== OFFENCES (${offences.length}) ==`);
  console.log("url | status | kind | offending value | verdict");
  for (const o of offences) console.log(`${o.from} | ${o.status} | ${o.kind} | ${o.value} | ${o.verdict}`);
  if (process.env.CRAWL_JSON) {
    writeFileSync(process.env.CRAWL_JSON, JSON.stringify({ visited: Object.fromEntries(visited), offences, thirdParty, notes, landings, actionRedirects }, null, 2));
  }
  if (offences.length || notes.some((n) => /FAILED/.test(n))) process.exitCode = 1;
}

if (process.argv.includes("--seed")) seed();
else await crawl();
